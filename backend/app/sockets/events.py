"""JWT-authenticated Socket.IO handlers with strict room authorization and live GPS.

Zero Boto3 imports — all data access delegates through services/repositories.
"""

from __future__ import annotations

import time
from typing import Any

from flask import request
from flask_socketio import emit, join_room, leave_room
from pydantic import ValidationError

from app.exceptions import (
    AppError,
    AuthenticationError,
    AuthorizationError,
    NotFoundError,
    ValidationAppError,
)
from app.extensions import socketio
from app.repositories.restaurant_repository import restaurant_repository
from app.schemas.realtime import RiderLocationUpdateRequest, SocketLocationUpdateRequest
from app.services import auth_service, location_service, order_service
from app.sockets.emitter import RIDERS_POOL_ROOM, order_room, restaurant_room

# Per-SID authenticated session state (cleaned up on disconnect).
_connected_users: dict[str, dict[str, Any]] = {}


def _extract_handshake_token(auth: Any) -> str | None:
    if isinstance(auth, dict):
        token = auth.get("token")
        if isinstance(token, str) and token.strip():
            return token.strip()

    header = request.headers.get("Authorization", "")
    parts = header.split()
    if len(parts) == 2 and parts[0].lower() == "bearer" and parts[1]:
        return parts[1]
    return None


def _emit_error(code: str, message: str) -> None:
    emit("error", {"code": code, "message": message})


def _require_socket_session() -> dict[str, Any]:
    sid = request.sid  # type: ignore[attr-defined]
    info = _connected_users.get(sid)
    if not info:
        raise AuthenticationError("Socket session is not authenticated.")
    if int(info["exp"]) <= int(time.time()):
        raise AuthenticationError("Access token has expired. Emit 'auth:refresh' to continue.")
    return info


def _require_payload_str(data: Any, key: str) -> str:
    if not isinstance(data, dict):
        raise ValidationAppError(f"Expected object payload containing '{key}'.")
    raw = data.get(key)
    if not isinstance(raw, str) or not raw.strip():
        raise ValidationAppError(f"'{key}' is required.")
    return raw.strip()


@socketio.on("connect")
def handle_connect(auth: Any = None):
    token = _extract_handshake_token(auth)
    if not token:
        return False

    try:
        claims = auth_service.verify_access_token(token)
    except AppError:
        return False

    sid = request.sid  # type: ignore[attr-defined]
    _connected_users[sid] = {
        "user_id": str(claims["sub"]),
        "role": str(claims["role"]).upper(),
        "jti": str(claims["jti"]),
        "exp": int(claims["exp"]),
    }
    return True


@socketio.on("disconnect")
def handle_disconnect():
    sid = getattr(request, "sid", None)
    if sid is not None:
        _connected_users.pop(sid, None)


@socketio.on("auth:refresh")
def handle_auth_refresh(data: Any = None):
    sid = request.sid  # type: ignore[attr-defined]
    existing = _connected_users.get(sid)
    if not existing:
        _emit_error("UNAUTHORIZED", "Socket session is not authenticated.")
        return

    try:
        token = _require_payload_str(data, "token")
        claims = auth_service.verify_access_token(token)
        if str(claims["sub"]) != existing["user_id"]:
            raise AuthenticationError("Refreshed token does not match connected user.")
    except AppError as exc:
        _emit_error(exc.code, exc.message)
        return

    _connected_users[sid] = {
        "user_id": str(claims["sub"]),
        "role": str(claims["role"]).upper(),
        "jti": str(claims["jti"]),
        "exp": int(claims["exp"]),
    }
    emit("auth:refreshed", {"ok": True})


@socketio.on("join_order")
def handle_join_order(data: Any = None):
    try:
        session_info = _require_socket_session()
        order_id = _require_payload_str(data, "order_id")
        order_service.get_order_detail(
            order_id, session_info["user_id"], session_info["role"]
        )
    except AppError as exc:
        _emit_error(exc.code, exc.message)
        return

    room = order_room(order_id)
    join_room(room)
    emit("room:joined", {"room": room})


@socketio.on("leave_order")
def handle_leave_order(data: Any = None):
    try:
        _require_socket_session()
        order_id = _require_payload_str(data, "order_id")
    except AppError as exc:
        _emit_error(exc.code, exc.message)
        return

    room = order_room(order_id)
    leave_room(room)
    emit("room:left", {"room": room})


@socketio.on("join_restaurant")
def handle_join_restaurant(data: Any = None):
    try:
        session_info = _require_socket_session()
        restaurant_id = _require_payload_str(data, "restaurant_id")
        meta = restaurant_repository.get_restaurant_meta(restaurant_id)
        if meta is None:
            raise NotFoundError("Restaurant not found.")

        role = session_info["role"]
        if role != "ADMIN" and not (
            role == "RESTAURANT" and meta.get("owner_id") == session_info["user_id"]
        ):
            raise AuthorizationError("You do not have permission to join this restaurant room.")
    except AppError as exc:
        _emit_error(exc.code, exc.message)
        return

    room = restaurant_room(restaurant_id)
    join_room(room)
    emit("room:joined", {"room": room})


@socketio.on("leave_restaurant")
def handle_leave_restaurant(data: Any = None):
    try:
        _require_socket_session()
        restaurant_id = _require_payload_str(data, "restaurant_id")
    except AppError as exc:
        _emit_error(exc.code, exc.message)
        return

    room = restaurant_room(restaurant_id)
    leave_room(room)
    emit("room:left", {"room": room})


@socketio.on("join_riders_pool")
def handle_join_riders_pool(data: Any = None):
    try:
        session_info = _require_socket_session()
        if session_info["role"] not in {"RIDER", "ADMIN"}:
            raise AuthorizationError("Only riders can join the riders pool.")
    except AppError as exc:
        _emit_error(exc.code, exc.message)
        return

    join_room(RIDERS_POOL_ROOM)
    emit("room:joined", {"room": RIDERS_POOL_ROOM})


@socketio.on("leave_riders_pool")
def handle_leave_riders_pool(data: Any = None):
    try:
        _require_socket_session()
    except AppError as exc:
        _emit_error(exc.code, exc.message)
        return

    leave_room(RIDERS_POOL_ROOM)
    emit("room:left", {"room": RIDERS_POOL_ROOM})


@socketio.on("rider:location")
def handle_rider_location(data: Any = None):
    try:
        session_info = _require_socket_session()
        if not isinstance(data, dict):
            raise ValidationAppError("Location payload must be an object.")
        parsed = SocketLocationUpdateRequest.model_validate(data)
        loc_payload = RiderLocationUpdateRequest(
            lat=parsed.lat,
            lng=parsed.lng,
            heading=parsed.heading,
            speed_kmh=parsed.speed_kmh,
        )
        location_service.update_rider_location(
            order_id=parsed.order_id,
            actor_id=session_info["user_id"],
            actor_role=session_info["role"],
            payload=loc_payload,
        )
    except ValidationError as exc:
        first = exc.errors()[0]
        msg = first.get("msg", "Invalid location payload.")
        if msg.startswith("Value error, "):
            msg = msg[len("Value error, ") :]
        _emit_error("BAD_REQUEST", msg)
    except AppError as exc:
        _emit_error(exc.code, exc.message)
