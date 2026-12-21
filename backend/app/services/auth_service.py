"""Authentication, HS256 JWT issuance/verification, and fail-closed Redis blocklist.

Zero Boto3 imports — all DynamoDB persistence goes through UserRepository.
"""

from __future__ import annotations

import math
import time
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

import jwt
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from flask import current_app
from redis.exceptions import RedisError

from app.exceptions import AuthenticationError, ServiceUnavailableError, TokenRevokedError
from app.extensions import (
    get_redis,
    hash_password_offloaded,
    password_hasher,
    verify_password_offloaded,
)
from app.repositories.user_repository import sanitize_user, user_repository
from app.schemas.auth import LoginRequest, RegisterRequest

BLOCKLIST_PREFIX = "jwt:blocklist:"
_REQUIRED_CLAIMS = ["sub", "role", "type", "jti", "iat", "exp"]

# Used when login email does not exist so Argon2 work runs consistently (anti-enumeration).
_DUMMY_PASSWORD_HASH = password_hasher.hash("dummy-timing-equalization-secret")


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _blocklist_key(jti: str) -> str:
    return f"{BLOCKLIST_PREFIX}{jti}"


def _encode_token(*, user_id: str, role: str, token_type: str, ttl_seconds: int) -> tuple[str, dict[str, Any]]:
    now = int(time.time())
    claims: dict[str, Any] = {
        "sub": user_id,
        "role": role,
        "type": token_type,
        "jti": uuid4().hex,
        "iat": now,
        "exp": now + int(ttl_seconds),
    }
    token = jwt.encode(
        claims,
        current_app.config["JWT_SECRET_KEY"],
        algorithm=current_app.config["JWT_ALGORITHM"],
    )
    return token, claims


def issue_token_pair(user: dict[str, Any]) -> dict[str, Any]:
    access_ttl = int(current_app.config["JWT_ACCESS_EXPIRES_SECONDS"])
    refresh_ttl = int(current_app.config["JWT_REFRESH_EXPIRES_SECONDS"])
    user_id = str(user["user_id"])
    role = str(user["role"])

    access_token, _ = _encode_token(
        user_id=user_id,
        role=role,
        token_type="access",
        ttl_seconds=access_ttl,
    )
    refresh_token, _ = _encode_token(
        user_id=user_id,
        role=role,
        token_type="refresh",
        ttl_seconds=refresh_ttl,
    )
    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "Bearer",
        "expires_in": access_ttl,
    }


def decode_token(token: str, *, expected_type: str) -> dict[str, Any]:
    """Decode and strictly validate an HS256 JWT including its `type` claim."""
    try:
        claims = jwt.decode(
            token,
            current_app.config["JWT_SECRET_KEY"],
            algorithms=[current_app.config["JWT_ALGORITHM"]],
            options={"require": _REQUIRED_CLAIMS},
        )
    except jwt.ExpiredSignatureError as exc:
        raise AuthenticationError("Token has expired.") from exc
    except jwt.InvalidTokenError as exc:
        raise AuthenticationError("Invalid authentication token.") from exc

    if claims.get("type") != expected_type:
        raise AuthenticationError("Invalid token type for this endpoint.")

    return claims


def is_token_revoked(jti: str) -> bool:
    """Check Redis blocklist; FAIL CLOSED (HTTP 503) if Redis is unavailable."""
    try:
        return bool(get_redis().exists(_blocklist_key(jti)))
    except RedisError as exc:
        current_app.logger.error("Redis blocklist check failed: %s", type(exc).__name__)
        raise ServiceUnavailableError("Authentication service temporarily unavailable.") from exc


