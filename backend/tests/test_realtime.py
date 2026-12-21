"""Comprehensive tests for Slice 5 JWT-authenticated Socket.IO rooms and ephemeral Redis GPS."""

from __future__ import annotations

import ast
import time
from decimal import Decimal
from pathlib import Path
from typing import Any

import jwt
import pytest
from redis.exceptions import RedisError

from app import create_app
from app.config import ProductionConfig, TestingConfig
from app.extensions import socketio
from app.sockets.events import _connected_users


class FakeRedis:
    def __init__(self) -> None:
        self.store: dict[str, str] = {}
        self.ttls: dict[str, int] = {}
        self.blocklist: set[str] = set()
        self.fail: bool = False

    def ping(self) -> bool:
        if self.fail:
            raise RedisError("Redis unavailable")
        return True

    def exists(self, key: str) -> int:
        if self.fail:
            raise RedisError("Redis unavailable")
        return 1 if key in self.blocklist or key in self.store else 0

    def get(self, key: str) -> str | None:
        if self.fail:
            raise RedisError("Redis unavailable")
        return self.store.get(key)

    def set(self, key: str, value: str, ex: int | None = None, nx: bool = False) -> bool:
        if self.fail:
            raise RedisError("Redis unavailable")
        if nx and key in self.store:
            return False
        self.store[key] = value
        if ex is not None:
            self.ttls[key] = ex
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
        return {"Items": [dict(v) for (r, _), v in self.items.items() if r == rid]}


class FakeOrdersTable:
    def __init__(self) -> None:
        self.items: dict[str, dict[str, Any]] = {}
        self.write_count: int = 0

    def put_item(self, Item: dict[str, Any], ConditionExpression: str = "") -> dict[str, Any]:
        self.write_count += 1
        self.items[Item["order_id"]] = dict(Item)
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
        self.write_count += 1
        record = dict(self.items[Key["order_id"]])
        for clause in UpdateExpression[4:].split(","):
            lhs, rhs = [p.strip() for p in clause.split("=", 1)]
            attr = ExpressionAttributeNames.get(lhs, lhs)
            record[attr] = ExpressionAttributeValues[rhs]
        self.items[Key["order_id"]] = record
        return {"Attributes": dict(record)}


class RealtimeTestConfig(TestingConfig):
    SNS_ORDER_EVENTS_TOPIC_ARN = ""
    RIDER_LOCATION_TTL_SECONDS = 300
    RIDER_LOCATION_MIN_INTERVAL_SECONDS = 2


def _make_token(
    app,
    user_id: str,
    role: str,
    *,
    token_type: str = "access",
    jti: str | None = None,
    exp_offset: int = 900,
) -> str:
    now = int(time.time())
    return jwt.encode(
        {
            "sub": user_id,
            "role": role,
            "type": token_type,
            "jti": jti or f"jti-{user_id}-{token_type}-{now}",
            "iat": now,
            "exp": now + exp_offset,
        },
        app.config["JWT_SECRET_KEY"],
        algorithm="HS256",
    )


