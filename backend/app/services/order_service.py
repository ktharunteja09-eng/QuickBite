"""Order domain logic, server-side Decimal pricing, strict FSM, and SNS lifecycle events.

Zero Boto3 imports — all AWS access is delegated to repositories.
"""

from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any
from uuid import uuid4

from flask import current_app
from redis.exceptions import RedisError

from app.exceptions import (
    AuthorizationError,
    ConflictError,
    NotFoundError,
    UnprocessableEntityError,
    ValidationAppError,
)
from app.extensions import get_redis
from app.repositories.base import from_decimal
from app.repositories.location_repository import location_repository
from app.repositories.notification_repository import notification_repository
from app.repositories.order_repository import order_repository
from app.repositories.restaurant_repository import restaurant_repository
from app.repositories.user_repository import user_repository
from app.schemas.orders import ORDER_STATUSES, CreateOrderRequest, ReviewOrderRequest
from app.sockets.emitter import emit_order_created, emit_order_transition

_IDEMPOTENCY_PREFIX = "idem:order:"

# Strict Order FSM matching docs/ARCHITECTURE.md
_ALLOWED_TRANSITIONS: dict[tuple[str, str], frozenset[str]] = {
    ("PLACED", "CONFIRMED"): frozenset({"RESTAURANT", "ADMIN"}),
    ("PLACED", "REJECTED"): frozenset({"RESTAURANT", "ADMIN"}),
    ("PLACED", "CANCELLED"): frozenset({"CUSTOMER", "ADMIN"}),
    ("CONFIRMED", "PREPARING"): frozenset({"RESTAURANT", "ADMIN"}),
    ("PREPARING", "READY_FOR_PICKUP"): frozenset({"RESTAURANT", "ADMIN"}),
    ("READY_FOR_PICKUP", "RIDER_ASSIGNED"): frozenset({"RIDER", "ADMIN"}),
    ("RIDER_ASSIGNED", "PICKED_UP"): frozenset({"RIDER", "ADMIN"}),
    ("PICKED_UP", "DELIVERED"): frozenset({"RIDER", "ADMIN"}),
}

_AVAILABLE_ORDER_FIELDS = (
    "order_id",
    "restaurant_id",
    "restaurant_name",
    "restaurant_location",
    "status",
    "delivery_fee",
    "eta_minutes",
    "created_at",
)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    radius_km = 6371.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return radius_km * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _strip_customer_pii(order: dict[str, Any]) -> dict[str, Any]:
    return {field: order[field] for field in _AVAILABLE_ORDER_FIELDS if field in order}


def _assert_can_view_order(order: dict[str, Any], actor_id: str, actor_role: str) -> None:
    role = actor_role.strip().upper()
    if role == "ADMIN":
        return
    if role == "CUSTOMER" and order.get("customer_id") == actor_id:
        return
    if role == "RESTAURANT" and order.get("owner_id") == actor_id:
        return
    if role == "RIDER" and order.get("rider_id") == actor_id:
        return
    raise AuthorizationError("You do not have permission to view this order.")


def _assert_can_mutate_order(
    order: dict[str, Any], actor_id: str, actor_role: str, next_status: str
) -> None:
    role = actor_role.strip().upper()
    if role == "ADMIN":
        return

    # Claiming an unassigned ready order is open to any RIDER.
    if next_status == "RIDER_ASSIGNED" and role == "RIDER":
        existing_rider = order.get("rider_id")
        if existing_rider is not None and existing_rider != actor_id:
            raise ConflictError("Order has already been claimed by another rider.")
        return

    if role == "CUSTOMER" and order.get("customer_id") != actor_id:
        raise AuthorizationError("You do not have permission to modify this order.")
    if role == "RESTAURANT" and order.get("owner_id") != actor_id:
        raise AuthorizationError("You do not have permission to modify this order.")
    if role == "RIDER" and order.get("rider_id") != actor_id:
        raise AuthorizationError("You do not have permission to modify this order.")


