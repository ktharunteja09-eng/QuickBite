"""Tests for infra/import_restaurant.py and infra/data/vaibhav-grand/vaibhav-grand.dev.json."""

from __future__ import annotations

import hashlib
import importlib.util
import json
import re
from pathlib import Path
from typing import Any

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
IMPORTER_PATH = REPO_ROOT / "infra" / "import_restaurant.py"
VAIBHAV_JSON = REPO_ROOT / "infra" / "data" / "vaibhav-grand" / "vaibhav-grand.dev.json"
MAA_JSON = REPO_ROOT / "infra" / "data" / "maa-aathidyam" / "maa-aathidyam.dev.json"

_NON_VEG_RE = re.compile(
    r"chicken|mutton|fish|prawn|egg|omelet|mandi|alfham|tangdi|lollipop", re.IGNORECASE
)
_MAA_NON_VEG_RE = re.compile(
    r"chicken|mutton|fish|prawn|egg|omelet|mandi|alfham|tangdi|tangidi|lollipop|kabab|chepala|kodi|guddu|royyala",
    re.IGNORECASE,
)


def _load_importer():
    spec = importlib.util.spec_from_file_location("import_restaurant_mod", IMPORTER_PATH)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_vaibhav_grand_json_counts_ids_and_rules() -> None:
    raw = json.loads(VAIBHAV_JSON.read_text(encoding="utf-8"))
    assert raw["schema_version"] == 1
    assert raw["currency"] == "INR"
    assert raw["dev_only"] is True
    assert "_dev_placeholders" in raw

    categories = raw["categories"]
    menu = raw["menu"]
    assert len(categories) == 15
    assert len(menu) == 130

    seen_ids: set[str] = set()
    seen_cats: list[str] = []
    for item in menu:
        expected_id = "itm_" + hashlib.sha1(f"vaibhav|{item['name']}".encode("utf-8")).hexdigest()[:8]
        assert item["item_id"] == expected_id
        assert expected_id not in seen_ids
        seen_ids.add(expected_id)

        assert type(item["price"]) is int and item["price"] > 0
        expected_veg = _NON_VEG_RE.search(item["name"]) is None
        assert item["is_veg"] is expected_veg
        assert item["is_available"] is True
        assert item["tags"] == []
        assert item["description"] == ""
        assert item["image_key"] is None

        if item["category"] not in seen_cats:
            seen_cats.append(item["category"])

    assert seen_cats == categories

    imp = _load_importer()
    summary = imp.validate_import_data(raw)
    assert summary["item_count"] == 130
    assert summary["category_count"] == 15
    assert summary["images_matched"] == 0
    assert summary["images_unmatched"] == 130


def test_dry_run_validation_errors_and_zero_http_calls(tmp_path: Path, monkeypatch) -> None:
    imp = _load_importer()

    def _forbid_http(*args, **kwargs):
        raise AssertionError("HTTP call must never happen during --dry-run")

    monkeypatch.setattr(imp, "_http_json", _forbid_http)

    bad_cases = [
        # Missing restaurant name
        {
            "restaurant": {
                "cuisine": ["Indian"],
                "address": "1 Main St",
                "lat": 13.6,
                "lng": 79.5,
                "avg_prep_mins": 20,
            },
            "menu": [
                {"item_id": "itm_a1", "name": "Dal", "category": "Veg", "price": 120, "is_veg": True}
            ],
        },
        # Float price (must be int > 0)
        {
            "restaurant": {
                "name": "Test",
                "cuisine": ["Indian"],
                "address": "1 Main St",
                "lat": 13.6,
                "lng": 79.5,
                "avg_prep_mins": 20,
            },
            "menu": [
                {"item_id": "itm_a1", "name": "Dal", "category": "Veg", "price": 120.5, "is_veg": True}
            ],
        },
        # Non-positive price
        {
            "restaurant": {
                "name": "Test",
                "cuisine": ["Indian"],
                "address": "1 Main St",
                "lat": 13.6,
                "lng": 79.5,
                "avg_prep_mins": 20,
            },
            "menu": [
                {"item_id": "itm_a1", "name": "Dal", "category": "Veg", "price": 0, "is_veg": True}
            ],
        },
        # Duplicate item_id
        {
            "restaurant": {
                "name": "Test",
                "cuisine": ["Indian"],
                "address": "1 Main St",
                "lat": 13.6,
                "lng": 79.5,
                "avg_prep_mins": 20,
            },
            "menu": [
                {"item_id": "itm_dup", "name": "Dal", "category": "Veg", "price": 120, "is_veg": True},
                {"item_id": "itm_dup", "name": "Roti", "category": "Veg", "price": 40, "is_veg": True},
            ],
        },
        # Null lat/lng/avg_prep_mins
        {
            "restaurant": {
                "name": "Test",
                "cuisine": ["Indian"],
                "address": "1 Main St",
                "lat": None,
                "lng": None,
                "avg_prep_mins": None,
            },
            "menu": [
                {"item_id": "itm_a1", "name": "Dal", "category": "Veg", "price": 120, "is_veg": True}
            ],
        },
    ]

    for idx, payload in enumerate(bad_cases):
        bad_file = tmp_path / f"bad_{idx}.json"
        bad_file.write_text(json.dumps(payload), encoding="utf-8")
        exit_code = imp.main(["--dry-run", "--input", str(bad_file)])
        assert exit_code == 1, f"case {idx} should fail dry-run validation"

    # Real Vaibhav Grand JSON passes dry-run with zero HTTP calls.
    assert imp.main(["--dry-run", "--input", str(VAIBHAV_JSON)]) == 0


