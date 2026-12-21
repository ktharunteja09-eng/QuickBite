"""Restaurant, menu, and S3 presigned upload endpoints under `/api/v1/restaurants`.

Follows docs/API_CONTRACTS.md strictly. Zero Boto3 imports.
"""

from __future__ import annotations

from typing import TypeVar

from flask import Blueprint, g, jsonify, request
from pydantic import BaseModel, ValidationError

from app.exceptions import ValidationAppError
from app.middleware.auth import require_auth, require_roles
from app.schemas.restaurants import (
    CreateMenuItemRequest,
    CreateRestaurantRequest,
    UpdateMenuItemRequest,
    UpdateRestaurantRequest,
    UploadUrlRequest,
)
from app.services import restaurant_service

restaurants_bp = Blueprint("restaurants", __name__, url_prefix="/api/v1/restaurants")

_SchemaT = TypeVar("_SchemaT", bound=BaseModel)


def _parse_json(schema_cls: type[_SchemaT]) -> _SchemaT:
    data = request.get_json(silent=True)
    if data is None or not isinstance(data, dict):
        raise ValidationAppError("Request body must be a valid JSON object.")
    try:
        return schema_cls.model_validate(data)
    except ValidationError as exc:
        first = exc.errors()[0]
        field = ".".join(str(part) for part in first.get("loc", ()))
        msg = first.get("msg", "Invalid input.")
        if msg.startswith("Value error, "):
            msg = msg[len("Value error, ") :]
        detail = f"{field}: {msg}" if field else msg
        raise ValidationAppError(detail) from exc


def _parse_limit(default: int = 20, max_limit: int = 50) -> int:
    raw = request.args.get("limit")
    if raw is None or raw == "":
        return default
    try:
        limit = int(raw)
    except ValueError as exc:
        raise ValidationAppError("limit query parameter must be an integer.") from exc
    if limit < 1 or limit > max_limit:
        raise ValidationAppError(f"limit query parameter must be between 1 and {max_limit}.")
    return limit


@restaurants_bp.route("", methods=["GET"])
def list_restaurants():
    limit = _parse_limit(default=20, max_limit=50)
    cursor = request.args.get("cursor") or None
    is_open = request.args.get("is_open", "OPEN")
    result = restaurant_service.list_public_restaurants(
        limit=limit, cursor=cursor, is_open=is_open
    )
    return jsonify(result), 200


@restaurants_bp.route("/mine", methods=["GET"])
@require_auth
@require_roles("RESTAURANT", "ADMIN")
def list_my_restaurants():
    limit = _parse_limit(default=50, max_limit=100)
    cursor = request.args.get("cursor") or None
    result = restaurant_service.list_owner_restaurants(
        g.current_user_id, limit=limit, cursor=cursor
    )
    return jsonify(result), 200


@restaurants_bp.route("/<restaurant_id>", methods=["GET"])
def get_restaurant(restaurant_id: str):
    result = restaurant_service.get_restaurant_detail(restaurant_id)
    return jsonify(result), 200


@restaurants_bp.route("", methods=["POST"])
@require_auth
@require_roles("RESTAURANT", "ADMIN")
def create_restaurant():
    payload = _parse_json(CreateRestaurantRequest)
    result = restaurant_service.create_restaurant(g.current_user_id, payload)
    return jsonify(result), 201


@restaurants_bp.route("/<restaurant_id>", methods=["PATCH"])
@require_auth
@require_roles("RESTAURANT", "ADMIN")
def update_restaurant(restaurant_id: str):
    payload = _parse_json(UpdateRestaurantRequest)
    result = restaurant_service.update_restaurant(
        restaurant_id, g.current_user_id, g.current_user_role, payload
    )
    return jsonify(result), 200


@restaurants_bp.route("/<restaurant_id>/menu", methods=["POST"])
@require_auth
@require_roles("RESTAURANT", "ADMIN")
def add_menu_item(restaurant_id: str):
    payload = _parse_json(CreateMenuItemRequest)
    result = restaurant_service.create_menu_item(
        restaurant_id, g.current_user_id, g.current_user_role, payload
    )
    return jsonify(result), 201


@restaurants_bp.route("/<restaurant_id>/menu/<item_id>", methods=["PATCH"])
@require_auth
@require_roles("RESTAURANT", "ADMIN")
def edit_menu_item(restaurant_id: str, item_id: str):
    payload = _parse_json(UpdateMenuItemRequest)
    result = restaurant_service.update_menu_item(
        restaurant_id, item_id, g.current_user_id, g.current_user_role, payload
    )
    return jsonify(result), 200


@restaurants_bp.route("/<restaurant_id>/menu/<item_id>", methods=["DELETE"])
@require_auth
@require_roles("RESTAURANT", "ADMIN")
def remove_menu_item(restaurant_id: str, item_id: str):
    result = restaurant_service.delete_menu_item(
        restaurant_id, item_id, g.current_user_id, g.current_user_role
    )
    return jsonify(result), 200


@restaurants_bp.route("/<restaurant_id>/upload-url", methods=["POST"])
@require_auth
@require_roles("RESTAURANT", "ADMIN")
def create_upload_url(restaurant_id: str):
    payload = _parse_json(UploadUrlRequest)
    result = restaurant_service.generate_upload_url(
        restaurant_id, g.current_user_id, g.current_user_role, payload
    )
    return jsonify(result), 200