def _publish_lifecycle_event(
    *,
    order: dict[str, Any],
    previous_status: str | None,
    timestamp: str,
) -> None:
    status = str(order["status"])
    notification_repository.publish_order_event(
        event_type=f"ORDER_{status}",
        order_id=str(order["order_id"]),
        restaurant_id=str(order["restaurant_id"]),
        customer_id=str(order["customer_id"]),
        rider_id=order.get("rider_id"),
        previous_status=previous_status,
        status=status,
        timestamp=timestamp,
    )


def create_order(
    *,
    customer_id: str,
    payload: CreateOrderRequest,
    idempotency_key: str | None = None,
) -> dict[str, Any]:
    idem_cache_key: str | None = None
    if idempotency_key:
        idem_cache_key = f"{_IDEMPOTENCY_PREFIX}{customer_id}:{idempotency_key}"
        try:
            cached = get_redis().get(idem_cache_key)
            if cached:
                return {"order": json.loads(cached)}
        except RedisError as exc:
            current_app.logger.warning("Redis idempotency get failed: %s", type(exc).__name__)

    meta, menu_items = restaurant_repository.get_restaurant_with_menu(payload.restaurant_id)
    if meta is None:
        raise NotFoundError("Restaurant not found.")
    if meta.get("is_open") != "OPEN":
        raise ConflictError("Restaurant is currently closed.")

    menu_map = {str(item["item_id"]): item for item in menu_items if "item_id" in item}

    # Aggregate quantities per item_id so duplicate lines are summed cleanly.
    requested_quantities: dict[str, int] = {}
    for entry in payload.items:
        requested_quantities[entry.item_id] = (
            requested_quantities.get(entry.item_id, 0) + entry.quantity
        )

    order_items: list[dict[str, Any]] = []
    subtotal = Decimal("0")
    for item_id, qty in requested_quantities.items():
        menu_item = menu_map.get(item_id)
        if menu_item is None:
            raise NotFoundError(f"Menu item '{item_id}' not found.")
        if not menu_item.get("is_available", False):
            raise ConflictError(f"Menu item '{menu_item.get('name', item_id)}' is unavailable.")

        unit_price = Decimal(str(menu_item["price"]))
        subtotal += unit_price * qty
        order_items.append(
            {
                "item_id": item_id,
                "name": str(menu_item["name"]),
                "quantity": qty,
                "unit_price": unit_price,
            }
        )

    rest_loc = meta.get("location") or {}
    try:
        rest_lat = float(rest_loc["lat"])
        rest_lng = float(rest_loc["lng"])
        cust_lat = float(payload.delivery_address.lat)
        cust_lng = float(payload.delivery_address.lng)
    except (KeyError, TypeError, ValueError) as exc:
        raise UnprocessableEntityError("Valid restaurant and delivery coordinates are required.") from exc

    if not all(math.isfinite(v) for v in (rest_lat, rest_lng, cust_lat, cust_lng)):
        raise UnprocessableEntityError("Valid finite delivery coordinates are required.")

    dist_km = _haversine_km(rest_lat, rest_lng, cust_lat, cust_lng)
    radius_km = Decimal(str(meta.get("delivery_radius_km", 10)))
    if radius_km > 0 and Decimal(str(round(dist_km, 3))) > radius_km:
        raise UnprocessableEntityError(
            f"Delivery address is {dist_km:.1f} km away, outside the {radius_km:g} km delivery radius."
        )

    packing_fee = Decimal(str(meta.get("packing_fee", 0)))
    free_within_km = Decimal(str(meta.get("free_delivery_within_km", 0)))
    if free_within_km > 0 and Decimal(str(round(dist_km, 3))) <= free_within_km:
        delivery_fee = Decimal("0")
    else:
        delivery_fee = Decimal(str(current_app.config.get("DEFAULT_DELIVERY_FEE", "40")))

    total_amount = subtotal + packing_fee + delivery_fee

    free_item_threshold_raw = meta.get("free_item_threshold")
    free_item_name = str(meta.get("free_item_name") or "").strip()
    free_item: str | None = None
    if free_item_threshold_raw is not None and free_item_name:
        free_threshold = Decimal(str(free_item_threshold_raw))
        if free_threshold > 0 and subtotal >= free_threshold:
            free_item = free_item_name

    avg_prep = int(meta.get("avg_prep_mins", 20))
    eta_minutes = avg_prep + math.ceil(dist_km / 20.0 * 60.0) + 5

    customer = user_repository.get_by_id(customer_id) or {}
    now_iso = _utc_now_iso()
    order_id = f"ord_{uuid4().hex[:12]}"

    # Notice: `rider_id`, `rider_name`, `free_item`, and review fields are omitted until applicable.
    order_record: dict[str, Any] = {
        "order_id": order_id,
        "customer_id": customer_id,
        "customer_name": str(customer.get("full_name", "")),
        "customer_phone": str(customer.get("phone", "")),
        "restaurant_id": payload.restaurant_id,
        "owner_id": str(meta.get("owner_id", "")),
        "restaurant_name": str(meta.get("name", "")),
        "restaurant_location": rest_loc,
        "status": "PLACED",
        "status_created_at": f"PLACED#{now_iso}",
        "payment_method": payload.payment_method,
        "items": order_items,
        "subtotal": subtotal,
        "packing_fee": packing_fee,
        "delivery_fee": delivery_fee,
        "total_amount": total_amount,
        "delivery_address": payload.delivery_address.model_dump(),
        "eta_minutes": eta_minutes,
        "created_at": now_iso,
        "updated_at": now_iso,
    }
    if free_item:
        order_record["free_item"] = free_item
    if idempotency_key:
        order_record["idempotency_key"] = idempotency_key

    created = order_repository.create_order(order_record)

    if idem_cache_key:
        try:
            ttl = int(current_app.config.get("ORDER_IDEMPOTENCY_TTL_SECONDS", 600))
            get_redis().set(idem_cache_key, json.dumps(from_decimal(created)), ex=ttl)
        except RedisError as exc:
            current_app.logger.warning("Redis idempotency set failed: %s", type(exc).__name__)

    _publish_lifecycle_event(order=created, previous_status=None, timestamp=now_iso)
    emit_order_created(created)
    return {"order": created}