def test_dev_only_guard() -> None:
    imp = _load_importer()
    dev_raw = {"dev_only": True, "restaurant": {}, "menu": []}

    for blocked in ("", "production", "staging"):
        with pytest.raises(ValueError, match="dev_only"):
            imp.check_dev_only_guard(dev_raw, app_env=blocked)

    imp.check_dev_only_guard(dev_raw, app_env="development")
    imp.check_dev_only_guard(dev_raw, app_env="testing")
    # Non-dev_only files always pass
    imp.check_dev_only_guard({"dev_only": False}, app_env="production")


def test_slugify_and_image_matching(tmp_path: Path) -> None:
    imp = _load_importer()
    assert imp.slugify("Chicken Mandi") == "chicken-mandi"
    assert imp.slugify("Boiled Egg (1 egg)") == "boiled-egg-1-egg"
    assert imp.slugify("Andhra Chicken Curry (spicy)") == "andhra-chicken-curry-spicy"

    img_dir = tmp_path / "images"
    img_dir.mkdir()
    (img_dir / "cover.webp").write_bytes(b"cover")
    (img_dir / "chicken-mandi.webp").write_bytes(b"mandi")
    (img_dir / "chicken-mandi.png").write_bytes(b"mandi-png")

    menu = [
        {"item_id": "itm_1", "name": "Chicken Mandi"},
        {"item_id": "itm_2", "name": "Paneer Biryani"},
    ]
    cover, matched, unmatched = imp.match_images(menu, img_dir)
    assert cover is not None and cover.name == "cover.webp"
    # Prefers .webp over .png
    assert matched["itm_1"] is not None and matched["itm_1"].name == "chicken-mandi.webp"
    assert matched["itm_2"] is None
    assert unmatched == ["Paneer Biryani"]


