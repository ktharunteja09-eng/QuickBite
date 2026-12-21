"""Live ephemeral rider GPS service (Redis-only storage + Socket.IO broadcast).

Zero Boto3 imports and zero DynamoDB writes for GPS pings.
"""

from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Any

from flask import current_app

from app.exceptions import AppError, AuthorizationError, ConflictError, NotFoundError
from app.repositories.location_repository import location_repository
from app.repositories.order_repository import order_repository
from app.schemas.realtime import RiderLocationUpdateRequest
from app.services.order_service import _assert_can_view_order
from app.sockets.emitter import emit_rider_location

ACTIVE_DELIVERY_STATUSES = frozenset({"RIDER_ASSIGNED", "PICKED_UP"})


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


def update_rider_location(
    *,
    order_id: str,
    actor_id: str,
    actor_role: str,
    payload: RiderLocationUpdateRequest,
) -> dict[str, Any]:
    """Validate, throttle, persist to Redis with TTL, and broadcast rider GPS."""
    order = order_repository.get_by_id(order_id)
    if order is None:
        raise NotFoundError("Order not found.")

    role = actor_role.strip().upper()
    if role != "RIDER" or order.get("rider_id") != actor_id:
        raise AuthorizationError("Only the assigned rider can update location for this order.")

    if order.get("status") not in ACTIVE_DELIVERY_STATUSES:
        raise ConflictError("Location updates are only allowed for active deliveries.")

    min_interval = int(current_app.config.get("RIDER_LOCATION_MIN_INTERVAL_SECONDS", 1))
    if not location_repository.try_acquire_throttle(order_id, min_interval):
        raise AppError(
            "Location updates are being sent too frequently.",
            code="TOO_MANY_REQUESTS",
            status_code=429,
        )

    snapshot: dict[str, Any] = {
        "order_id": order_id,
        "lat": payload.lat,
        "lng": payload.lng,
        "updated_at": _utc_now_iso(),
    }
    if payload.heading is not None:
        snapshot["heading"] = payload.heading
    if payload.speed_kmh is not None:
        snapshot["speed_kmh"] = payload.speed_kmh

    delivery_addr = order.get("delivery_address")
    if isinstance(delivery_addr, dict) and "lat" in delivery_addr and "lng" in delivery_addr:
        dist_km = _haversine_km(
            payload.lat,
            payload.lng,
            float(delivery_addr["lat"]),
            float(delivery_addr["lng"]),
        )
        snapshot["eta_minutes"] = math.ceil(dist_km / 20.0 * 60.0) + 2

    ttl = int(current_app.config.get("RIDER_LOCATION_TTL_SECONDS", 300))
    location_repository.save_location(order_id, snapshot, ttl_seconds=ttl)
    emit_rider_location(order_id, snapshot)
    return snapshot


def get_rider_location(
    *, order_id: str, actor_id: str, actor_role: str
) -> dict[str, Any]:
    """Return latest ephemeral GPS snapshot for authorized order participants."""
    order = order_repository.get_by_id(order_id)
    if order is None:
        raise NotFoundError("Order not found.")
    _assert_can_view_order(order, actor_id, actor_role)
    snapshot = location_repository.get_location(order_id)
    return {"order_id": order_id, "location": snapshot}