def get_order_detail(order_id: str, actor_id: str, actor_role: str) -> dict[str, Any]:
    order = order_repository.get_by_id(order_id)
    if order is None:
        raise NotFoundError("Order not found.")
    _assert_can_view_order(order, actor_id, actor_role)
    live_location = location_repository.get_location(order_id)
    if live_location is not None:
        order = {**order, "rider_location": live_location}
    return {"order": order}


def list_customer_orders(
    customer_id: str, *, limit: int = 20, cursor: str | None = None
) -> dict[str, Any]:
    items, next_cursor = order_repository.list_by_customer(
        customer_id, limit=limit, cursor=cursor
    )
    return {"items": items, "next_cursor": next_cursor}


def list_restaurant_orders(
    restaurant_id: str,
    actor_id: str,
    actor_role: str,
    *,
    status: str | None = None,
    limit: int = 20,
    cursor: str | None = None,
) -> dict[str, Any]:
    meta = restaurant_repository.get_restaurant_meta(restaurant_id)
    if meta is None:
        raise NotFoundError("Restaurant not found.")

    role = actor_role.strip().upper()
    if role != "ADMIN" and not (role == "RESTAURANT" and meta.get("owner_id") == actor_id):
        raise AuthorizationError("You do not have permission to view this restaurant's orders.")

    normalized_status: str | None = None
    if status:
        normalized_status = status.strip().upper()
        if normalized_status not in ORDER_STATUSES:
            raise ValidationAppError("Unsupported order status filter.")

    items, next_cursor = order_repository.list_by_restaurant(
        restaurant_id, status=normalized_status, limit=limit, cursor=cursor
    )
    return {"items": items, "next_cursor": next_cursor}


