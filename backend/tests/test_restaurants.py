"""Comprehensive tests for Slice 3 restaurants, menus, ownership, and S3 presigned media."""

from __future__ import annotations

import importlib.util
import time
from decimal import Decimal
from pathlib import Path
from typing import Any

import jwt
import pytest
from botocore.exceptions import ClientError

from app import create_app
from app.config import TestingConfig
from app.extensions import get_s3_client
from app.repositories.base import to_decimal


def _assert_no_raw_floats(value: Any, path: str = "$") -> None:
    """Assert DynamoDB write payloads never contain raw Python float values."""
    assert not isinstance(value, float), f"Raw float found at {path}: {value!r}"
    if isinstance(value, dict):
        for k, v in value.items():
            _assert_no_raw_floats(v, f"{path}.{k}")
    elif isinstance(value, list):
        for idx, v in enumerate(value):
            _assert_no_raw_floats(v, f"{path}[{idx}]")


class FakeRedis:
    def ping(self) -> bool:
        return True

    def exists(self, key: str) -> int:
        return 0

    def set(self, key: str, value: str, ex: int | None = None, nx: bool = False) -> bool:
        return True


class FakeRestaurantsTable:
    """In-memory DynamoDB stub enforcing PK/SK composite keys, GSIs, and Decimal-only writes."""

    def __init__(self) -> None:
        self.items: dict[tuple[str, str], dict[str, Any]] = {}

    def _cond_failed(self, op: str) -> ClientError:
        return ClientError(
            {"Error": {"Code": "ConditionalCheckFailedException", "Message": "Condition failed"}},
            op,
        )

    def get_item(self, Key: dict[str, Any]) -> dict[str, Any]:
        pk = (Key["restaurant_id"], Key["entity_key"])
        item = self.items.get(pk)
        return {"Item": dict(item)} if item is not None else {}

    def put_item(self, Item: dict[str, Any], ConditionExpression: str = "") -> dict[str, Any]:
        _assert_no_raw_floats(Item)
        pk = (Item["restaurant_id"], Item["entity_key"])
        if "attribute_not_exists" in ConditionExpression and pk in self.items:
            raise self._cond_failed("PutItem")
        self.items[pk] = dict(Item)
        return {}

    def update_item(
        self,
        Key: dict[str, Any],
        UpdateExpression: str,
        ExpressionAttributeNames: dict[str, str],
        ExpressionAttributeValues: dict[str, Any],
        ConditionExpression: str = "",
        ReturnValues: str = "NONE",
    ) -> dict[str, Any]:
        _assert_no_raw_floats(ExpressionAttributeValues)
        pk = (Key["restaurant_id"], Key["entity_key"])
        if "attribute_exists" in ConditionExpression and pk not in self.items:
            raise self._cond_failed("UpdateItem")
        record = dict(self.items[pk])
        assert UpdateExpression.startswith("SET ")
        for clause in UpdateExpression[4:].split(","):
            lhs, rhs = [part.strip() for part in clause.split("=", 1)]
            attr_name = ExpressionAttributeNames[lhs]
            record[attr_name] = ExpressionAttributeValues[rhs]
        self.items[pk] = record
        return {"Attributes": dict(record)} if ReturnValues == "ALL_NEW" else {}

    def delete_item(self, Key: dict[str, Any], ConditionExpression: str = "") -> dict[str, Any]:
        pk = (Key["restaurant_id"], Key["entity_key"])
        if "attribute_exists" in ConditionExpression and pk not in self.items:
            raise self._cond_failed("DeleteItem")
        del self.items[pk]
        return {}

    def query(
        self,
        KeyConditionExpression: Any,
        IndexName: str | None = None,
        ScanIndexForward: bool = True,
        Limit: int | None = None,
        ExclusiveStartKey: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        eq_val = KeyConditionExpression._values[1]

        if IndexName == "status-rating-index":
            rows = [
                dict(v)
                for v in self.items.values()
                if v.get("entity_key") == "META" and v.get("is_open") == eq_val
            ]
            rows.sort(key=lambda r: (r.get("rating", Decimal("0")), r["restaurant_id"]), reverse=not ScanIndexForward)
            start = 0
            if ExclusiveStartKey:
                for idx, row in enumerate(rows):
                    if row["restaurant_id"] == ExclusiveStartKey.get("restaurant_id"):
                        start = idx + 1
                        break
            page = rows[start : start + Limit] if Limit else rows[start:]
            lek = None
            if Limit and start + Limit < len(rows):
                last = page[-1]
                lek = {
                    "restaurant_id": last["restaurant_id"],
                    "entity_key": last["entity_key"],
                    "is_open": last["is_open"],
                    "rating": last["rating"],
                }
            res: dict[str, Any] = {"Items": page}
            if lek:
                res["LastEvaluatedKey"] = lek
            return res

        if IndexName == "owner-index":
            rows = [
                dict(v)
                for v in self.items.values()
                if v.get("entity_key") == "META" and v.get("owner_id") == eq_val
            ]
            rows.sort(key=lambda r: r["restaurant_id"])
            return {"Items": rows[:Limit] if Limit else rows}

        # Base table single-partition query by restaurant_id
        rows = [dict(v) for (rid, _), v in self.items.items() if rid == eq_val]
        rows.sort(key=lambda r: r["entity_key"])
        return {"Items": rows}


class FakeS3Client:
    def __init__(self) -> None:
        self.post_calls: list[dict[str, Any]] = []
        self.get_calls: list[dict[str, Any]] = []

    def generate_presigned_post(
        self,
        Bucket: str,
        Key: str,
        Fields: dict[str, str],
        Conditions: list[Any],
        ExpiresIn: int,
    ) -> dict[str, Any]:
        self.post_calls.append(
            {
                "Bucket": Bucket,
                "Key": Key,
                "Fields": Fields,
                "Conditions": Conditions,
                "ExpiresIn": ExpiresIn,
            }
        )
        return {
            "url": f"https://{Bucket}.s3.ap-south-2.amazonaws.com/",
            "fields": {"key": Key, "Content-Type": Fields["Content-Type"], "policy": "fake-policy"},
        }

    def generate_presigned_url(
        self, ClientMethod: str, Params: dict[str, Any], ExpiresIn: int
    ) -> str:
        self.get_calls.append({"ClientMethod": ClientMethod, "Params": Params, "ExpiresIn": ExpiresIn})
        return f"https://{Params['Bucket']}.s3.ap-south-2.amazonaws.com/{Params['Key']}?sig=fake"


class RestaurantTestConfig(TestingConfig):
    S3_MEDIA_BUCKET = "quickbite-media-test"
    S3_MAX_UPLOAD_BYTES = 5 * 1024 * 1024


def _make_token(app, user_id: str, role: str) -> str:
    now = int(time.time())
    return jwt.encode(
        {
            "sub": user_id,
            "role": role,
            "type": "access",
            "jti": f"jti-{user_id}-{role}-{now}",
            "iat": now,
            "exp": now + 900,
        },
        app.config["JWT_SECRET_KEY"],
        algorithm="HS256",
    )


def _auth_header(app, user_id: str, role: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {_make_token(app, user_id, role)}"}


def _seed_restaurants_from_script(table: FakeRestaurantsTable) -> None:
    seed_path = Path(__file__).resolve().parent.parent.parent / "infra" / "seed_db.py"
    spec = importlib.util.spec_from_file_location("seed_db_rst_mod", seed_path)
    assert spec and spec.loader
    seed_mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(seed_mod)

    for entry in seed_mod.get_seed_restaurants("2026-12-21T00:00:00Z"):
        meta = to_decimal(entry["meta"])
        table.items[(meta["restaurant_id"], "META")] = meta
        for raw_item in entry["items"]:
            item = to_decimal(
                {
                    "restaurant_id": meta["restaurant_id"],
                    "entity_key": f"ITEM#{raw_item['item_id']}",
                    **raw_item,
                }
            )
            table.items[(item["restaurant_id"], item["entity_key"])] = item


@pytest.fixture()
def env():
    app = create_app(RestaurantTestConfig)
    table = FakeRestaurantsTable()
    s3 = FakeS3Client()
    app.extensions["redis"] = FakeRedis()
    app.extensions["aws"]["restaurants_table"] = table
    # Keep s3 as None initially only in dedicated lazy test; set fake here for normal tests.
    app.extensions["aws"]["s3"] = s3
    client = app.test_client()
    return app, client, table, s3


def test_lazy_s3_client_initialization() -> None:
    app = create_app(RestaurantTestConfig)
    assert app.extensions["aws"]["s3"] is None
    with app.app_context():
        s3_client = get_s3_client()
        assert s3_client is not None
        assert s3_client.meta.region_name == "ap-south-2"
        assert get_s3_client() is s3_client


def test_public_listing_pagination_and_seeded_detail(env) -> None:
    app, client, table, s3 = env
    _seed_restaurants_from_script(table)

    page1 = client.get("/api/v1/restaurants?limit=2")
    assert page1.status_code == 200
    body1 = page1.get_json()
    assert len(body1["items"]) == 2
    assert body1["next_cursor"] is not None
    # Sorted by rating descending (Coromandel 4.8, Spice Route 4.7)
    assert body1["items"][0]["rating"] >= body1["items"][1]["rating"]
    # Seeded restaurants intentionally omit placeholder/stock food photos.
    assert body1["items"][0]["cover_image_url"] is None

    page2 = client.get(f"/api/v1/restaurants?limit=2&cursor={body1['next_cursor']}")
    assert page2.status_code == 200
    body2 = page2.get_json()
    assert len(body2["items"]) == 2
    assert body2["items"][0]["restaurant_id"] not in {i["restaurant_id"] for i in body1["items"]}

    # Invalid cursor & limit return 400
    assert client.get("/api/v1/restaurants?cursor=!!!not-base64!!!").status_code == 400
    assert client.get("/api/v1/restaurants?limit=0").status_code == 400

    # Detail + menu retrieval via single partition query
    detail = client.get("/api/v1/restaurants/rst_101")
    assert detail.status_code == 200
    d_body = detail.get_json()
    assert d_body["restaurant"]["restaurant_id"] == "rst_101"
    assert len(d_body["menu"]) == 5
    assert d_body["menu"][0]["image_url"] is None

    # Verify S3 presigned GET URL signing when a real owner-uploaded media key exists
    table.items[("rst_101", "META")]["cover_image_key"] = "menu/rst_101/cover.webp"
    first_sk = next(sk for (pk, sk) in table.items if pk == "rst_101" and sk.startswith("ITEM#"))
    table.items[("rst_101", first_sk)]["image_key"] = "menu/rst_101/dish.webp"
    signed_detail = client.get("/api/v1/restaurants/rst_101").get_json()
    assert signed_detail["restaurant"]["cover_image_url"].startswith(
        "https://quickbite-media-test.s3.ap-south-2.amazonaws.com/menu/rst_101/"
    )
    assert signed_detail["menu"][0]["image_url"].startswith(
        "https://quickbite-media-test.s3.ap-south-2.amazonaws.com/menu/rst_101/"
    )
    assert len(s3.get_calls) > 0

    assert client.get("/api/v1/restaurants/rst_does_not_exist").status_code == 404


def test_restaurant_create_update_and_ownership_rbac(env) -> None:
    app, client, table, _ = env
    payload = {
        "name": "Banyan Leaf Bistro",
        "cuisine": "South Indian",
        "avg_prep_mins": 18,
        "location": {"address": "22 Lake View Road", "lat": 17.4123, "lng": 78.4482},
    }

    # CUSTOMER and RIDER rejected with 403
    assert client.post("/api/v1/restaurants", json=payload, headers=_auth_header(app, "usr_c1", "CUSTOMER")).status_code == 403
    assert client.post("/api/v1/restaurants", json=payload, headers=_auth_header(app, "usr_r1", "RIDER")).status_code == 403

    # RESTAURANT creates restaurant bound to its own user_id
    created = client.post("/api/v1/restaurants", json=payload, headers=_auth_header(app, "usr_o1", "RESTAURANT"))
    assert created.status_code == 201
    rst = created.get_json()["restaurant"]
    rst_id = rst["restaurant_id"]
    assert rst["owner_id"] == "usr_o1"

    # Stored floats were converted to Decimal
    raw_stored = table.items[(rst_id, "META")]
    assert isinstance(raw_stored["location"]["lat"], Decimal)
    assert isinstance(raw_stored["rating"], Decimal)

    # Owner /mine query
    mine = client.get("/api/v1/restaurants/mine", headers=_auth_header(app, "usr_o1", "RESTAURANT"))
    assert mine.status_code == 200
    assert [r["restaurant_id"] for r in mine.get_json()["items"]] == [rst_id]

    # Different RESTAURANT owner receives 403
    other = client.patch(
        f"/api/v1/restaurants/{rst_id}",
        json={"is_open": "CLOSED"},
        headers=_auth_header(app, "usr_o2", "RESTAURANT"),
    )
    assert other.status_code == 403

    # Owner and ADMIN can update
    ok_owner = client.patch(
        f"/api/v1/restaurants/{rst_id}",
        json={"is_open": "CLOSED", "avg_prep_mins": 25},
        headers=_auth_header(app, "usr_o1", "RESTAURANT"),
    )
    assert ok_owner.status_code == 200
    assert ok_owner.get_json()["restaurant"]["is_open"] == "CLOSED"

    ok_admin = client.patch(
        f"/api/v1/restaurants/{rst_id}",
        json={"is_open": "OPEN"},
        headers=_auth_header(app, "usr_admin", "ADMIN"),
    )
    assert ok_admin.status_code == 200
    assert ok_admin.get_json()["restaurant"]["is_open"] == "OPEN"

    # Cross-restaurant cover image key rejected
    bad_key = client.patch(
        f"/api/v1/restaurants/{rst_id}",
        json={"cover_image_key": "menu/rst_other/stolen.jpg"},
        headers=_auth_header(app, "usr_o1", "RESTAURANT"),
    )
    assert bad_key.status_code == 400


def test_menu_item_crud_decimal_and_errors(env) -> None:
    app, client, table, _ = env
    rst_id = client.post(
        "/api/v1/restaurants",
        json={
            "name": "Spice Hub",
            "cuisine": "Indian",
            "avg_prep_mins": 20,
            "location": {"address": "10 Main St", "lat": 17.385, "lng": 78.4867},
        },
        headers=_auth_header(app, "usr_o1", "RESTAURANT"),
    ).get_json()["restaurant"]["restaurant_id"]

    # Create menu item with fractional price
    add = client.post(
        f"/api/v1/restaurants/{rst_id}/menu",
        json={
            "name": "Masala Chai",
            "description": "Spiced milk tea",
            "price": 49.5,
            "category": "Beverages",
            "is_veg": True,
        },
        headers=_auth_header(app, "usr_o1", "RESTAURANT"),
    )
    assert add.status_code == 201
    item = add.get_json()["item"]
    item_id = item["item_id"]
    assert item["price"] == 49.5
    assert isinstance(table.items[(rst_id, f"ITEM#{item_id}")]["price"], Decimal)

    # Validation errors (400)
    assert (
        client.post(
            f"/api/v1/restaurants/{rst_id}/menu",
            json={"name": "Bad", "price": -5, "category": "Drinks"},
            headers=_auth_header(app, "usr_o1", "RESTAURANT"),
        ).status_code
        == 400
    )
    assert (
        client.post(
            f"/api/v1/restaurants/{rst_id}/menu",
            json={"name": "Bad", "price": 12.345, "category": "Drinks"},
            headers=_auth_header(app, "usr_o1", "RESTAURANT"),
        ).status_code
        == 400
    )

    # Non-owner forbidden (403)
    assert (
        client.patch(
            f"/api/v1/restaurants/{rst_id}/menu/{item_id}",
            json={"is_available": False},
            headers=_auth_header(app, "usr_o2", "RESTAURANT"),
        ).status_code
        == 403
    )

    # Owner update (200)
    upd = client.patch(
        f"/api/v1/restaurants/{rst_id}/menu/{item_id}",
        json={"is_available": False, "price": 55},
        headers=_auth_header(app, "usr_o1", "RESTAURANT"),
    )
    assert upd.status_code == 200
    assert upd.get_json()["item"]["is_available"] is False
    assert upd.get_json()["item"]["price"] == 55

    # Missing item update/delete (404)
    assert (
        client.patch(
            f"/api/v1/restaurants/{rst_id}/menu/itm_missing",
            json={"is_available": False},
            headers=_auth_header(app, "usr_o1", "RESTAURANT"),
        ).status_code
        == 404
    )
    assert (
        client.delete(
            f"/api/v1/restaurants/{rst_id}/menu/itm_missing",
            headers=_auth_header(app, "usr_o1", "RESTAURANT"),
        ).status_code
        == 404
    )

    # Delete existing item (200)
    deleted = client.delete(
        f"/api/v1/restaurants/{rst_id}/menu/{item_id}",
        headers=_auth_header(app, "usr_o1", "RESTAURANT"),
    )
    assert deleted.status_code == 200
    assert (rst_id, f"ITEM#{item_id}") not in table.items


def test_presigned_upload_url_constraints_and_missing_bucket(env) -> None:
    app, client, _, s3 = env
    rst_id = client.post(
        "/api/v1/restaurants",
        json={
            "name": "Coastal Kitchen",
            "cuisine": "Seafood",
            "avg_prep_mins": 25,
            "location": {"address": "99 Beach Rd", "lat": 17.4, "lng": 78.5},
        },
        headers=_auth_header(app, "usr_o1", "RESTAURANT"),
    ).get_json()["restaurant"]["restaurant_id"]

    # Valid MIME succeeds with scoped menu/<restaurant_id>/<uuid>.<ext> key & size cap
    ok = client.post(
        f"/api/v1/restaurants/{rst_id}/upload-url",
        json={"content_type": "image/webp", "file_size": 1024},
        headers=_auth_header(app, "usr_o1", "RESTAURANT"),
    )
    assert ok.status_code == 200
    body = ok.get_json()
    assert body["object_key"].startswith(f"menu/{rst_id}/")
    assert body["object_key"].endswith(".webp")
    assert body["expires_in"] == 300
    assert ["content-length-range", 1, app.config["S3_MAX_UPLOAD_BYTES"]] in s3.post_calls[-1]["Conditions"]

    # Disallowed MIME / oversized file / client-supplied filename rejected (400)
    assert (
        client.post(
            f"/api/v1/restaurants/{rst_id}/upload-url",
            json={"content_type": "image/svg+xml"},
            headers=_auth_header(app, "usr_o1", "RESTAURANT"),
        ).status_code
        == 400
    )
    assert (
        client.post(
            f"/api/v1/restaurants/{rst_id}/upload-url",
            json={"content_type": "image/png", "file_size": app.config["S3_MAX_UPLOAD_BYTES"] + 1},
            headers=_auth_header(app, "usr_o1", "RESTAURANT"),
        ).status_code
        == 400
    )
    assert (
        client.post(
            f"/api/v1/restaurants/{rst_id}/upload-url",
            json={"content_type": "image/jpeg", "object_key": "../../etc/passwd"},
            headers=_auth_header(app, "usr_o1", "RESTAURANT"),
        ).status_code
        == 400
    )

    # Non-owner and CUSTOMER rejected (403)
    assert (
        client.post(
            f"/api/v1/restaurants/{rst_id}/upload-url",
            json={"content_type": "image/jpeg"},
            headers=_auth_header(app, "usr_o2", "RESTAURANT"),
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/v1/restaurants/{rst_id}/upload-url",
            json={"content_type": "image/jpeg"},
            headers=_auth_header(app, "usr_c1", "CUSTOMER"),
        ).status_code
        == 403
    )

    # Missing S3_MEDIA_BUCKET returns explicit 503 error rather than crashing
    app.config["S3_MEDIA_BUCKET"] = ""
    missing = client.post(
        f"/api/v1/restaurants/{rst_id}/upload-url",
        json={"content_type": "image/png"},
        headers=_auth_header(app, "usr_o1", "RESTAURANT"),
    )
    assert missing.status_code == 503
    assert missing.get_json()["error"]["code"] == "SERVICE_UNAVAILABLE"


def test_local_images_allowed_only_in_development(env) -> None:
    app, client, _, _ = env
    rst_id = client.post(
        "/api/v1/restaurants",
        json={
            "name": "Dev Test Kitchen",
            "cuisine": "Indian",
            "avg_prep_mins": 20,
            "location": {"address": "10 Dev St", "lat": 17.4, "lng": 78.5},
        },
        headers=_auth_header(app, "usr_o1", "RESTAURANT"),
    ).get_json()["restaurant"]["restaurant_id"]

    # Rejected outside development (APP_ENV=testing)
    assert (
        client.patch(
            f"/api/v1/restaurants/{rst_id}",
            json={"cover_image_key": "/images/cover.webp"},
            headers=_auth_header(app, "usr_o1", "RESTAURANT"),
        ).status_code
        == 400
    )

    # Allowed strictly when APP_ENV=development and returned directly without S3 signing
    app.config["APP_ENV"] = "development"
    ok = client.patch(
        f"/api/v1/restaurants/{rst_id}",
        json={"cover_image_key": "/images/cover.webp"},
        headers=_auth_header(app, "usr_o1", "RESTAURANT"),
    )
    assert ok.status_code == 200
    assert ok.get_json()["restaurant"]["cover_image_url"] == "/images/cover.webp"


def test_menu_item_deterministic_id_and_tags(env) -> None:
    app, client, _, _ = env
    headers = _auth_header(app, "usr_o1", "RESTAURANT")
    rst_id = client.post(
        "/api/v1/restaurants",
        json={
            "name": "Tag Test Kitchen",
            "cuisine": "Biryani, Mandi",
            "avg_prep_mins": 20,
            "location": {"address": "10 Tag Rd", "lat": 13.63, "lng": 79.51},
        },
        headers=headers,
    ).get_json()["restaurant"]["restaurant_id"]

    created = client.post(
        f"/api/v1/restaurants/{rst_id}/menu",
        json={
            "item_id": "itm_deadbeef",
            "name": "Chicken Mandi",
            "category": "Mandi",
            "price": 650,
            "is_veg": False,
            "is_available": True,
            "tags": ["Spicy", "spicy", "Chef Pick"],
        },
        headers=headers,
    )
    assert created.status_code == 201
    item = created.get_json()["item"]
    assert item["item_id"] == "itm_deadbeef"
    assert item["tags"] == ["Spicy", "Chef Pick"]

    # Duplicate deterministic item_id conflicts cleanly
    dup = client.post(
        f"/api/v1/restaurants/{rst_id}/menu",
        json={
            "item_id": "itm_deadbeef",
            "name": "Chicken Mandi",
            "category": "Mandi",
            "price": 650,
            "is_veg": False,
        },
        headers=headers,
    )
    assert dup.status_code == 409

    # PATCH updates tags cleanly
    patched = client.patch(
        f"/api/v1/restaurants/{rst_id}/menu/itm_deadbeef",
        json={"tags": ["Family"]},
        headers=headers,
    )
    assert patched.status_code == 200
    assert patched.get_json()["item"]["tags"] == ["Family"]


def test_menu_summary_and_dish_search(env) -> None:
    app, client, _, _ = env
    headers = _auth_header(app, "usr_o1", "RESTAURANT")

    veg_rst_id = client.post(
        "/api/v1/restaurants",
        json={
            "name": "Green Tiffin Express",
            "cuisine": "South Indian, Breakfast",
            "avg_prep_mins": 18,
            "location": {"address": "1 Main Rd", "lat": 13.63, "lng": 79.42},
        },
        headers=headers,
    ).get_json()["restaurant"]["restaurant_id"]

    # Add two veg dishes -> is_pure_veg=True, min_price=80, item_count=2
    client.post(
        f"/api/v1/restaurants/{veg_rst_id}/menu",
        json={
            "item_id": "itm_dosa1",
            "name": "Masala Dosa",
            "category": "Dosa",
            "price": 120,
            "is_veg": True,
            "tags": ["Bestseller"],
        },
        headers=headers,
    )
    client.post(
        f"/api/v1/restaurants/{veg_rst_id}/menu",
        json={
            "item_id": "itm_idly1",
            "name": "Idly (2 Pcs)",
            "category": "Tiffins",
            "price": 80,
            "is_veg": True,
        },
        headers=headers,
    )

    # GET /api/v1/restaurants surfaces derived summary fields
    listed = client.get("/api/v1/restaurants?limit=10").get_json()["items"]
    veg_rst = next(r for r in listed if r["restaurant_id"] == veg_rst_id)
    assert veg_rst["item_count"] == 2
    assert veg_rst["min_price"] == 80
    assert veg_rst["is_pure_veg"] is True
    assert veg_rst["featured_items"][0]["name"] == "Masala Dosa"

    # Adding a non-veg dish flips is_pure_veg to False and updates item_count
    client.post(
        f"/api/v1/restaurants/{veg_rst_id}/menu",
        json={
            "item_id": "itm_chk1",
            "name": "Chicken Biryani",
            "category": "Biryani",
            "price": 260,
            "is_veg": False,
        },
        headers=headers,
    )
    after_add = client.get(f"/api/v1/restaurants/{veg_rst_id}").get_json()["restaurant"]
    assert after_add["item_count"] == 3
    assert after_add["is_pure_veg"] is False
    assert after_add["min_price"] == 80

    # Zero-scan dish search returns matching kitchens AND dishes
    dosa_res = client.get("/api/v1/search?q=dosa")
    assert dosa_res.status_code == 200
    dosa_body = dosa_res.get_json()
    assert len(dosa_body["dishes"]) == 1
    assert dosa_body["dishes"][0]["name"] == "Masala Dosa"
    assert dosa_body["dishes"][0]["restaurant_id"] == veg_rst_id
    assert dosa_body["dishes"][0]["restaurant_name"] == "Green Tiffin Express"
    assert dosa_body["dishes"][0]["avg_prep_mins"] == 18

    biryani_res = client.get("/api/v1/search?q=biryani").get_json()
    assert any(d["item_id"] == "itm_chk1" for d in biryani_res["dishes"])

    # Empty query returns empty arrays cleanly; bad limit returns 400
    assert client.get("/api/v1/search?q=").get_json() == {
        "query": "",
        "restaurants": [],
        "dishes": [],
    }
    assert client.get("/api/v1/search?q=dosa&limit=0").status_code == 400

    # Deleting the non-veg item restores is_pure_veg=True
    assert (
        client.delete(
            f"/api/v1/restaurants/{veg_rst_id}/menu/itm_chk1",
            headers=headers,
        ).status_code
        == 200
    )
    after_del = client.get(f"/api/v1/restaurants/{veg_rst_id}").get_json()["restaurant"]
    assert after_del["item_count"] == 2
    assert after_del["is_pure_veg"] is True

    # Toggle one item unavailable and confirm GET /menu returns both available and sold-out dishes
    assert (
        client.patch(
            f"/api/v1/restaurants/{veg_rst_id}/menu/itm_dosa1",
            json={"is_available": False},
            headers=headers,
        ).status_code
        == 200
    )
    menu_res = client.get(f"/api/v1/restaurants/{veg_rst_id}/menu")
    assert menu_res.status_code == 200
    menu_body = menu_res.get_json()
    assert menu_body["restaurant_id"] == veg_rst_id
    assert menu_body["total"] == 2
    assert len(menu_body["items"]) == 2
    assert any(i["item_id"] == "itm_dosa1" and i["is_available"] is False for i in menu_body["items"])

    # Dev local upload route must stay disabled outside development
    dev_up = client.post(f"/api/v1/restaurants/{veg_rst_id}/dev-upload")
    assert dev_up.status_code == 403