def test_idempotent_http_import_with_mocked_layer(tmp_path: Path) -> None:
    imp = _load_importer()

    img_dir = tmp_path / "src_images"
    img_dir.mkdir()
    (img_dir / "cover.webp").write_bytes(b"cover-bytes")
    (img_dir / "chicken-mandi.webp").write_bytes(b"dish-bytes")
    local_dest = tmp_path / "public_images"

    raw = {
        "schema_version": 1,
        "currency": "INR",
        "dev_only": True,
        "_note": "ignored",
        "restaurant": {
            "name": "Vaibhav Grand Family Restaurant",
            "cuisine": ["Biryani", "Mandi"],
            "address": "Plot 157, Renigunta",
            "lat": 13.6333,
            "lng": 79.5167,
            "avg_prep_mins": 20,
            "opens_at": "12:00",
            "closes_at": "23:00",
            "delivery_radius_km": 5,
            "packing_fee": 5,
            "free_delivery_within_km": 5,
            "free_item_threshold": 499,
            "free_item_name": "Cool drink",
            "payment_methods": ["COD"],
        },
        "menu": [
            {
                "item_id": "itm_mandi01",
                "name": "Chicken Mandi",
                "category": "Mandi",
                "price": 650,
                "is_veg": False,
                "is_available": True,
                "tags": ["spicy"],
                "description": "",
                "image_key": None,
            },
            {
                "item_id": "itm_paneer01",
                "name": "Paneer Biryani",
                "category": "Veg Biryani",
                "price": 300,
                "is_veg": True,
                "is_available": True,
                "tags": [],
                "description": "",
                "image_key": None,
            },
        ],
    }

    state: dict[str, Any] = {"restaurants": [], "menus": {}, "calls": []}

    def fake_http(method: str, url: str, *, payload=None, token=None, timeout=30):
        state["calls"].append((method, url))
        if method == "POST" and url.endswith("/auth/login"):
            return {"access_token": "tok_dev", "user": {"role": "RESTAURANT"}}
        if method == "GET" and "/restaurants/mine" in url:
            return {"items": list(state["restaurants"])}
        if method == "POST" and url.endswith("/restaurants"):
            rst = {"restaurant_id": "rst_mock1", **payload}
            state["restaurants"].append(rst)
            state["menus"]["rst_mock1"] = {}
            return {"restaurant": rst}
        if method == "PATCH" and url.endswith("/restaurants/rst_mock1"):
            state["restaurants"][0].update(payload)
            return {"restaurant": state["restaurants"][0]}
        if method == "GET" and url.endswith("/restaurants/rst_mock1"):
            return {
                "restaurant": state["restaurants"][0],
                "menu": list(state["menus"]["rst_mock1"].values()),
            }
        if method == "POST" and url.endswith("/restaurants/rst_mock1/menu"):
            item_id = payload["item_id"]
            assert item_id not in state["menus"]["rst_mock1"], "Duplicate menu POST!"
            state["menus"]["rst_mock1"][item_id] = dict(payload)
            return {"item": payload}
        if method == "PATCH" and "/restaurants/rst_mock1/menu/" in url:
            item_id = url.rsplit("/", 1)[-1]
            assert "item_id" not in payload
            state["menus"]["rst_mock1"][item_id].update(payload)
            return {"item": state["menus"]["rst_mock1"][item_id]}
        raise AssertionError(f"Unexpected HTTP call: {method} {url}")

    # First run: creates 1 restaurant and 2 items
    r1 = imp.run_import(
        raw=raw,
        base_url="http://localhost/api/v1",
        email="owner@example.com",
        password="secret",
        images_dir=img_dir,
        local_images=True,
        local_target_dir=local_dest,
        http_fn=fake_http,
        app_env="development",
    )
    assert r1["restaurant_action"] == "created"
    assert r1["items_created"] == 2
    assert r1["items_updated"] == 0
    assert (local_dest / "rst_mock1" / "cover.webp").is_file()
    assert (local_dest / "rst_mock1" / "chicken-mandi.webp").is_file()
    assert state["menus"]["rst_mock1"]["itm_mandi01"]["image_key"] == "/images/rst_mock1/chicken-mandi.webp"
    assert state["menus"]["rst_mock1"]["itm_paneer01"]["image_key"] is None

    # Second run: updates existing restaurant and patches existing items (ZERO duplicate POSTs)
    r2 = imp.run_import(
        raw=raw,
        base_url="http://localhost/api/v1",
        email="owner@example.com",
        password="secret",
        images_dir=img_dir,
        local_images=True,
        local_target_dir=local_dest,
        http_fn=fake_http,
        app_env="development",
    )
    assert r2["restaurant_action"] == "updated"
    assert r2["items_created"] == 0
    assert r2["items_updated"] == 2
    assert len(state["restaurants"]) == 1
    assert len(state["menus"]["rst_mock1"]) == 2
    assert state["restaurants"][0]["cuisine"] == "Biryani, Mandi"
    assert state["restaurants"][0]["cover_image_key"] == "/images/rst_mock1/cover.webp"
    assert state["menus"]["rst_mock1"]["itm_mandi01"]["tags"] == ["spicy"]