def list_available_orders(*, limit: int = 20, cursor: str | None = None) -> dict[str, Any]:
    items, next_cursor = order_repository.list_by_status(
        "READY_FOR_PICKUP", limit=limit, cursor=cursor
    )
    # Defense-in-depth PII stripping for unclaimed rider pool.
    return {
        "items": [_strip_customer_pii(item) for item in items],
        "next_cursor": next_cursor,
    }


def list_rider_orders(
    rider_id: str, *, limit: int = 20, cursor: str | None = None
) -> dict[str, Any]:
    items, next_cursor = order_repository.list_by_rider(rider_id, limit=limit, cursor=cursor)
    return {"items": items, "next_cursor": next_cursor}


def transition_order_status(
    *,
    order_id: str,
    next_status: str,
    actor_id: str,
    actor_role: str,
) -> dict[str, Any]:
    order = order_repository.get_by_id(order_id)
    if order is None:
        raise NotFoundError("Order not found.")

    role = actor_role.strip().upper()
    target_status = next_status.strip().upper()
    current_status = str(order["status"])

    _assert_can_mutate_order(order, actor_id, role, target_status)

    allowed_roles = _ALLOWED_TRANSITIONS.get((current_status, target_status))
    if allowed_roles is None:
        raise ConflictError(
            f"Invalid order transition from '{current_status}' to '{target_status}'."
        )
    if role not in allowed_roles:
        raise AuthorizationError(
            f"Role '{role}' is not allowed to transition orders to '{target_status}'."
        )

    now_iso = _utc_now_iso()
    claim_rider_id: str | None = None
    claim_rider_name: str | None = None
    require_owner_id: str | None = None
    require_customer_id: str | None = None
    require_rider_id: str | None = None

    if target_status == "RIDER_ASSIGNED":
        rider = user_repository.get_by_id(actor_id) or {}
        claim_rider_id = actor_id
        claim_rider_name = str(rider.get("full_name", ""))
    elif target_status in {"CONFIRMED", "REJECTED", "PREPARING", "READY_FOR_PICKUP"}:
        if role != "ADMIN":
            require_owner_id = actor_id
    elif target_status == "CANCELLED":
        if role != "ADMIN":
            require_customer_id = actor_id
    elif target_status in {"PICKED_UP", "DELIVERED"}:
        if role != "ADMIN":
            require_rider_id = actor_id

    updated = order_repository.transition_status(
        order_id=order_id,
        expected_status=current_status,
        next_status=target_status,
        created_at=str(order["created_at"]),
        updated_at=now_iso,
        require_owner_id=require_owner_id,
        require_customer_id=require_customer_id,
        require_rider_id=require_rider_id,
        claim_rider_id=claim_rider_id,
        claim_rider_name=claim_rider_name,
    )

    _publish_lifecycle_event(order=updated, previous_status=current_status, timestamp=now_iso)
    emit_order_transition(
        updated,
        previous_status=current_status,
        pii_stripped_summary=(
            _strip_customer_pii(updated) if target_status == "READY_FOR_PICKUP" else None
        ),
    )
    return {"order": updated}


def review_order(
    *,
    order_id: str,
    customer_id: str,
    payload: ReviewOrderRequest,
) -> dict[str, Any]:
    """Allow the owning customer to review a DELIVERED order exactly once."""
    order = order_repository.get_by_id(order_id)
    if order is None:
        raise NotFoundError("Order not found.")
    if order.get("customer_id") != customer_id:
        raise AuthorizationError("Only the customer who placed this order can review it.")
    if order.get("status") != "DELIVERED":
        raise ConflictError("Only DELIVERED orders can be reviewed.")
    if order.get("reviewed_at"):
        raise ConflictError("This order has already been reviewed.")

    now_iso = _utc_now_iso()
    updated_order = order_repository.submit_review(
        order_id=order_id,
        customer_id=customer_id,
        rating=payload.rating,
        comment=payload.comment,
        reviewed_at=now_iso,
    )
    restaurant_rating = restaurant_repository.record_rating(
        str(order["restaurant_id"]), payload.rating
    )
    return {"order": updated_order, "restaurant_rating": restaurant_rating}
