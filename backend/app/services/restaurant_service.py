"""Business logic and strict ownership enforcement for restaurants, menus, and media.

Zero Boto3 imports — all DynamoDB and S3 access is delegated to repositories.
"""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from typing import Any
from uuid import uuid4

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


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _assert_media_key_belongs_to_restaurant(media_key: str | None, restaurant_id: str) -> None:
    if not media_key:
        return
    expected_prefix = f"menu/{restaurant_id}/"
    if not media_key.startswith(expected_prefix):
        raise ValidationAppError(f"Media key must belong to '{expected_prefix}'.")


def _enrich_restaurant(meta: dict[str, Any]) -> dict[str, Any]:
    item = dict(meta)
    cover_key = item.get("cover_image_key")
    if isinstance(cover_key, str) and cover_key:
        item["cover_image_url"] = media_repository.create_presigned_get_url(cover_key)
    else:
        item["cover_image_url"] = None
    return item


def _enrich_menu_item(menu_item: dict[str, Any]) -> dict[str, Any]:
    item = dict(menu_item)
    image_key = item.get("image_key")
    if isinstance(image_key, str) and image_key:
        item["image_url"] = media_repository.create_presigned_get_url(image_key)
    else:
        item["image_url"] = None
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
        "avg_prep_mins": payload.avg_prep_mins,
        "location": payload.location.model_dump(),
        "created_at": _utc_now_iso(),
    }
    if payload.cover_image_key:
        record["cover_image_key"] = payload.cover_image_key

    created = restaurant_repository.create_restaurant(record)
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

    item_id = f"itm_{uuid4().hex[:12]}"
    record: dict[str, Any] = {
        "item_id": item_id,
        "name": payload.name,
        "description": payload.description,
        "price": payload.price,
        "category": payload.category,
        "is_veg": payload.is_veg,
        "is_available": payload.is_available,
    }
    if payload.image_key:
        record["image_key"] = payload.image_key

    created = restaurant_repository.create_menu_item(restaurant_id, record)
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
    return {"item": _enrich_menu_item(updated)}


def delete_menu_item(
    restaurant_id: str,
    item_id: str,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    _require_restaurant_owner(restaurant_id, actor_id, actor_role)
    restaurant_repository.delete_menu_item(restaurant_id, item_id)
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