def test_maa_aathidyam_json_counts_ids_telugu_veg_and_dry_run(monkeypatch) -> None:
    raw = json.loads(MAA_JSON.read_text(encoding="utf-8"))
    assert raw["schema_version"] == 1
    assert raw["currency"] == "INR"
    assert raw["dev_only"] is True
    assert "_dev_placeholders" in raw

    categories = raw["categories"]
    menu = raw["menu"]
    assert len(categories) == 12
    assert len(menu) == 109

    seen_ids: set[str] = set()
    seen_cats: list[str] = []
    by_name: dict[str, dict[str, Any]] = {}
    avail = 0
    veg = 0

    for item in menu:
        expected_id = (
            "itm_"
            + hashlib.sha1(f"maa-aathidyam|{item['name']}".encode("utf-8")).hexdigest()[:8]
        )
        assert item["item_id"] == expected_id
        assert expected_id not in seen_ids
        seen_ids.add(expected_id)

        assert type(item["price"]) is int and item["price"] > 0
        expected_veg = _MAA_NON_VEG_RE.search(item["name"]) is None
        assert item["is_veg"] is expected_veg
        assert isinstance(item["is_available"], bool)
        assert isinstance(item["tags"], list)
        assert item["description"] == ""
        assert item["image_key"] is None

        if item["is_available"]:
            avail += 1
        if item["is_veg"]:
            veg += 1
        if item["category"] not in seen_cats:
            seen_cats.append(item["category"])
        by_name[item["name"]] = item

    assert seen_cats == categories
    assert avail == 102
    assert len(menu) - avail == 7
    assert veg == 12
    assert len(menu) - veg == 97

    # All 8 Telugu / kabab dishes must be marked non-veg (is_veg: False)
    telugu_and_kabab = (
        "Kali Mirchi Kabab",
        "Nellore Chepala Pulusu",
        "Natu Kodi Pulusu",
        "Kodi Guddu Pulusu",
        "Pachi Mirchi Kodi Vepudu",
        "Royyala Vepudu",
        "Kalmi Kabab",
        "Tangidi Kabab",
    )
    for dish_name in telugu_and_kabab:
        assert dish_name in by_name
        assert by_name[dish_name]["is_veg"] is False, f"{dish_name} must be non-veg"

    imp = _load_importer()
    with pytest.raises(ValueError, match="dev_only"):
        imp.check_dev_only_guard(raw, app_env="production")
    with pytest.raises(ValueError, match="dev_only"):
        imp.check_dev_only_guard(raw, app_env="")
    imp.check_dev_only_guard(raw, app_env="development")

    def _forbid_http(*args, **kwargs):
        raise AssertionError("HTTP call must never happen during --dry-run")

    monkeypatch.setattr(imp, "_http_json", _forbid_http)
    assert imp.main(["--dry-run", "--input", str(MAA_JSON)]) == 0


