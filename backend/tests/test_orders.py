"""Comprehensive tests for Slice 4 orders, server-side Decimal pricing, FSM, RBAC, and SNS."""

from __future__ import annotations

import json
import time
from decimal import Decimal
from typing import Any

import jwt
import pytest
from botocore.exceptions import ClientError

from app import create_app
from app.config import TestingConfig
from app.extensions import get_sns_client


def _assert_no_raw_floats(value: Any, path: str = "$") -> None:
    assert not isinstance(value, float), f"Raw float found at {path}: {value!r}"
    if isinstance(value, dict):
        for k, v in value.items():
            _assert_no_raw_floats(v, f"{path}.{k}")
    elif isinstance(value, list):
        for idx, v in enumerate(value):
            _assert_no_raw_floats(v, f"{path}[{idx}]")


class FakeRedis:
    def __init__(self) -> None:
        self.store: dict[str, str] = {}

    def ping(self) -> bool:
        return True

    def exists(self, key: str) -> int:
        return 0

    def get(self, key: str) -> str | None:
        return self.store.get(key)

    def set(self, key: str, value: str, ex: int | None = None, nx: bool = False) -> bool:
        if nx and key in self.store:
            return False
        self.store[key] = value
        return True


class FakeUsersTable:
    def __init__(self, users: dict[str, dict[str, Any]]) -> None:
        self.users = users

    def get_item(self, Key: dict[str, Any]) -> dict[str, Any]:
        item = self.users.get(Key["user_id"])
        return {"Item": dict(item)} if item is not None else {}


class FakeRestaurantsTable:
    def __init__(self, items: dict[tuple[str, str], dict[str, Any]]) -> None:
        self.items = items

    def get_item(self, Key: dict[str, Any]) -> dict[str, Any]:
        item = self.items.get((Key["restaurant_id"], Key["entity_key"]))
        return {"Item": dict(item)} if item is not None else {}

    def query(self, KeyConditionExpression: Any, **kwargs: Any) -> dict[str, Any]:
        rid = KeyConditionExpression._values[1]
        rows = [dict(v) for (r, _), v in self.items.items() if r == rid]
        return {"Items": rows}