def revoke_token(jti: str, exp: int, *, atomic_consume: bool = False) -> bool:
    """Add token `jti` to Redis blocklist with TTL equal to remaining lifetime.

    When `atomic_consume=True`, uses SET NX so concurrent refresh replay fails closed.
    Returns True if newly revoked, False if already present in blocklist.
    Raises ServiceUnavailableError (503) if Redis is unreachable.
    """
    remaining = exp - time.time()
    if remaining <= 0:
        return False
    ttl = max(1, int(math.ceil(remaining)))
    try:
        redis_client = get_redis()
        if atomic_consume:
            stored = redis_client.set(_blocklist_key(jti), "1", ex=ttl, nx=True)
            return bool(stored)
        redis_client.set(_blocklist_key(jti), "1", ex=ttl)
        return True
    except RedisError as exc:
        current_app.logger.error("Redis blocklist write failed: %s", type(exc).__name__)
        raise ServiceUnavailableError("Authentication service temporarily unavailable.") from exc


def verify_access_token(token: str) -> dict[str, Any]:
    """Validate an access token and enforce fail-closed Redis blocklist check."""
    claims = decode_token(token, expected_type="access")
    if is_token_revoked(str(claims["jti"])):
        raise TokenRevokedError("Token has been revoked.")
    return claims


def register_user(payload: RegisterRequest) -> dict[str, Any]:
    password_hash = hash_password_offloaded(payload.password)
    user_record: dict[str, Any] = {
        "user_id": f"usr_{uuid4().hex[:12]}",
        "email": payload.email,
        "full_name": payload.full_name,
        "phone": payload.phone or "",
        "role": payload.role,
        "password_hash": password_hash,
        "is_active": True,
        "created_at": _utc_now_iso(),
    }
    created = user_repository.create_user(user_record)
    tokens = issue_token_pair(created)
    return {"user": sanitize_user(created), **tokens}


def login_user(payload: LoginRequest) -> dict[str, Any]:
    user = user_repository.get_by_email(payload.email)
    if not user or not user.get("is_active", True):
        try:
            verify_password_offloaded(_DUMMY_PASSWORD_HASH, payload.password)
        except (VerifyMismatchError, InvalidHashError, VerificationError):
            pass
        raise AuthenticationError("Invalid email or password.")

    stored_hash = user.get("password_hash")
    if not isinstance(stored_hash, str) or not stored_hash:
        raise AuthenticationError("Invalid email or password.")

    try:
        verified = verify_password_offloaded(stored_hash, payload.password)
    except (VerifyMismatchError, InvalidHashError, VerificationError) as exc:
        raise AuthenticationError("Invalid email or password.") from exc

    if not verified:
        raise AuthenticationError("Invalid email or password.")

    tokens = issue_token_pair(user)
    return {"user": sanitize_user(user), **tokens}


def refresh_tokens(refresh_token: str) -> dict[str, Any]:
    claims = decode_token(refresh_token, expected_type="refresh")

    # Atomically check & consume the refresh token jti (fail closed on Redis failure).
    newly_consumed = revoke_token(str(claims["jti"]), int(claims["exp"]), atomic_consume=True)
    if not newly_consumed:
        raise TokenRevokedError("Refresh token has already been used or revoked.")

    user = user_repository.get_by_id(str(claims["sub"]))
    if not user or not user.get("is_active", True):
        raise AuthenticationError("Account is inactive or no longer exists.")

    tokens = issue_token_pair(user)
    return {"user": sanitize_user(user), **tokens}


def logout_user(access_claims: dict[str, Any], refresh_token: str | None = None) -> None:
    revoke_token(str(access_claims["jti"]), int(access_claims["exp"]))

    if refresh_token:
        try:
            refresh_claims = decode_token(refresh_token, expected_type="refresh")
        except AuthenticationError as exc:
            if "expired" in exc.message.lower():
                return
            raise
        if refresh_claims.get("sub") != access_claims.get("sub"):
            raise AuthenticationError("Refresh token does not match authenticated user.")
        revoke_token(str(refresh_claims["jti"]), int(refresh_claims["exp"]))


def get_authenticated_user(user_id: str) -> dict[str, Any]:
    user = user_repository.get_by_id(user_id)
    if not user or not user.get("is_active", True):
        raise AuthenticationError("Account is inactive or no longer exists.")
    return sanitize_user(user)