def test_second_owner_import_does_not_disturb_first_restaurant() -> None:
    imp = _load_importer()
    vaibhav_raw = json.loads(VAIBHAV_JSON.read_text(encoding="utf-8"))
    maa_raw = json.loads(MAA_JSON.read_text(encoding="utf-8"))

    # Owner-scoped in-memory mock matching GET /restaurants/mine owner-index behavior
    state: dict[str, Any] = {
        "restaurants": {},
        "menus": {},
        "next_id": 1,
    }

    def fake_http(method: str, url: str, *, payload=None, token=None, timeout=30):
        if method == "POST" and url.endswith("/auth/login"):
            return {"access_token": f"tok:{payload['email']}", "user": {"role": "RESTAURANT"}}
        owner = str(token or "").removeprefix("tok:")
        if method == "GET" and "/restaurants/mine" in url:
            mine = [r for r in state["restaurants"].values() if r["owner_id"] == owner]
            return {"items": mine}
        if method == "POST" and url.endswith("/restaurants"):
            rid = f"rst_{state['next_id']}"
            state["next_id"] += 1
            rst = {"restaurant_id": rid, "owner_id": owner, **payload}
            state["restaurants"][rid] = rst
            state["menus"][rid] = {}
            return {"restaurant": rst}
        if method == "PATCH" and "/restaurants/" in url and "/menu/" not in url:
            rid = url.rsplit("/", 1)[-1]
            assert state["restaurants"][rid]["owner_id"] == owner
            state["restaurants"][rid].update(payload)
            return {"restaurant": state["restaurants"][rid]}
        if method == "GET" and "/restaurants/" in url:
            rid = url.rsplit("/", 1)[-1]
            return {
                "restaurant": state["restaurants"][rid],
                "menu": list(state["menus"][rid].values()),
            }
        if method == "POST" and url.endswith("/menu"):
            rid = url.split("/restaurants/")[1].split("/menu")[0]
            assert state["restaurants"][rid]["owner_id"] == owner
            item_id = payload["item_id"]
            assert item_id not in state["menus"][rid], "Duplicate menu POST!"
            state["menus"][rid][item_id] = dict(payload)
            return {"item": payload}
        if method == "PATCH" and "/menu/" in url:
            rid = url.split("/restaurants/")[1].split("/menu/")[0]
            item_id = url.rsplit("/", 1)[-1]
            assert state["restaurants"][rid]["owner_id"] == owner
            assert "item_id" not in payload
            state["menus"][rid][item_id].update(payload)
            return {"item": state["menus"][rid][item_id]}
        raise AssertionError(f"Unexpected HTTP call: {method} {url}")

    v1 = imp.run_import(
        raw=vaibhav_raw,
        base_url="http://localhost/api/v1",
        email="vaibhav.owner@example.com",
        password="secret",
        http_fn=fake_http,
        app_env="development",
    )
    assert v1["restaurant_action"] == "created"
    assert v1["items_created"] == 130

    vaibhav_snapshot = json.dumps(state["restaurants"][v1["restaurant_id"]], sort_keys=True)
    vaibhav_menu_len = len(state["menus"][v1["restaurant_id"]])

    # Import Maa Aathidyam under a separate owner
    m1 = imp.run_import(
        raw=maa_raw,
        base_url="http://localhost/api/v1",
        email="maa.owner@example.com",
        password="secret",
        http_fn=fake_http,
        app_env="development",
    )
    assert m1["restaurant_action"] == "created"
    assert m1["restaurant_id"] != v1["restaurant_id"]
    assert m1["items_created"] == 109

    # Null free_item fields omitted cleanly from HTTP payload
    maa_rst = state["restaurants"][m1["restaurant_id"]]
    assert "free_item_threshold" not in maa_rst
    assert "free_item_name" not in maa_rst
    assert maa_rst["packing_fee"] == 10
    assert maa_rst["free_delivery_within_km"] == 0

    # 7 unavailable items and tags preserved faithfully
    maa_menu = state["menus"][m1["restaurant_id"]]
    assert sum(1 for item in maa_menu.values() if not item["is_available"]) == 7
    bestsellers = [item["name"] for item in maa_menu.values() if "Bestseller" in item["tags"]]
    assert "Chicken Dum Biryani" in bestsellers

    # Second run for Maa Aathidyam is strictly idempotent
    m2 = imp.run_import(
        raw=maa_raw,
        base_url="http://localhost/api/v1",
        email="maa.owner@example.com",
        password="secret",
        http_fn=fake_http,
        app_env="development",
    )
    assert m2["restaurant_action"] == "updated"
    assert m2["items_created"] == 0
    assert m2["items_updated"] == 109
    assert len(state["restaurants"]) == 2
    assert json.dumps(state["restaurants"][v1["restaurant_id"]], sort_keys=True) == vaibhav_snapshot
    assert len(state["menus"][v1["restaurant_id"]]) == vaibhav_menu_len