def _auth_header(app, user_id: str, role: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {_make_token(app, user_id, role)}"}


@pytest.fixture()
def env():
    _connected_users.clear()
    app = create_app(RealtimeTestConfig)
    fake_redis = FakeRedis()
    users = {
        "usr_c1": {"user_id": "usr_c1", "full_name": "Arjun", "phone": "+919876543210", "role": "CUSTOMER"},
        "usr_r1": {"user_id": "usr_r1", "full_name": "Vikram", "phone": "+919876543212", "role": "RIDER"},
        "usr_r2": {"user_id": "usr_r2", "full_name": "Other Rider", "phone": "+919876543213", "role": "RIDER"},
    }
    restaurants: dict[tuple[str, str], dict[str, Any]] = {
        ("rst_1", "META"): {
            "restaurant_id": "rst_1",
            "entity_key": "META",
            "owner_id": "usr_o1",
            "name": "Spice Route",
            "is_open": "OPEN",
            "avg_prep_mins": 20,
            "location": {"address": "10 Main St", "lat": Decimal("17.41"), "lng": Decimal("78.44")},
        },
        ("rst_1", "ITEM#itm_1"): {
            "restaurant_id": "rst_1",
            "entity_key": "ITEM#itm_1",
            "item_id": "itm_1",
            "name": "Biryani",
            "price": Decimal("250"),
            "is_available": True,
        },
    }
    orders = FakeOrdersTable()

    app.extensions["redis"] = fake_redis
    app.extensions["aws"]["users_table"] = FakeUsersTable(users)
    app.extensions["aws"]["restaurants_table"] = FakeRestaurantsTable(restaurants)
    app.extensions["aws"]["orders_table"] = orders
    yield app, app.test_client(), fake_redis, orders
    _connected_users.clear()


def _connect(app, token: str | None = None, *, use_header: bool = False):
    if token is None:
        return socketio.test_client(app)
    if use_header:
        return socketio.test_client(app, headers={"Authorization": f"Bearer {token}"})
    return socketio.test_client(app, auth={"token": token})


def _events_by_name(received: list[dict[str, Any]], name: str) -> list[dict[str, Any]]:
    return [evt["args"][0] for evt in received if evt["name"] == name]


def test_socket_handshake_auth_enforcement(env) -> None:
    app, _, fake_redis, _ = env

    # Missing, expired, refresh-type, and blocklisted tokens rejected
    assert not _connect(app).is_connected()
    assert not _connect(app, _make_token(app, "usr_c1", "CUSTOMER", exp_offset=-10)).is_connected()
    assert not _connect(app, _make_token(app, "usr_c1", "CUSTOMER", token_type="refresh")).is_connected()

    revoked_tok = _make_token(app, "usr_c1", "CUSTOMER", jti="revoked-jti")
    fake_redis.blocklist.add("jwt:blocklist:revoked-jti")
    assert not _connect(app, revoked_tok).is_connected()

    # Redis outage fails closed
    fake_redis.fail = True
    assert not _connect(app, _make_token(app, "usr_c1", "CUSTOMER")).is_connected()
    fake_redis.fail = False

    # Valid auth dict and Bearer header connect cleanly
    c1 = _connect(app, _make_token(app, "usr_c1", "CUSTOMER"))
    c2 = _connect(app, _make_token(app, "usr_c1", "CUSTOMER", jti="hdr-jti"), use_header=True)
    assert c1.is_connected()
    assert c2.is_connected()

    # auth:refresh succeeds for same user and rejects mismatched user
    c1.emit("auth:refresh", {"token": _make_token(app, "usr_c1", "CUSTOMER", jti="refreshed-jti")})
    assert _events_by_name(c1.get_received(), "auth:refreshed") == [{"ok": True}]
    c1.emit("auth:refresh", {"token": _make_token(app, "usr_c2", "CUSTOMER", jti="other-jti")})
    assert len(_events_by_name(c1.get_received(), "error")) == 1

    c1.disconnect()
    c2.disconnect()


def test_room_authorization_and_lifecycle_broadcasts(env) -> None:
    app, http, _, _ = env

    # Connect clients for every role
    owner = _connect(app, _make_token(app, "usr_o1", "RESTAURANT"))
    other_owner = _connect(app, _make_token(app, "usr_o2", "RESTAURANT"))
    cust = _connect(app, _make_token(app, "usr_c1", "CUSTOMER"))
    other_cust = _connect(app, _make_token(app, "usr_c2", "CUSTOMER"))
    rider1 = _connect(app, _make_token(app, "usr_r1", "RIDER"))
    rider2 = _connect(app, _make_token(app, "usr_r2", "RIDER"))
    admin = _connect(app, _make_token(app, "usr_admin", "ADMIN"))

    # Restaurant room & rider pool RBAC
    owner.emit("join_restaurant", {"restaurant_id": "rst_1"})
    assert _events_by_name(owner.get_received(), "room:joined") == [{"room": "restaurant:rst_1"}]
    other_owner.emit("join_restaurant", {"restaurant_id": "rst_1"})
    assert _events_by_name(other_owner.get_received(), "error")[0]["code"] == "FORBIDDEN"

    rider1.emit("join_riders_pool", {})
    assert _events_by_name(rider1.get_received(), "room:joined") == [{"room": "riders_pool"}]
    cust.emit("join_riders_pool", {})
    assert _events_by_name(cust.get_received(), "error")[0]["code"] == "FORBIDDEN"

    # Place order -> emits order:created to restaurant:rst_1
    order = http.post(
        "/api/v1/orders",
        json={
            "restaurant_id": "rst_1",
            "payment_method": "COD",
            "delivery_address": {"street": "12 MG Road", "lat": 17.42, "lng": 78.45},
            "items": [{"item_id": "itm_1", "quantity": 1}],
        },
        headers=_auth_header(app, "usr_c1", "CUSTOMER"),
    ).get_json()["order"]
    oid = order["order_id"]

    created_events = _events_by_name(owner.get_received(), "order:created")
    assert len(created_events) == 1 and created_events[0]["order_id"] == oid

    # Authorized participants join order room; non-participants rejected
    for authorized in (cust, owner, admin):
        authorized.emit("join_order", {"order_id": oid})
        assert _events_by_name(authorized.get_received(), "room:joined") == [{"room": f"order:{oid}"}]

    for unauthorized in (other_cust, other_owner, rider2):
        unauthorized.emit("join_order", {"order_id": oid})
        assert _events_by_name(unauthorized.get_received(), "error")[0]["code"] == "FORBIDDEN"

    # Advance to READY_FOR_PICKUP -> order:ready sent to riders_pool WITHOUT customer PII
    for st in ("CONFIRMED", "PREPARING", "READY_FOR_PICKUP"):
        assert (
            http.patch(
                f"/api/v1/orders/{oid}/status",
                json={"status": st},
                headers=_auth_header(app, "usr_o1", "RESTAURANT"),
            ).status_code
            == 200
        )

    cust_updates = _events_by_name(cust.get_received(), "order:updated")
    assert [e["status"] for e in cust_updates] == ["CONFIRMED", "PREPARING", "READY_FOR_PICKUP"]

    ready_events = _events_by_name(rider1.get_received(), "order:ready")
    assert len(ready_events) == 1
    assert ready_events[0]["order_id"] == oid
    assert "customer_phone" not in ready_events[0]
    assert "customer_name" not in ready_events[0]
    assert "delivery_address" not in ready_events[0]

    # Non-participant received zero order broadcasts
    assert _events_by_name(other_cust.get_received(), "order:updated") == []

    # Claim order -> order:claimed emitted to riders_pool
    assert (
        http.post(f"/api/v1/orders/{oid}/claim", headers=_auth_header(app, "usr_r1", "RIDER")).status_code
        == 200
    )
    assert _events_by_name(rider1.get_received(), "order:claimed") == [{"order_id": oid}]


def test_live_rider_gps_ephemeral_redis_throttle_and_auth(env) -> None:
    app, http, fake_redis, orders = env

    # Create order and move to RIDER_ASSIGNED with usr_r1
    oid = http.post(
        "/api/v1/orders",
        json={
            "restaurant_id": "rst_1",
            "payment_method": "COD",
            "delivery_address": {"street": "12 MG Road", "lat": 17.42, "lng": 78.45},
            "items": [{"item_id": "itm_1", "quantity": 1}],
        },
        headers=_auth_header(app, "usr_c1", "CUSTOMER"),
    ).get_json()["order"]["order_id"]

    # GPS rejected before rider assignment (403 for unassigned rider)
    assert (
        http.post(
            f"/api/v1/delivery/{oid}/location",
            json={"lat": 17.415, "lng": 78.445},
            headers=_auth_header(app, "usr_r1", "RIDER"),
        ).status_code
        == 403
    )

    for st in ("CONFIRMED", "PREPARING", "READY_FOR_PICKUP"):
        http.patch(
            f"/api/v1/orders/{oid}/status",
            json={"status": st},
            headers=_auth_header(app, "usr_o1", "RESTAURANT"),
        )
    http.post(f"/api/v1/orders/{oid}/claim", headers=_auth_header(app, "usr_r1", "RIDER"))

    # Empty GPS snapshot returns null for authorized participant; 403 for stranger
    empty_loc = http.get(f"/api/v1/orders/{oid}/location", headers=_auth_header(app, "usr_c1", "CUSTOMER"))
    assert empty_loc.status_code == 200 and empty_loc.get_json()["location"] is None
    assert http.get(f"/api/v1/orders/{oid}/location", headers=_auth_header(app, "usr_c2", "CUSTOMER")).status_code == 403

    cust = _connect(app, _make_token(app, "usr_c1", "CUSTOMER"))
    rider1 = _connect(app, _make_token(app, "usr_r1", "RIDER"))
    rider2 = _connect(app, _make_token(app, "usr_r2", "RIDER"))
    cust.emit("join_order", {"order_id": oid})
    cust.get_received()

    # Non-assigned rider and customer cannot publish GPS via Socket.IO
    rider2.emit("rider:location", {"order_id": oid, "lat": 17.415, "lng": 78.445})
    assert _events_by_name(rider2.get_received(), "error")[0]["code"] == "FORBIDDEN"
    cust.emit("rider:location", {"order_id": oid, "lat": 17.415, "lng": 78.445})
    assert _events_by_name(cust.get_received(), "error")[0]["code"] == "FORBIDDEN"

    # Invalid coordinates rejected
    rider1.emit("rider:location", {"order_id": oid, "lat": 999, "lng": 78.445})
    assert _events_by_name(rider1.get_received(), "error")[0]["code"] == "BAD_REQUEST"

    # Valid GPS ping writes to Redis with TTL (ZERO DynamoDB writes) and broadcasts
    writes_before = orders.write_count
    rider1.emit("rider:location", {"order_id": oid, "lat": 17.415, "lng": 78.445, "speed_kmh": 24})
    assert orders.write_count == writes_before
    assert f"rider:loc:{oid}" in fake_redis.store
    assert fake_redis.ttls[f"rider:loc:{oid}"] == 300

    loc_events = _events_by_name(cust.get_received(), "rider:location")
    assert len(loc_events) == 1
    assert loc_events[0]["lat"] == 17.415
    assert "eta_minutes" in loc_events[0]

    # Immediate duplicate ping throttled
    rider1.emit("rider:location", {"order_id": oid, "lat": 17.416, "lng": 78.446})
    assert _events_by_name(rider1.get_received(), "error")[0]["code"] == "TOO_MANY_REQUESTS"

    # GET /api/v1/orders/<id>/location returns latest snapshot
    fetched = http.get(f"/api/v1/orders/{oid}/location", headers=_auth_header(app, "usr_c1", "CUSTOMER"))
    assert fetched.status_code == 200
    assert fetched.get_json()["location"]["lat"] == 17.415

    # REST POST /api/v1/delivery/<id>/location rejects throttled duplicate with 429
    throttled_rest = http.post(
        f"/api/v1/delivery/{oid}/location",
        json={"lat": 17.417, "lng": 78.447},
        headers=_auth_header(app, "usr_r1", "RIDER"),
    )
    assert throttled_rest.status_code == 429


def test_production_forbids_wildcard_cors() -> None:
    class BadProdConfig(ProductionConfig):
        JWT_SECRET_KEY = "prod-secret-key-at-least-32-bytes-long"
        CORS_ORIGINS = ["*"]

    with pytest.raises(RuntimeError, match="Wildcard"):
        create_app(BadProdConfig)


def test_sockets_do_not_import_boto3() -> None:
    sockets_dir = Path(__file__).resolve().parent.parent / "app" / "sockets"
    for py_file in sockets_dir.rglob("*.py"):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert alias.name.split(".")[0] not in {"boto3", "botocore"}, py_file
            elif isinstance(node, ast.ImportFrom) and node.module:
                assert node.module.split(".")[0] not in {"boto3", "botocore"}, py_file
