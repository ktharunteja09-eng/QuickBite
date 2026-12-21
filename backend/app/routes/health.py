"""Liveness and internal readiness endpoints.

- GET /api/health: Strict liveness check with zero Redis/DynamoDB calls.
- GET /api/health/ready: Internal readiness check (blocked at Caddy with 404).
  DynamoDB access goes strictly through app.repositories.health_repository.
"""

from __future__ import annotations

from flask import Blueprint, current_app, jsonify
from redis.exceptions import RedisError

from app.extensions import get_redis
from app.repositories.health_repository import check_dynamodb_ready

health_bp = Blueprint("health", __name__)


@health_bp.route("/api/health", methods=["GET"])
def liveness_check():
    """Strict liveness check — zero external dependency calls."""
    return jsonify({"status": "ok"}), 200


@health_bp.route("/api/health/ready", methods=["GET"])
def readiness_check():
    """Internal readiness check verifying Redis PING and DynamoDB connectivity."""
    checks: dict[str, str] = {"redis": "ok", "dynamodb": "ok"}

    try:
        if not get_redis().ping():
            checks["redis"] = "error"
    except RedisError as exc:
        checks["redis"] = "error"
        current_app.logger.warning("Readiness check Redis failure: %s", type(exc).__name__)

    ddb_ok, ddb_error = check_dynamodb_ready()
    if not ddb_ok:
        checks["dynamodb"] = "error"
        current_app.logger.warning("Readiness check DynamoDB failure: %s", ddb_error)

    all_ready = all(value == "ok" for value in checks.values())
    status_code = 200 if all_ready else 503
    return jsonify({"status": "ok" if all_ready else "degraded", "checks": checks}), status_code