class FakeOrdersTable:
    """In-memory Orders table stub enforcing ConditionExpression and Decimal-only writes."""

    def __init__(self) -> None:
        self.items: dict[str, dict[str, Any]] = {}

    def _cond_failed(self, op: str) -> ClientError:
        return ClientError(
            {"Error": {"Code": "ConditionalCheckFailedException", "Message": "Condition failed"}},
            op,
        )

    def put_item(self, Item: dict[str, Any], ConditionExpression: str = "") -> dict[str, Any]:
        _assert_no_raw_floats(Item)
        oid = Item["order_id"]
        if "attribute_not_exists(order_id)" in ConditionExpression and oid in self.items:
            raise self._cond_failed("PutItem")
        self.items[oid] = dict(Item)
        return {}

    def get_item(self, Key: dict[str, Any]) -> dict[str, Any]:
        item = self.items.get(Key["order_id"])
        return {"Item": dict(item)} if item is not None else {}

    def update_item(
        self,
        Key: dict[str, Any],
        UpdateExpression: str,
        ConditionExpression: str,
        ExpressionAttributeNames: dict[str, str],
        ExpressionAttributeValues: dict[str, Any],
        ReturnValues: str = "ALL_NEW",
    ) -> dict[str, Any]:
        _assert_no_raw_floats(ExpressionAttributeValues)
        oid = Key["order_id"]
        record = self.items.get(oid)
        if record is None:
            raise self._cond_failed("UpdateItem")

        # Evaluate condition clauses strictly.
        for raw_cond in ConditionExpression.split(" AND "):
            cond = raw_cond.strip()
            if cond == "attribute_not_exists(rider_id)":
                if "rider_id" in record:
                    raise self._cond_failed("UpdateItem")
            elif "=" in cond:
                lhs, rhs = [p.strip() for p in cond.split("=", 1)]
                attr = ExpressionAttributeNames.get(lhs, lhs)
                expected = ExpressionAttributeValues[rhs]
                if record.get(attr) != expected:
                    raise self._cond_failed("UpdateItem")

        updated = dict(record)
        assert UpdateExpression.startswith("SET ")
        for clause in UpdateExpression[4:].split(","):
            lhs, rhs = [p.strip() for p in clause.split("=", 1)]
            attr = ExpressionAttributeNames.get(lhs, lhs)
            updated[attr] = ExpressionAttributeValues[rhs]

        self.items[oid] = updated
        return {"Attributes": dict(updated)} if ReturnValues == "ALL_NEW" else {}

    def query(
        self,
        IndexName: str,
        KeyConditionExpression: Any,
        ScanIndexForward: bool = False,
        Limit: int = 20,
        ExclusiveStartKey: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        # Handle composite AND condition on restaurant-orders-index
        if hasattr(KeyConditionExpression, "_operator") and KeyConditionExpression._operator == "AND":
            left, right = KeyConditionExpression._values
            pk_val = left._values[1]
            prefix = right._values[1]
            rows = [
                dict(v)
                for v in self.items.values()
                if v.get("restaurant_id") == pk_val
                and str(v.get("status_created_at", "")).startswith(prefix)
            ]
        else:
            val = KeyConditionExpression._values[1]
            if IndexName == "customer-orders-index":
                rows = [dict(v) for v in self.items.values() if v.get("customer_id") == val]
            elif IndexName == "restaurant-orders-index":
                rows = [dict(v) for v in self.items.values() if v.get("restaurant_id") == val]
            elif IndexName == "status-orders-index":
                rows = [
                    {
                        k: v[k]
                        for k in (
                            "order_id",
                            "restaurant_id",
                            "restaurant_name",
                            "restaurant_location",
                            "status",
                            "delivery_fee",
                            "eta_minutes",
                            "created_at",
                        )
                        if k in v
                    }
                    for v in self.items.values()
                    if v.get("status") == val
                ]
            elif IndexName == "rider-orders-index":
                rows = [dict(v) for v in self.items.values() if v.get("rider_id") == val]
            else:
                rows = []

        rows.sort(key=lambda r: r.get("created_at", ""), reverse=not ScanIndexForward)
        return {"Items": rows[:Limit]}


class FakeSNSClient:
    def __init__(self) -> None:
        self.published: list[dict[str, Any]] = []
        self.fail: bool = False

    def publish(
        self,
        TopicArn: str,
        Message: str,
        MessageAttributes: dict[str, Any],
    ) -> dict[str, Any]:
        if self.fail:
            raise ClientError(
                {"Error": {"Code": "InternalError", "Message": "SNS outage"}},
                "Publish",
            )
        self.published.append(
            {
                "TopicArn": TopicArn,
                "Message": json.loads(Message),
                "MessageAttributes": MessageAttributes,
            }
        )
        return {"MessageId": "msg-fake-123"}


class OrderTestConfig(TestingConfig):
    SNS_ORDER_EVENTS_TOPIC_ARN = "arn:aws:sns:ap-south-2:123456789012:foodapp-order-events"
    DEFAULT_DELIVERY_FEE = "40"


def _auth_header(app, user_id: str, role: str) -> dict[str, str]:
    now = int(time.time())
    token = jwt.encode(
        {
            "sub": user_id,
            "role": role,
            "type": "access",
            "jti": f"jti-{user_id}-{now}",
            "iat": now,
            "exp": now + 900,
        },
        app.config["JWT_SECRET_KEY"],
        algorithm="HS256",
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def env():
    app = create_app(OrderTestConfig)
    users = {
        "usr_c1": {"user_id": "usr_c1", "full_name": "Arjun Reddy", "phone": "+919876543210", "role": "CUSTOMER"},
        "usr_c2": {"user_id": "usr_c2", "full_name": "Other Customer", "phone": "+919800000000", "role": "CUSTOMER"},
        "usr_r1": {"user_id": "usr_r1", "full_name": "Vikram Singh", "phone": "+919876543212", "role": "RIDER"},
        "usr_r2": {"user_id": "usr_r2", "full_name": "Second Rider", "phone": "+919876543213", "role": "RIDER"},
    }
    restaurants: dict[tuple[str, str], dict[str, Any]] = {
        ("rst_open", "META"): {
            "restaurant_id": "rst_open",
            "entity_key": "META",
            "owner_id": "usr_o1",
            "name": "Spice Route Biryani",
            "is_open": "OPEN",
            "avg_prep_mins": 20,
            "location": {"address": "45 Jubilee Plaza", "lat": Decimal("17.4123"), "lng": Decimal("78.4482")},
        },
        ("rst_open", "ITEM#itm_1"): {
            "restaurant_id": "rst_open",
            "entity_key": "ITEM#itm_1",
            "item_id": "itm_1",
            "name": "Chicken Dum Biryani",
            "price": Decimal("280.50"),
            "is_available": True,
        },
        ("rst_open", "ITEM#itm_2"): {
            "restaurant_id": "rst_open",
            "entity_key": "ITEM#itm_2",
            "item_id": "itm_2",
            "name": "Sold Out Special",
            "price": Decimal("350"),
            "is_available": False,
        },
        ("rst_closed", "META"): {
            "restaurant_id": "rst_closed",
            "entity_key": "META",
            "owner_id": "usr_o1",
            "name": "Closed Kitchen",
            "is_open": "CLOSED",
            "avg_prep_mins": 20,
            "location": {"address": "1 Main Rd", "lat": Decimal("17.4"), "lng": Decimal("78.4")},
        },
    }
    orders = FakeOrdersTable()
    sns = FakeSNSClient()

    app.extensions["redis"] = FakeRedis()
    app.extensions["aws"]["users_table"] = FakeUsersTable(users)
    app.extensions["aws"]["restaurants_table"] = FakeRestaurantsTable(restaurants)
    app.extensions["aws"]["orders_table"] = orders
    app.extensions["aws"]["sns"] = sns
    return app, app.test_client(), orders, sns


def _place_order(client, app, customer_id="usr_c1", **overrides):
    payload: dict[str, Any] = {
        "restaurant_id": "rst_open",
        "payment_method": "COD",
        "delivery_address": {"street": "12 MG Road", "lat": 17.42, "lng": 78.45},
        "items": [{"item_id": "itm_1", "quantity": 2}],
    }
    payload.update(overrides)
    return client.post(
        "/api/v1/orders",
        json=payload,
        headers=_auth_header(app, customer_id, "CUSTOMER"),
    )


def test_lazy_sns_client_initialization() -> None:
    app = create_app(OrderTestConfig)
    assert app.extensions["aws"]["sns"] is None
    with app.app_context():
        client = get_sns_client()
        assert client is not None
        assert client.meta.region_name == "ap-south-2"
        assert get_sns_client() is client


def test_create_order_decimal_pricing_idempotency_and_validations(env) -> None:
    app, client, orders, sns = env

    # Server computes Decimal totals: 2 * 280.50 = 561 + 40 delivery = 601
    resp = _place_order(client, app)
    assert resp.status_code == 201
    order = resp.get_json()["order"]
    assert order["status"] == "PLACED"
    assert order["subtotal"] == 561
    assert order["delivery_fee"] == 40
    assert order["total_amount"] == 601
    assert "rider_id" not in orders.items[order["order_id"]]
    assert isinstance(orders.items[order["order_id"]]["total_amount"], Decimal)
    assert len(sns.published) == 1
    assert sns.published[0]["Message"]["event_type"] == "ORDER_PLACED"
    assert sns.published[0]["MessageAttributes"]["status"]["StringValue"] == "PLACED"

    # Idempotency-Key returns same order without creating duplicates
    idem_headers = {
        **_auth_header(app, "usr_c1", "CUSTOMER"),
        "Idempotency-Key": "idem-abc-123",
    }
    payload = {
        "restaurant_id": "rst_open",
        "payment_method": "COD",
        "delivery_address": {"street": "12 MG Road", "lat": 17.42, "lng": 78.45},
        "items": [{"item_id": "itm_1", "quantity": 1}],
    }
    first = client.post("/api/v1/orders", json=payload, headers=idem_headers)
    second = client.post("/api/v1/orders", json=payload, headers=idem_headers)
    assert first.status_code == 201 and second.status_code == 201
    assert first.get_json()["order"]["order_id"] == second.get_json()["order"]["order_id"]

    # Client price tampering rejected (400 via extra="forbid")
    assert _place_order(client, app, total_amount=1).status_code == 400
    assert _place_order(client, app, subtotal=1).status_code == 400

    # Closed restaurant (409), unavailable item (409), unknown item/restaurant (404)
    assert _place_order(client, app, restaurant_id="rst_closed").status_code == 409
    assert _place_order(client, app, items=[{"item_id": "itm_2", "quantity": 1}]).status_code == 409
    assert _place_order(client, app, items=[{"item_id": "itm_999", "quantity": 1}]).status_code == 404
    assert _place_order(client, app, restaurant_id="rst_missing").status_code == 404


def test_full_happy_path_lifecycle_and_rider_claim_race(env) -> None:
    app, client, orders, sns = env
    order_id = _place_order(client, app).get_json()["order"]["order_id"]

    # Restaurant advances PLACED -> CONFIRMED -> PREPARING -> READY_FOR_PICKUP
    for next_st in ("CONFIRMED", "PREPARING", "READY_FOR_PICKUP"):
        r = client.patch(
            f"/api/v1/orders/{order_id}/status",
            json={"status": next_st},
            headers=_auth_header(app, "usr_o1", "RESTAURANT"),
        )
        assert r.status_code == 200
        assert r.get_json()["order"]["status"] == next_st
        assert orders.items[order_id]["status_created_at"].startswith(f"{next_st}#")

    # Available rider pool strips customer PII
    avail = client.get("/api/v1/orders/available", headers=_auth_header(app, "usr_r1", "RIDER"))
    assert avail.status_code == 200
    row = avail.get_json()["items"][0]
    assert row["order_id"] == order_id
    assert "customer_phone" not in row
    assert "customer_name" not in row
    assert "delivery_address" not in row

    # Rider 1 claims order; Rider 2 racing gets 409 Conflict
    claim1 = client.post(
        f"/api/v1/orders/{order_id}/claim",
        headers=_auth_header(app, "usr_r1", "RIDER"),
    )
    assert claim1.status_code == 200
    assert claim1.get_json()["order"]["rider_id"] == "usr_r1"

    claim2 = client.post(
        f"/api/v1/orders/{order_id}/claim",
        headers=_auth_header(app, "usr_r2", "RIDER"),
    )
    assert claim2.status_code == 409

    # Rider 2 cannot pick up Rider 1's order (403)
    assert (
        client.post(
            f"/api/v1/orders/{order_id}/pickup",
            headers=_auth_header(app, "usr_r2", "RIDER"),
        ).status_code
        == 403
    )

    # Rider 1 completes PICKED_UP -> DELIVERED
    assert (
        client.post(
            f"/api/v1/orders/{order_id}/pickup",
            headers=_auth_header(app, "usr_r1", "RIDER"),
        ).status_code
        == 200
    )
    done = client.post(
        f"/api/v1/orders/{order_id}/complete",
        headers=_auth_header(app, "usr_r1", "RIDER"),
    )
    assert done.status_code == 200
    assert done.get_json()["order"]["status"] == "DELIVERED"

    # Invalid post-delivery transition returns 409
    assert (
        client.patch(
            f"/api/v1/orders/{order_id}/status",
            json={"status": "CONFIRMED"},
            headers=_auth_header(app, "usr_o1", "RESTAURANT"),
        ).status_code
        == 409
    )
    assert len(sns.published) == 7


def test_participant_rbac_and_customer_cancel(env) -> None:
    app, client, _, _ = env
    order_id = _place_order(client, app, customer_id="usr_c1").get_json()["order"]["order_id"]

    # Unauthorized customer, restaurant owner, and rider cannot view (403)
    assert client.get(f"/api/v1/orders/{order_id}", headers=_auth_header(app, "usr_c2", "CUSTOMER")).status_code == 403
    assert client.get(f"/api/v1/orders/{order_id}", headers=_auth_header(app, "usr_o2", "RESTAURANT")).status_code == 403
    assert client.get(f"/api/v1/orders/{order_id}", headers=_auth_header(app, "usr_r1", "RIDER")).status_code == 403

    # Participant customer, owning restaurant, and ADMIN can view (200)
    assert client.get(f"/api/v1/orders/{order_id}", headers=_auth_header(app, "usr_c1", "CUSTOMER")).status_code == 200
    assert client.get(f"/api/v1/orders/{order_id}", headers=_auth_header(app, "usr_o1", "RESTAURANT")).status_code == 200
    assert client.get(f"/api/v1/orders/{order_id}", headers=_auth_header(app, "usr_admin", "ADMIN")).status_code == 200

    # Customer can cancel in PLACED state
    assert (
        client.post(
            f"/api/v1/orders/{order_id}/cancel",
            headers=_auth_header(app, "usr_c1", "CUSTOMER"),
        ).status_code
        == 200
    )

    # Confirming a cancelled order fails (409)
    assert (
        client.patch(
            f"/api/v1/orders/{order_id}/status",
            json={"status": "CONFIRMED"},
            headers=_auth_header(app, "usr_o1", "RESTAURANT"),
        ).status_code
        == 409
    )

    # Another order confirmed cannot be cancelled by customer (409)
    order2 = _place_order(client, app, customer_id="usr_c1").get_json()["order"]["order_id"]
    assert (
        client.patch(
            f"/api/v1/orders/{order2}/status",
            json={"status": "CONFIRMED"},
            headers=_auth_header(app, "usr_o1", "RESTAURANT"),
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/v1/orders/{order2}/cancel",
            headers=_auth_header(app, "usr_c1", "CUSTOMER"),
        ).status_code
        == 409
    )


def test_sns_skip_when_unset_and_non_fatal_on_error(env) -> None:
    app, client, orders, sns = env

    # Unset topic ARN skips gracefully without calling publish
    app.config["SNS_ORDER_EVENTS_TOPIC_ARN"] = ""
    order_id = _place_order(client, app).get_json()["order"]["order_id"]
    assert len(sns.published) == 0
    assert orders.items[order_id]["status"] == "PLACED"

    # SNS ClientError during transition does NOT fail or roll back DynamoDB state
    app.config["SNS_ORDER_EVENTS_TOPIC_ARN"] = OrderTestConfig.SNS_ORDER_EVENTS_TOPIC_ARN
    sns.fail = True
    resp = client.patch(
        f"/api/v1/orders/{order_id}/status",
        json={"status": "CONFIRMED"},
        headers=_auth_header(app, "usr_o1", "RESTAURANT"),
    )
    assert resp.status_code == 200
    assert orders.items[order_id]["status"] == "CONFIRMED"
