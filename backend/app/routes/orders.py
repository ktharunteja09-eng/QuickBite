"""Order REST endpoints under `/api/v1/orders`.

Zero Boto3 imports — all AWS access goes through services -> repositories.
"""

from __future__ import annotations

from typing import TypeVar

from flask import Blueprint, g, jsonify, request
from pydantic import BaseModel, ValidationError

from app.exceptions import UnprocessableEntityError, ValidationAppError
from app.middleware.auth import require_auth, require_roles
from app.routes._helpers import parse_limit
from app.schemas.orders import CreateOrderRequest, ReviewOrderRequest, UpdateOrderStatusRequest
from app.services import location_service, order_service

orders_bp = Blueprint("orders", __name__, url_prefix="/api/v1/orders")

_SchemaT = TypeVar("_SchemaT", bound=BaseModel)


def _parse_json(schema_cls: type[_SchemaT], *, coords_422: bool = False) -> _SchemaT:
    data = request.get_json(silent=True)
    if data is None or not isinstance(data, dict):
        raise ValidationAppError("Request body must be a valid JSON object.")
    try:
        return schema_cls.model_validate(data)
    except ValidationError as exc:
        first = exc.errors()[0]
        loc = first.get("loc", ())
        field = ".".join(str(part) for part in loc)
        msg = first.get("msg", "Invalid input.")
        if msg.startswith("Value error, "):
            msg = msg[len("Value error, ") :]
        detail = f"{field}: {msg}" if field else msg
        if coords_422 and loc and loc[0] == "delivery_address":
            raise UnprocessableEntityError(detail) from exc
        raise ValidationAppError(detail) from exc


@orders_bp.route("", methods=["POST"])
@require_auth
@require_roles("CUSTOMER")
def create_order():
    payload = _parse_json(CreateOrderRequest, coords_422=True)
    idem_key = (request.headers.get("Idempotency-Key") or "").strip()[:128] or None
    result = order_service.create_order(
        customer_id=g.current_user_id,
        payload=payload,
        idempotency_key=idem_key,
    )
    return jsonify(result), 201


@orders_bp.route("/my", methods=["GET"])
@require_auth
@require_roles("CUSTOMER", "ADMIN")
def list_my_orders():
    limit = parse_limit()
    cursor = request.args.get("cursor") or None
    result = order_service.list_customer_orders(
        g.current_user_id, limit=limit, cursor=cursor
    )
    return jsonify(result), 200


@orders_bp.route("/restaurant/<restaurant_id>", methods=["GET"])
@require_auth
@require_roles("RESTAURANT", "ADMIN")
def list_restaurant_orders(restaurant_id: str):
    limit = parse_limit(default=20, max_limit=100)
    cursor = request.args.get("cursor") or None
    status = request.args.get("status") or None
    result = order_service.list_restaurant_orders(
        restaurant_id,
        g.current_user_id,
        g.current_user_role,
        status=status,
        limit=limit,
        cursor=cursor,
    )
    return jsonify(result), 200


@orders_bp.route("/available", methods=["GET"])
@require_auth
@require_roles("RIDER", "ADMIN")
def list_available_orders():
    limit = parse_limit()
    cursor = request.args.get("cursor") or None
    result = order_service.list_available_orders(limit=limit, cursor=cursor)
    return jsonify(result), 200


@orders_bp.route("/rider/my", methods=["GET"])
@require_auth
@require_roles("RIDER", "ADMIN")
def list_my_rider_orders():
    limit = parse_limit()
    cursor = request.args.get("cursor") or None
    result = order_service.list_rider_orders(g.current_user_id, limit=limit, cursor=cursor)
    return jsonify(result), 200


@orders_bp.route("/<order_id>", methods=["GET"])
@require_auth
def get_order(order_id: str):
    result = order_service.get_order_detail(
        order_id, g.current_user_id, g.current_user_role
    )
    return jsonify(result), 200


@orders_bp.route("/<order_id>/location", methods=["GET"])
@require_auth
def get_order_location(order_id: str):
    result = location_service.get_rider_location(
        order_id=order_id,
        actor_id=g.current_user_id,
        actor_role=g.current_user_role,
    )
    return jsonify(result), 200


@orders_bp.route("/<order_id>/status", methods=["PATCH"])
@require_auth
def update_order_status(order_id: str):
    payload = _parse_json(UpdateOrderStatusRequest)
    result = order_service.transition_order_status(
        order_id=order_id,
        next_status=payload.status,
        actor_id=g.current_user_id,
        actor_role=g.current_user_role,
    )
    return jsonify(result), 200


@orders_bp.route("/<order_id>/cancel", methods=["POST"])
@require_auth
@require_roles("CUSTOMER", "ADMIN")
def cancel_order(order_id: str):
    result = order_service.transition_order_status(
        order_id=order_id,
        next_status="CANCELLED",
        actor_id=g.current_user_id,
        actor_role=g.current_user_role,
    )
    return jsonify(result), 200


@orders_bp.route("/<order_id>/claim", methods=["POST"])
@require_auth
@require_roles("RIDER", "ADMIN")
def claim_order(order_id: str):
    result = order_service.transition_order_status(
        order_id=order_id,
        next_status="RIDER_ASSIGNED",
        actor_id=g.current_user_id,
        actor_role=g.current_user_role,
    )
    return jsonify(result), 200


@orders_bp.route("/<order_id>/pickup", methods=["POST"])
@require_auth
@require_roles("RIDER", "ADMIN")
def pickup_order(order_id: str):
    result = order_service.transition_order_status(
        order_id=order_id,
        next_status="PICKED_UP",
        actor_id=g.current_user_id,
        actor_role=g.current_user_role,
    )
    return jsonify(result), 200


@orders_bp.route("/<order_id>/complete", methods=["POST"])
@require_auth
@require_roles("RIDER", "ADMIN")
def complete_order(order_id: str):
    result = order_service.transition_order_status(
        order_id=order_id,
        next_status="DELIVERED",
        actor_id=g.current_user_id,
        actor_role=g.current_user_role,
    )
    return jsonify(result), 200


@orders_bp.route("/<order_id>/review", methods=["POST"])
@require_auth
@require_roles("CUSTOMER")
def review_order(order_id: str):
    payload = _parse_json(ReviewOrderRequest)
    result = order_service.review_order(
        order_id=order_id,
        customer_id=g.current_user_id,
        payload=payload,
    )
    return jsonify(result), 201
