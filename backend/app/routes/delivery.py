"""Delivery rider GPS endpoint matching docs/API_CONTRACTS.md (`/api/v1/delivery/*`).

Zero Boto3 imports — delegates to location_service.
"""

from __future__ import annotations

from flask import Blueprint, g, jsonify, request
from pydantic import ValidationError

from app.exceptions import ValidationAppError
from app.middleware.auth import require_auth, require_roles
from app.schemas.realtime import RiderLocationUpdateRequest
from app.services import location_service

delivery_bp = Blueprint("delivery", __name__, url_prefix="/api/v1/delivery")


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
