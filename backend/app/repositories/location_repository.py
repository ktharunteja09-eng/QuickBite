"""Ephemeral Redis repository for live rider GPS coordinates and throttling.

Never writes GPS pings to DynamoDB (avoids write amplification).
"""

from __future__ import annotations

import json
from typing import Any

from flask import current_app
from redis.exceptions import RedisError

from app.exceptions import ServiceUnavailableError
from app.extensions import get_redis

LOCATION_KEY_PREFIX = "rider:loc:"
THROTTLE_KEY_PREFIX = "rider:loc:throttle:"


def location_key(order_id: str) -> str:
    return f"{LOCATION_KEY_PREFIX}{order_id}"


def throttle_key(order_id: str) -> str:
    return f"{THROTTLE_KEY_PREFIX}{order_id}"


class LocationRepository:
    """Reads, throttles, and persists live rider coordinates in Redis with short TTL."""

    def try_acquire_throttle(self, order_id: str, min_interval_seconds: int) -> bool:
        if min_interval_seconds <= 0:
            return True
        try:
            acquired = get_redis().set(
                throttle_key(order_id),
                "1",
                ex=min_interval_seconds,
                nx=True,
            )
            return bool(acquired)
        except RedisError as exc:
            current_app.logger.error("Redis GPS throttle failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Location service temporarily unavailable.") from exc

    def save_location(self, order_id: str, snapshot: dict[str, Any], ttl_seconds: int) -> None:
        try:
            get_redis().set(
                location_key(order_id),
                json.dumps(snapshot, separators=(",", ":")),
                ex=ttl_seconds,
            )
        except RedisError as exc:
            current_app.logger.error("Redis GPS save failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Location service temporarily unavailable.") from exc

    def get_location(self, order_id: str) -> dict[str, Any] | None:
        try:
            raw = get_redis().get(location_key(order_id))
        except RedisError as exc:
            current_app.logger.warning("Redis GPS read failed: %s", type(exc).__name__)
            return None
        if not raw:
            return None
        try:
            data = json.loads(raw)
            return data if isinstance(data, dict) else None
        except ValueError:
            return None


location_repository = LocationRepository()
