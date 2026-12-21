"""Authentication and RBAC decorators for Flask endpoints."""

from __future__ import annotations

from collections.abc import Callable
from functools import wraps
from typing import Any

from flask import g, request

from app.exceptions import AuthenticationError, AuthorizationError
from app.services.auth_service import verify_access_token


def extract_bearer_token() -> str:
    """Extract token from `Authorization: Bearer <token>` header."""
    header = request.headers.get("Authorization", "")
    parts = header.split()
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1]:
        raise AuthenticationError("Missing or malformed Authorization header.")
    return parts[1]


def _authenticate_request() -> dict[str, Any]:
    token = extract_bearer_token()
    claims = verify_access_token(token)
    g.current_user_id = str(claims["sub"])
    g.current_user_role = str(claims["role"]).upper()
    g.jwt_claims = claims
    g.access_token = token
    return claims


def require_auth(fn: Callable[..., Any]) -> Callable[..., Any]:
    """Require a valid, non-revoked access token and attach claims to `flask.g`."""

    @wraps(fn)
    def wrapper(*args: Any, **kwargs: Any) -> Any:
        _authenticate_request()
        return fn(*args, **kwargs)

    return wrapper


def require_roles(*allowed_roles: str) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Require authentication and ensure the caller holds one of the allowed roles."""
    normalized_roles = frozenset(role.strip().upper() for role in allowed_roles if role.strip())

    def decorator(fn: Callable[..., Any]) -> Callable[..., Any]:
        @wraps(fn)
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            if not getattr(g, "jwt_claims", None):
                _authenticate_request()
            if getattr(g, "current_user_role", "") not in normalized_roles:
                raise AuthorizationError("You do not have permission to perform this action.")
            return fn(*args, **kwargs)

        return wrapper

    return decorator
