"""Business logic and strict ownership enforcement for restaurants, menus, and media.

Zero Boto3 imports — all DynamoDB and S3 access is delegated to repositories.
"""

from __future__ import annotations

import time
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any
from uuid import uuid4

from flask import current_app

from app.exceptions import AuthorizationError, NotFoundError, ValidationAppError
from app.repositories.media_repository import media_repository
from app.repositories.restaurant_repository import restaurant_repository
from app.schemas.restaurants import (
    CreateMenuItemRequest,
    CreateRestaurantRequest,
    UpdateMenuItemRequest,
    UpdateRestaurantRequest,
    UploadUrlRequest,
)

_FEATURED_TAG_PRIORITY = (
    "bestseller",
    "chef's special",
    "maa special",
    "andhra special",
    "coastal special",
)
_LOW_SIGNATURE_CATEGORIES = frozenset({"breads", "sides", "beverages", "soups", "egg specials"})
_SEARCH_CACHE_TTL_SECONDS = 30.0
_search_cache: dict[str, tuple[float, list[tuple[dict[str, Any], list[dict[str, Any]]]]]] = {}


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _is_dev_local_image(key: str | None) -> bool:
    return (
        bool(key)
        and (key.startswith("/images/") or key.startswith("/api/v1/restaurants/dev-media/"))
        and ".." not in key
        and "\\" not in key
    )


def _assert_media_key_belongs_to_restaurant(media_key: str | None, restaurant_id: str) -> None:
    if not media_key:
        return
    if _is_dev_local_image(media_key) and current_app.config.get("APP_ENV") == "development":
        return
    expected_prefix = f"menu/{restaurant_id}/"
    if not media_key.startswith(expected_prefix):
        raise ValidationAppError(f"Media key must belong to '{expected_prefix}'.")


def _resolve_image_url(key: Any) -> str | None:
    if not isinstance(key, str) or not key:
        return None
    if _is_dev_local_image(key) and current_app.config.get("APP_ENV") == "development":
        return key
    return media_repository.create_presigned_get_url(key)


def _tag_score(item: dict[str, Any]) -> int:
    tags = item.get("tags") or []
    if not isinstance(tags, list) or not tags:
        return 0
    lowered = {str(t).strip().lower() for t in tags}
    for idx, label in enumerate(_FEATURED_TAG_PRIORITY):
        if label in lowered:
            return len(_FEATURED_TAG_PRIORITY) - idx + 1
    return 1


