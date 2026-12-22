"""Delivery rider endpoints matching docs/API_CONTRACTS.md (`/api/v1/delivery/*`).

Zero Boto3 imports — delegates strictly to order_service and location_service.
"""

from __future__ import annotations

from flask import Blueprint, g, jsonify, request
from pydantic import ValidationError

from app.exceptions import ValidationAppError
from app.middleware.auth import require_auth, require_roles
from app.routes._helpers import parse_limit
from app.schemas.realtime import RiderLocationUpdateRequest
from app.services import location_service, order_service

delivery_bp = Blueprint("delivery", __name__, url_prefix="/api/v1/delivery")


@delivery_bp.route("/available", methods=["GET"])
@require_auth
@require_roles("RIDER", "ADMIN")
def list_available_deliveries():
    limit = parse_limit()
    cursor = request.args.get("cursor") or None
    result = order_service.list_available_orders(limit=limit, cursor=cursor)
    return jsonify(result), 200


@delivery_bp.route("/my", methods=["GET"])
@require_auth
@require_roles("RIDER", "ADMIN")
def list_my_deliveries():
    limit = parse_limit()
    cursor = request.args.get("cursor") or None
    result = order_service.list_rider_orders(g.current_user_id, limit=limit, cursor=cursor)
    return jsonify(result), 200


@delivery_bp.route("/<order_id>/claim", methods=["POST"])
@require_auth
@require_roles("RIDER", "ADMIN")
def claim_delivery(order_id: str):
    result = order_service.transition_order_status(
        order_id=order_id,
        next_status="RIDER_ASSIGNED",
        actor_id=g.current_user_id,
        actor_role=g.current_user_role,
    )
    return jsonify(result), 200


@delivery_bp.route("/<order_id>/pickup", methods=["POST"])
@require_auth
@require_roles("RIDER", "ADMIN")
def pickup_delivery(order_id: str):
    result = order_service.transition_order_status(
        order_id=order_id,
        next_status="PICKED_UP",
        actor_id=g.current_user_id,
        actor_role=g.current_user_role,
    )
    return jsonify(result), 200


@delivery_bp.route("/<order_id>/complete", methods=["POST"])
@require_auth
@require_roles("RIDER", "ADMIN")
def complete_delivery(order_id: str):
    result = order_service.transition_order_status(
        order_id=order_id,
        next_status="DELIVERED",
        actor_id=g.current_user_id,
        actor_role=g.current_user_role,
    )
    return jsonify(result), 200


@delivery_bp.route("/<order_id>/location", methods=["POST"])
@require_auth
@require_roles("RIDER")
def post_rider_location(order_id: str):
    data = request.get_json(silent=True)
    if data is None or not isinstance(data, dict):
        raise ValidationAppError("Request body must be a valid JSON object.")
    try:
        payload = RiderLocationUpdateRequest.model_validate(data)
    except ValidationError as exc:
        first = exc.errors()[0]
        msg = first.get("msg", "Invalid location payload.")
        if msg.startswith("Value error, "):
            msg = msg[len("Value error, ") :]
        raise ValidationAppError(msg) from exc

    snapshot = location_service.update_rider_location(
        order_id=order_id,
        actor_id=g.current_user_id,
        actor_role=g.current_user_role,
        payload=payload,
    )
    return jsonify({"location": snapshot}), 200
