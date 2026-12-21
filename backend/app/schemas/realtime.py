"""Pydantic v2 validation schemas for live rider GPS updates."""

from __future__ import annotations

import math

from pydantic import BaseModel, ConfigDict, field_validator


def _check_finite(value: float, label: str) -> float:
    if isinstance(value, bool) or not math.isfinite(value):
        raise ValueError(f"{label} must be a finite number.")
    return value


class RiderLocationUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lat: float
    lng: float
    heading: float | None = None
    speed_kmh: float | None = None

    @field_validator("lat")
    @classmethod
    def validate_lat(cls, value: float) -> float:
        value = _check_finite(value, "lat")
        if value < -90 or value > 90:
            raise ValueError("lat must be between -90 and 90.")
        return value

    @field_validator("lng")
    @classmethod
    def validate_lng(cls, value: float) -> float:
        value = _check_finite(value, "lng")
        if value < -180 or value > 180:
            raise ValueError("lng must be between -180 and 180.")
        return value

    @field_validator("heading")
    @classmethod
    def validate_heading(cls, value: float | None) -> float | None:
        if value is None:
            return None
        value = _check_finite(value, "heading")
        if value < 0 or value > 360:
            raise ValueError("heading must be between 0 and 360.")
        return value

    @field_validator("speed_kmh")
    @classmethod
    def validate_speed(cls, value: float | None) -> float | None:
        if value is None:
            return None
        value = _check_finite(value, "speed_kmh")
        if value < 0 or value > 200:
            raise ValueError("speed_kmh must be between 0 and 200.")
        return value


class SocketLocationUpdateRequest(RiderLocationUpdateRequest):
    order_id: str

    @field_validator("order_id")
    @classmethod
    def validate_order_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned or len(cleaned) > 64:
            raise ValueError("order_id is required.")
        return cleaned