def compute_menu_summary(menu_items: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute lightweight zero-scan storefront summary fields from a restaurant's menu."""
    available = [m for m in menu_items if m.get("is_available", True)]
    item_count = len(menu_items)
    min_price = min((int(Decimal(str(m["price"]))) for m in available), default=None)
    is_pure_veg = bool(available) and all(bool(m.get("is_veg", True)) for m in available)

    # Prioritize tagged signature dishes (Bestseller, Chef's Special, etc.), then images,
    # then main/signature categories ahead of breads/sides/beverages.
    ranked = sorted(
        available,
        key=lambda m: (
            _tag_score(m),
            1 if m.get("image_key") else 0,
            0 if str(m.get("category", "")).strip().lower() in _LOW_SIGNATURE_CATEGORIES else 1,
            int(Decimal(str(m.get("price", 0)))),
        ),
        reverse=True,
    )
    featured_items = [
        {
            "item_id": str(m.get("item_id", "")),
            "name": str(m.get("name", "")),
            "price": int(Decimal(str(m["price"]))),
            "is_veg": bool(m.get("is_veg", True)),
            "category": str(m.get("category", "")),
            "tags": list(m.get("tags") or []),
            "image_key": m.get("image_key") or None,
        }
        for m in ranked[:3]
    ]

    summary: dict[str, Any] = {
        "item_count": item_count,
        "is_pure_veg": is_pure_veg,
        "featured_items": featured_items,
    }
    if min_price is not None:
        summary["min_price"] = min_price
    return summary


def invalidate_search_cache() -> None:
    _search_cache.clear()


def _recompute_and_persist_summary(restaurant_id: str) -> dict[str, Any]:
    _, menu_items = restaurant_repository.get_restaurant_with_menu(restaurant_id)
    summary = compute_menu_summary(menu_items)
    restaurant_repository.update_restaurant(restaurant_id, summary)
    invalidate_search_cache()
    return summary


def _enrich_featured_items(raw_featured: Any) -> list[dict[str, Any]]:
    if not isinstance(raw_featured, list):
        return []
    enriched: list[dict[str, Any]] = []
    for entry in raw_featured:
        if not isinstance(entry, dict):
            continue
        item = dict(entry)
        item["image_url"] = _resolve_image_url(item.get("image_key"))
        enriched.append(item)
    return enriched


def _enrich_restaurant(meta: dict[str, Any]) -> dict[str, Any]:
    item = dict(meta)
    # Never leak internal accumulator field in API payloads.
    item.pop("rating_sum", None)
    item.setdefault("rating", 0)
    item.setdefault("rating_count", 0)
    item["cover_image_url"] = _resolve_image_url(item.get("cover_image_key"))
    if "featured_items" in item:
        item["featured_items"] = _enrich_featured_items(item.get("featured_items"))
    return item


def _enrich_menu_item(menu_item: dict[str, Any]) -> dict[str, Any]:
    item = dict(menu_item)
    item["image_url"] = _resolve_image_url(item.get("image_key"))
    return item


def _require_restaurant_owner(
    restaurant_id: str, actor_id: str, actor_role: str
) -> dict[str, Any]:
    meta = restaurant_repository.get_restaurant_meta(restaurant_id)
    if meta is None:
        raise NotFoundError("Restaurant not found.")

    role = actor_role.strip().upper()
    if role == "ADMIN":
        return meta
    if role == "RESTAURANT" and meta.get("owner_id") == actor_id:
        return meta
    raise AuthorizationError("You do not have permission to modify this restaurant.")


def list_public_restaurants(
    *, limit: int = 20, cursor: str | None = None, is_open: str = "OPEN"
) -> dict[str, Any]:
    normalized_open = is_open.strip().upper()
    if normalized_open not in {"OPEN", "CLOSED"}:
        raise ValidationAppError("is_open query parameter must be 'OPEN' or 'CLOSED'.")
    items, next_cursor = restaurant_repository.list_by_status(
        normalized_open, limit=limit, cursor=cursor
    )
    return {
        "items": [_enrich_restaurant(item) for item in items],
        "next_cursor": next_cursor,
    }


def list_owner_restaurants(
    owner_id: str, *, limit: int = 50, cursor: str | None = None
) -> dict[str, Any]:
    items, next_cursor = restaurant_repository.list_by_owner(
        owner_id, limit=limit, cursor=cursor
    )
    return {
        "items": [_enrich_restaurant(item) for item in items],
        "next_cursor": next_cursor,
    }


def get_restaurant_detail(restaurant_id: str) -> dict[str, Any]:
    meta, menu_items = restaurant_repository.get_restaurant_with_menu(restaurant_id)
    if meta is None:
        raise NotFoundError("Restaurant not found.")
    return {
        "restaurant": _enrich_restaurant(meta),
        "menu": [_enrich_menu_item(item) for item in menu_items],
    }


def list_menu_items(restaurant_id: str) -> dict[str, Any]:
    """Return every menu item (both available and unavailable) for a restaurant."""
    meta, menu_items = restaurant_repository.get_restaurant_with_menu(restaurant_id)
    if meta is None:
        raise NotFoundError("Restaurant not found.")
    enriched = [_enrich_menu_item(item) for item in menu_items]
    return {
        "restaurant_id": restaurant_id,
        "items": enriched,
        "total": len(enriched),
    }


def _load_open_catalog_cached() -> list[tuple[dict[str, Any], list[dict[str, Any]]]]:
    cache_key = "open_catalog"
    # Bypass cross-test cache pollution in testing mode.
    use_cache = not current_app.config.get("TESTING")
    now = time.monotonic()
    if use_cache:
        cached = _search_cache.get(cache_key)
        if cached and now < cached[0]:
            return cached[1]

    open_restaurants, _ = restaurant_repository.list_by_status("OPEN", limit=50)
    catalog: list[tuple[dict[str, Any], list[dict[str, Any]]]] = []
    for rst in open_restaurants:
        rid = rst.get("restaurant_id")
        if not isinstance(rid, str) or not rid:
            continue
        meta, menu_items = restaurant_repository.get_restaurant_with_menu(rid)
        catalog.append((meta or rst, menu_items))

    if use_cache:
        _search_cache[cache_key] = (now + _SEARCH_CACHE_TTL_SECONDS, catalog)
    return catalog


def search_catalog(query: str, *, limit: int = 20) -> dict[str, Any]:
    """Zero-scan search across active kitchens and their dishes."""
    cleaned = query.strip()
    if not cleaned:
        return {"query": "", "restaurants": [], "dishes": []}
    term = cleaned.lower()

    catalog = _load_open_catalog_cached()
    matched_restaurants: list[dict[str, Any]] = []
    matched_dishes: list[tuple[tuple[int, int, int], dict[str, Any]]] = []

    for meta, menu_items in catalog:
        rst_name = str(meta.get("name", ""))
        cuisine = str(meta.get("cuisine", ""))
        if term in rst_name.lower() or term in cuisine.lower():
            matched_restaurants.append(_enrich_restaurant(meta))

        rid = str(meta.get("restaurant_id", ""))
        prep = meta.get("avg_prep_mins")

        for item in menu_items:
            dish_name = str(item.get("name", ""))
            category = str(item.get("category", ""))
            tags = [str(t) for t in (item.get("tags") or [])]
            dish_lower = dish_name.lower()
            cat_lower = category.lower()
            tags_lower = " ".join(t.lower() for t in tags)

            if term in dish_lower or term in cat_lower or term in tags_lower:
                is_avail = bool(item.get("is_available", True))
                # Rank available, exact/prefix name matches, and tagged signature items first.
                rank = (
                    1 if is_avail else 0,
                    2 if dish_lower.startswith(term) else (1 if term in dish_lower else 0),
                    _tag_score(item),
                )
                matched_dishes.append(
                    (
                        rank,
                        {
                            "restaurant_id": rid,
                            "restaurant_name": rst_name,
                            "avg_prep_mins": prep,
                            "item_id": str(item.get("item_id", "")),
                            "name": dish_name,
                            "price": int(Decimal(str(item["price"]))),
                            "is_veg": bool(item.get("is_veg", True)),
                            "category": category,
                            "tags": tags,
                            "is_available": is_avail,
                            "image_key": item.get("image_key") or None,
                            "image_url": _resolve_image_url(item.get("image_key")),
                        },
                    )
                )

    matched_dishes.sort(key=lambda pair: pair[0], reverse=True)
    return {
        "query": cleaned,
        "restaurants": matched_restaurants[:limit],
        "dishes": [entry for _, entry in matched_dishes[: limit * 2]],
    }


def create_restaurant(owner_id: str, payload: CreateRestaurantRequest) -> dict[str, Any]:
    restaurant_id = f"rst_{uuid4().hex[:12]}"
    if payload.cover_image_key:
        _assert_media_key_belongs_to_restaurant(payload.cover_image_key, restaurant_id)

    record: dict[str, Any] = {
        "restaurant_id": restaurant_id,
        "owner_id": owner_id,
        "name": payload.name,
        "cuisine": payload.cuisine,
        "is_open": payload.is_open,
        "rating": Decimal("0"),
        "rating_count": Decimal("0"),
        "rating_sum": Decimal("0"),
        "item_count": 0,
        "is_pure_veg": False,
        "featured_items": [],
        "avg_prep_mins": payload.avg_prep_mins,
        "delivery_radius_km": payload.delivery_radius_km,
        "packing_fee": payload.packing_fee,
        "free_delivery_within_km": payload.free_delivery_within_km,
        "location": payload.location.model_dump(),
        "created_at": _utc_now_iso(),
    }
    if payload.free_item_threshold is not None:
        record["free_item_threshold"] = payload.free_item_threshold
    if payload.free_item_name:
        record["free_item_name"] = payload.free_item_name
    if payload.opens_at:
        record["opens_at"] = payload.opens_at
    if payload.closes_at:
        record["closes_at"] = payload.closes_at
    if payload.cover_image_key:
        record["cover_image_key"] = payload.cover_image_key

    created = restaurant_repository.create_restaurant(record)
    invalidate_search_cache()
    return {"restaurant": _enrich_restaurant(created)}


def update_restaurant(
    restaurant_id: str,
    actor_id: str,
    actor_role: str,
    payload: UpdateRestaurantRequest,
) -> dict[str, Any]:
    _require_restaurant_owner(restaurant_id, actor_id, actor_role)
    updates = payload.model_dump(exclude_unset=True)

    if "location" in updates and payload.location is not None:
        updates["location"] = payload.location.model_dump()
    if "cover_image_key" in updates:
        _assert_media_key_belongs_to_restaurant(payload.cover_image_key, restaurant_id)

    updated = restaurant_repository.update_restaurant(restaurant_id, updates)
    invalidate_search_cache()
    return {"restaurant": _enrich_restaurant(updated)}


def create_menu_item(
    restaurant_id: str,
    actor_id: str,
    actor_role: str,
    payload: CreateMenuItemRequest,
) -> dict[str, Any]:
    _require_restaurant_owner(restaurant_id, actor_id, actor_role)
    if payload.image_key:
        _assert_media_key_belongs_to_restaurant(payload.image_key, restaurant_id)

    item_id = payload.item_id or f"itm_{uuid4().hex[:12]}"
    record: dict[str, Any] = {
        "item_id": item_id,
        "name": payload.name,
        "description": payload.description,
        "price": payload.price,
        "category": payload.category,
        "is_veg": payload.is_veg,
        "is_available": payload.is_available,
        "tags": payload.tags,
    }
    if payload.image_key:
        record["image_key"] = payload.image_key

    created = restaurant_repository.create_menu_item(restaurant_id, record)
    _recompute_and_persist_summary(restaurant_id)
    return {"item": _enrich_menu_item(created)}


def update_menu_item(
    restaurant_id: str,
    item_id: str,
    actor_id: str,
    actor_role: str,
    payload: UpdateMenuItemRequest,
) -> dict[str, Any]:
    _require_restaurant_owner(restaurant_id, actor_id, actor_role)
    updates = payload.model_dump(exclude_unset=True)
    if "image_key" in updates:
        _assert_media_key_belongs_to_restaurant(payload.image_key, restaurant_id)

    updated = restaurant_repository.update_menu_item(restaurant_id, item_id, updates)
    _recompute_and_persist_summary(restaurant_id)
    return {"item": _enrich_menu_item(updated)}


def delete_menu_item(
    restaurant_id: str,
    item_id: str,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    _require_restaurant_owner(restaurant_id, actor_id, actor_role)
    restaurant_repository.delete_menu_item(restaurant_id, item_id)
    _recompute_and_persist_summary(restaurant_id)
    return {"deleted": True, "item_id": item_id}


def generate_upload_url(
    restaurant_id: str,
    actor_id: str,
    actor_role: str,
    payload: UploadUrlRequest,
) -> dict[str, Any]:
    _require_restaurant_owner(restaurant_id, actor_id, actor_role)
    return media_repository.create_presigned_post(
        restaurant_id=restaurant_id,
        content_type=payload.content_type,
        file_size=payload.file_size,
    )
