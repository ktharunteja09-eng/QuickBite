"""Restaurant, menu, and S3 presigned upload endpoints under `/api/v1/restaurants`.

Follows docs/API_CONTRACTS.md strictly. Zero Boto3 imports.
"""

from __future__ import annotations

import re
from typing import TypeVar

from flask import Blueprint, current_app, g, jsonify, request, send_from_directory
from pydantic import BaseModel, ValidationError

from app.exceptions import AuthorizationError, NotFoundError, ValidationAppError
from app.middleware.auth import require_auth, require_roles
from app.repositories.media_repository import (
    ALLOWED_DEV_EXTENSIONS,
    ALLOWED_IMAGE_CONTENT_TYPES,
    DEV_MEDIA_PREFIX,
    DEV_MEDIA_ROOT,
    verify_dev_upload_signature,
)
from app.routes._helpers import parse_limit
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
_SAFE_DEV_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{3,64}$")
_SAFE_DEV_FILE_RE = re.compile(r"^[a-f0-9]{32}\.(jpg|png|webp)$")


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


@restaurants_bp.route("", methods=["GET"])
def list_restaurants():
    limit = parse_limit(default=20, max_limit=50)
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
    limit = parse_limit(default=50, max_limit=100)
    cursor = request.args.get("cursor") or None
    result = restaurant_service.list_owner_restaurants(
        g.current_user_id, limit=limit, cursor=cursor
    )
    return jsonify(result), 200


@restaurants_bp.route("/<restaurant_id>", methods=["GET"])
def get_restaurant(restaurant_id: str):
    result = restaurant_service.get_restaurant_detail(restaurant_id)
    return jsonify(result), 200


@restaurants_bp.route("/<restaurant_id>/menu", methods=["GET"])
def list_restaurant_menu(restaurant_id: str):
    result = restaurant_service.list_menu_items(restaurant_id)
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


@restaurants_bp.route("/<restaurant_id>/dev-upload", methods=["POST"])
def dev_local_upload(restaurant_id: str):
    """Strictly development-only presigned-POST receiver when S3 is unconfigured."""
    if current_app.config.get("APP_ENV") != "development" or current_app.config.get("TESTING"):
        raise AuthorizationError("Local development upload is disabled.")
    if not _SAFE_DEV_ID_RE.match(restaurant_id):
        raise ValidationAppError("Invalid restaurant_id.")

    object_key = (request.form.get("key") or "").strip()
    content_type = (request.form.get("Content-Type") or "").strip().lower()
    expires = (request.form.get("expires") or "").strip()
    signature = (request.form.get("signature") or "").strip()
    file_storage = request.files.get("file")

    if not object_key or file_storage is None:
        raise ValidationAppError("Missing upload key or file payload.")

    expected_prefix = f"{DEV_MEDIA_PREFIX}{restaurant_id}/"
    if not object_key.startswith(expected_prefix):
        raise ValidationAppError("Invalid dev media key prefix.")

    filename = object_key[len(expected_prefix) :]
    if not _SAFE_DEV_FILE_RE.match(filename):
        raise ValidationAppError("Invalid dev media filename.")

    ext = ALLOWED_IMAGE_CONTENT_TYPES.get(content_type)
    if not ext or ext not in ALLOWED_DEV_EXTENSIONS or not filename.endswith(f".{ext}"):
        raise ValidationAppError("Content-Type does not match allowed image extension.")

    verify_dev_upload_signature(
        object_key=object_key,
        content_type=content_type,
        expires=expires,
        signature=signature,
    )

    max_bytes = int(current_app.config.get("S3_MAX_UPLOAD_BYTES", 5 * 1024 * 1024))
    raw_bytes = file_storage.read(max_bytes + 1)
    if not raw_bytes or len(raw_bytes) > max_bytes:
        raise ValidationAppError(f"Uploaded file size must be between 1 and {max_bytes} bytes.")

    target_dir = (DEV_MEDIA_ROOT / restaurant_id).resolve()
    target_dir.mkdir(parents=True, exist_ok=True)
    target_file = (target_dir / filename).resolve()
    if target_file.parent != target_dir:
        raise ValidationAppError("Invalid target media path.")
    target_file.write_bytes(raw_bytes)
    return ("", 204)


@restaurants_bp.route("/dev-media/<restaurant_id>/<filename>", methods=["GET"])
def serve_dev_local_media(restaurant_id: str, filename: str):
    """Serve local-dev uploaded media safely when APP_ENV=development."""
    if current_app.config.get("APP_ENV") != "development" or current_app.config.get("TESTING"):
        raise NotFoundError("Media asset not found.")
    if not _SAFE_DEV_ID_RE.match(restaurant_id) or not _SAFE_DEV_FILE_RE.match(filename):
        raise NotFoundError("Media asset not found.")
    target_dir = (DEV_MEDIA_ROOT / restaurant_id).resolve()
    if not (target_dir / filename).is_file():
        raise NotFoundError("Media asset not found.")
    return send_from_directory(str(target_dir), filename)
