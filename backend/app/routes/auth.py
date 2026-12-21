"""Authentication REST endpoints under `/api/v1/auth` per docs/API_CONTRACTS.md.

Zero Boto3 imports — all data access is delegated through auth_service -> UserRepository.
"""

from __future__ import annotations

from typing import TypeVar

from flask import Blueprint, current_app, g, jsonify, request
from pydantic import BaseModel, ValidationError

from app.exceptions import AuthenticationError, ValidationAppError
from app.extensions import limiter
from app.middleware.auth import extract_bearer_token, require_auth
from app.schemas.auth import LoginRequest, LogoutRequest, RefreshRequest, RegisterRequest
from app.services import auth_service

auth_bp = Blueprint("auth", __name__, url_prefix="/api/v1/auth")

_SchemaT = TypeVar("_SchemaT", bound=BaseModel)


def _parse_json(schema_cls: type[_SchemaT], *, allow_empty: bool = False) -> _SchemaT:
    data = request.get_json(silent=True)
    if data is None:
        if allow_empty:
            data = {}
        else:
            raise ValidationAppError("Request body must be valid JSON.")
    if not isinstance(data, dict):
        raise ValidationAppError("Request body must be a JSON object.")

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


@auth_bp.route("/register", methods=["POST"])
@limiter.limit(lambda: current_app.config["RATE_LIMIT_AUTH_REGISTER"])
def register():
    payload = _parse_json(RegisterRequest)
    result = auth_service.register_user(payload)
    return jsonify(result), 201


@auth_bp.route("/login", methods=["POST"])
@limiter.limit(lambda: current_app.config["RATE_LIMIT_AUTH_LOGIN"])
def login():
    payload = _parse_json(LoginRequest)
    result = auth_service.login_user(payload)
    return jsonify(result), 200


@auth_bp.route("/refresh", methods=["POST"])
@limiter.limit(lambda: current_app.config["RATE_LIMIT_AUTH_REFRESH"])
def refresh():
    data = request.get_json(silent=True)
    if isinstance(data, dict) and data.get("refresh_token"):
        payload = _parse_json(RefreshRequest)
        token = payload.refresh_token
    elif request.headers.get("Authorization"):
        token = extract_bearer_token()
    else:
        raise AuthenticationError("Missing refresh_token.")

    result = auth_service.refresh_tokens(token)
    return jsonify(result), 200


@auth_bp.route("/logout", methods=["POST"])
@require_auth
def logout():
    payload = _parse_json(LogoutRequest, allow_empty=True)
    auth_service.logout_user(g.jwt_claims, refresh_token=payload.refresh_token)
    return jsonify({"status": "logged_out"}), 200


@auth_bp.route("/me", methods=["GET"])
@require_auth
def me():
    user = auth_service.get_authenticated_user(g.current_user_id)
    return jsonify({"user": user}), 200