def test_local_images_namespaced_per_restaurant_no_collision(tmp_path: Path) -> None:
    imp = _load_importer()
    local_dest = tmp_path / "public_images"

    img_dir_a = tmp_path / "img_a"
    img_dir_a.mkdir()
    (img_dir_a / "cover.webp").write_bytes(b"cover-kitchen-A")
    (img_dir_a / "butter-chicken.webp").write_bytes(b"butter-chicken-A")

    img_dir_b = tmp_path / "img_b"
    img_dir_b.mkdir()
    (img_dir_b / "cover.webp").write_bytes(b"cover-kitchen-B")
    (img_dir_b / "butter-chicken.webp").write_bytes(b"butter-chicken-B")

    def make_raw(name: str, item_id: str) -> dict[str, Any]:
        return {
            "schema_version": 1,
            "currency": "INR",
            "dev_only": True,
            "restaurant": {
                "name": name,
                "cuisine": ["Indian"],
                "address": "1 Main St",
                "lat": 13.63,
                "lng": 79.42,
                "avg_prep_mins": 20,
            },
            "menu": [
                {
                    "item_id": item_id,
                    "name": "Butter Chicken",
                    "category": "Curries",
                    "price": 280,
                    "is_veg": False,
                    "is_available": True,
                    "tags": [],
                    "description": "",
                    "image_key": None,
                }
            ],
        }

    state: dict[str, Any] = {"restaurants": {}, "menus": {}, "next_id": 1}

    def fake_http(method: str, url: str, *, payload=None, token=None, timeout=30):
        if method == "POST" and url.endswith("/auth/login"):
            return {"access_token": f"tok:{payload['email']}", "user": {"role": "RESTAURANT"}}
        owner = str(token or "").removeprefix("tok:")
        if method == "GET" and "/restaurants/mine" in url:
            return {"items": [r for r in state["restaurants"].values() if r["owner_id"] == owner]}
        if method == "POST" and url.endswith("/restaurants"):
            rid = f"rst_{state['next_id']}"
            state["next_id"] += 1
            rst = {"restaurant_id": rid, "owner_id": owner, **payload}
            state["restaurants"][rid] = rst
            state["menus"][rid] = {}
            return {"restaurant": rst}
        if method == "PATCH" and "/restaurants/" in url and "/menu/" not in url:
            rid = url.rsplit("/", 1)[-1]
            state["restaurants"][rid].update(payload)
            return {"restaurant": state["restaurants"][rid]}
        if method == "GET" and "/restaurants/" in url:
            rid = url.rsplit("/", 1)[-1]
            return {
                "restaurant": state["restaurants"][rid],
                "menu": list(state["menus"][rid].values()),
            }
        if method == "POST" and url.endswith("/menu"):
            rid = url.split("/restaurants/")[1].split("/menu")[0]
            state["menus"][rid][payload["item_id"]] = dict(payload)
            return {"item": payload}
        raise AssertionError(f"Unexpected HTTP call: {method} {url}")

    ra = imp.run_import(
        raw=make_raw("Kitchen A", "itm_a1"),
        base_url="http://localhost/api/v1",
        email="a@example.com",
        password="secret",
        images_dir=img_dir_a,
        local_images=True,
        local_target_dir=local_dest,
        http_fn=fake_http,
        app_env="development",
    )
    rb = imp.run_import(
        raw=make_raw("Kitchen B", "itm_b1"),
        base_url="http://localhost/api/v1",
        email="b@example.com",
        password="secret",
        images_dir=img_dir_b,
        local_images=True,
        local_target_dir=local_dest,
        http_fn=fake_http,
        app_env="development",
    )

    rid_a, rid_b = ra["restaurant_id"], rb["restaurant_id"]
    assert rid_a != rid_b
    assert state["restaurants"][rid_a]["cover_image_key"] == f"/images/{rid_a}/cover.webp"
    assert state["restaurants"][rid_b]["cover_image_key"] == f"/images/{rid_b}/cover.webp"
    assert state["menus"][rid_a]["itm_a1"]["image_key"] == f"/images/{rid_a}/butter-chicken.webp"
    assert state["menus"][rid_b]["itm_b1"]["image_key"] == f"/images/{rid_b}/butter-chicken.webp"

    assert (local_dest / rid_a / "cover.webp").read_bytes() == b"cover-kitchen-A"
    assert (local_dest / rid_b / "cover.webp").read_bytes() == b"cover-kitchen-B"
    assert (local_dest / rid_a / "butter-chicken.webp").read_bytes() == b"butter-chicken-A"
    assert (local_dest / rid_b / "butter-chicken.webp").read_bytes() == b"butter-chicken-B"
    assert not (local_dest / "cover.webp").exists()
