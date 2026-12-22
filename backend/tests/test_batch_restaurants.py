"""Validation tests for the 7 additional Renigunta & Tirupati dev-only restaurant menus."""

from __future__ import annotations

import hashlib
import importlib.util
import json
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = REPO_ROOT / "infra" / "data"
IMPORTER_PATH = REPO_ROOT / "infra" / "import_restaurant.py"

EXPECTED_SPECS = [
    ("royal-kings", 55, 6, 26, 29),
    ("annapurna-tiffins", 24, 4, 24, 0),
    ("ar-kitchen", 22, 3, 22, 0),
    ("springs-hotel", 36, 3, 36, 0),
    ("potlam-biryani", 15, 3, 2, 13),
    ("barkaas-indo-arabic", 25, 4, 10, 15),
    ("pizza-cafe", 24, 3, 18, 6),
    ("chillies-kt-road", 41, 4, 28, 13),
    ("cream-stone-tirupati", 20, 3, 20, 0),
    ("minerva-coffee-shop", 14, 3, 14, 0),
]


def _load_importer():
    spec = importlib.util.spec_from_file_location("import_restaurant_batch_mod", IMPORTER_PATH)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.mark.parametrize(
    "slug,exp_items,exp_cats,exp_veg,exp_non_veg",
    EXPECTED_SPECS,
)
def test_additional_restaurant_json_counts_ids_and_dry_run(
    slug: str,
    exp_items: int,
    exp_cats: int,
    exp_veg: int,
    exp_non_veg: int,
    monkeypatch,
) -> None:
    path = DATA_DIR / slug / f"{slug}.dev.json"
    assert path.is_file(), f"Missing {path}"

    raw = json.loads(path.read_text(encoding="utf-8"))
    assert raw["schema_version"] == 1
    assert raw["currency"] == "INR"
    assert raw["dev_only"] is True
    assert "_dev_placeholders" in raw
    assert raw["restaurant"]["payment_methods"] == ["COD"]

    categories = raw["categories"]
    menu = raw["menu"]
    assert len(categories) == exp_cats
    assert len(menu) == exp_items

    seen_ids: set[str] = set()
    seen_cats: list[str] = []
    veg = 0
    non_veg = 0

    for item in menu:
        expected_id = (
            "itm_" + hashlib.sha1(f"{slug}|{item['name']}".encode("utf-8")).hexdigest()[:8]
        )
        assert item["item_id"] == expected_id
        assert expected_id not in seen_ids
        seen_ids.add(expected_id)

        assert type(item["price"]) is int and item["price"] > 0
        assert isinstance(item["is_veg"], bool)
        assert item["is_available"] is True
        assert item["tags"] == []
        assert item["description"] == ""
        assert item["image_key"] is None

        if item["is_veg"]:
            veg += 1
        else:
            non_veg += 1
        if item["category"] not in seen_cats:
            seen_cats.append(item["category"])

    assert seen_cats == categories
    assert veg == exp_veg
    assert non_veg == exp_non_veg

    imp = _load_importer()
    with pytest.raises(ValueError, match="dev_only"):
        imp.check_dev_only_guard(raw, app_env="production")

    def _forbid_http(*args, **kwargs):
        raise AssertionError("HTTP call must never happen during --dry-run")

    monkeypatch.setattr(imp, "_http_json", _forbid_http)
    assert imp.main(["--dry-run", "--input", str(path)]) == 0


def test_all_twelve_dev_files_discovered_and_total_515_items() -> None:
    files = sorted(DATA_DIR.glob("*/*.dev.json"))
    assert len(files) == 12
    assert sum(spec[1] for spec in EXPECTED_SPECS) == 276
    grand_total = sum(len(json.loads(f.read_text(encoding="utf-8"))["menu"]) for f in files)
    assert grand_total == 515
