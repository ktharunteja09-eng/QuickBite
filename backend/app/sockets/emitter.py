"""Thin non-fatal Socket.IO broadcast helper keeping services decoupled from Socket.IO."""

from __future__ import annotations

from typing import Any

from flask import current_app

from app.extensions import socketio

RIDERS_POOL_ROOM = "riders_pool"


def order_room(order_id: str) -> str:
    return f"order:{order_id}"


def restaurant_room(restaurant_id: str) -> str:
    return f"restaurant:{restaurant_id}"


def _safe_emit(event: str, payload: dict[str, Any], room: str) -> None:
    try:
        socketio.emit(event, payload, to=room)
    except Exception as exc:  # pragma: no cover - defensive non-fatal wrapper
        current_app.logger.warning(
            "Socket.IO emit failed (non-fatal): event=%s room=%s error=%s",
            event,
            room,
            type(exc).__name__,
        )


def emit_order_created(order: dict[str, Any]) -> None:
    summary = {
        "order_id": order["order_id"],
        "restaurant_id": order["restaurant_id"],
        "status": order["status"],
        "total_amount": order.get("total_amount"),
        "items": order.get("items", []),
        "customer_name": order.get("customer_name", ""),
        "eta_minutes": order.get("eta_minutes"),
        "created_at": order.get("created_at"),
    }
    _safe_emit("order:created", summary, restaurant_room(str(order["restaurant_id"])))


def emit_order_transition(
    order: dict[str, Any],
    *,
    previous_status: str,
    pii_stripped_summary: dict[str, Any] | None = None,
) -> None:
    order_id = str(order["order_id"])
    restaurant_id = str(order["restaurant_id"])
    status = str(order["status"])

    update_payload: dict[str, Any] = {
        "order_id": order_id,
        "status": status,
        "previous_status": previous_status,
        "updated_at": order.get("updated_at"),
    }
    if order.get("rider_name"):
        update_payload["rider_name"] = order["rider_name"]

    _safe_emit("order:updated", update_payload, order_room(order_id))
    _safe_emit("order:updated", update_payload, restaurant_room(restaurant_id))

    if status == "CANCELLED":
        cancel_payload = {
            "order_id": order_id,
            "status": "CANCELLED",
            "updated_at": order.get("updated_at"),
        }
        _safe_emit("order:cancelled", cancel_payload, restaurant_room(restaurant_id))
        _safe_emit("order:cancelled", cancel_payload, order_room(order_id))
    elif status == "READY_FOR_PICKUP" and pii_stripped_summary is not None:
        _safe_emit("order:ready", pii_stripped_summary, RIDERS_POOL_ROOM)
    elif status == "RIDER_ASSIGNED":
        _safe_emit("order:claimed", {"order_id": order_id}, RIDERS_POOL_ROOM)


def emit_rider_location(order_id: str, snapshot: dict[str, Any]) -> None:
    _safe_emit("rider:location", snapshot, order_room(order_id))
