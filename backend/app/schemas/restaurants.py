"""Pydantic v2 validation schemas for restaurant, menu, and media upload endpoints."""

from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation
from typing import Literal

from flask import current_app
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

ALLOWED_OPEN_STATES = frozenset({"OPEN", "CLOSED"})
ALLOWED_MIME_TYPES = frozenset({"image/jpeg", "image/png", "image/webp"})
_HHMM_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
_ITEM_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{3,64}$")


def _validate_item_id(value: str | None) -> str | None:
    if value is None or value == "":
        return None
    cleaned = value.strip()
    if not _ITEM_ID_RE.match(cleaned):
        raise ValueError(
            "item_id must be 3-64 characters containing only letters, numbers, '-' or '_'."
        )
    return cleaned


def _validate_tags(value: object) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, list):
        raise ValueError("tags must be a list of strings.")
    if len(value) > 20:
        raise ValueError("tags may contain at most 20 items.")
    cleaned: list[str] = []
    seen: set[str] = set()
    for entry in value:
        if not isinstance(entry, str):
            raise ValueError("Each tag must be a string.")
        tag = entry.strip()
        if not tag or len(tag) > 40:
            raise ValueError("Each tag must be between 1 and 40 characters long.")
        key = tag.lower()
        if key not in seen:
            seen.add(key)
            cleaned.append(tag)
    return cleaned


def _validate_non_negative_decimal(value: object, *, label: str, max_val: str) -> Decimal:
    if isinstance(value, bool) or value is None:
        raise ValueError(f"{label} must be a non-negative number.")
    try:
        dec = Decimal(str(value))
    except (InvalidOperation, ValueError) as exc:
        raise ValueError(f"{label} must be a valid decimal number.") from exc
    if not dec.is_finite() or dec < 0 or dec > Decimal(max_val):
        raise ValueError(f"{label} must be between 0 and {max_val}.")
    return dec


def _validate_positive_decimal(value: object, *, label: str, max_val: str) -> Decimal:
    dec = _validate_non_negative_decimal(value, label=label, max_val=max_val)
    if dec <= 0:
        raise ValueError(f"{label} must be greater than 0.")
    return dec


def _validate_hhmm(value: str | None, *, label: str) -> str | None:
    if value is None or value == "":
        return None
    cleaned = value.strip()
    if not _HHMM_RE.match(cleaned):
        raise ValueError(f"{label} must be in 24-hour HH:MM format.")
    return cleaned


def _validate_price(value: object) -> Decimal:
    if isinstance(value, bool) or value is None:
        raise ValueError("Price must be a positive number.")
    try:
        dec = Decimal(str(value))
    except (InvalidOperation, ValueError) as exc:
        raise ValueError("Price must be a valid decimal number.") from exc
    if not dec.is_finite():
        raise ValueError("Price must be finite.")
    if dec <= 0 or dec > Decimal("100000"):
        raise ValueError("Price must be greater than 0 and at most 100000.")
    if dec.as_tuple().exponent < -2:
        raise ValueError("Price may have at most 2 decimal places.")
    return dec


def _validate_media_key(value: str | None) -> str | None:
    if value is None or value == "":
        return None
    cleaned = value.strip()
    if ".." in cleaned or "\\" in cleaned:
        raise ValueError("Media key contains invalid path characters.")
    if cleaned.startswith("menu/"):
        return cleaned
    # Allow /images/ pass-through strictly in APP_ENV=development.
    try:
        in_dev = current_app.config.get("APP_ENV") == "development"
    except RuntimeError:
        in_dev = False
    if in_dev and (
        cleaned.startswith("/images/")
        or cleaned.startswith("/api/v1/restaurants/dev-media/")
    ):
        return cleaned
    raise ValueError("Media key must be a valid server-issued key under 'menu/'.")


class LocationSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    address: str
    lat: float
    lng: float

    @field_validator("address")
    @classmethod
    def validate_address(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2 or len(cleaned) > 200:
            raise ValueError("Address must be between 2 and 200 characters long.")
        return cleaned

    @field_validator("lat")
    @classmethod
    def validate_lat(cls, value: float) -> float:
        if value < -90 or value > 90:
            raise ValueError("Latitude must be between -90 and 90.")
        return value

    @field_validator("lng")
    @classmethod
    def validate_lng(cls, value: float) -> float:
        if value < -180 or value > 180:
            raise ValueError("Longitude must be between -180 and 180.")
        return value


class CreateRestaurantRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    cuisine: str
    avg_prep_mins: int = 20
    location: LocationSchema
    is_open: Literal["OPEN", "CLOSED"] = "OPEN"
    cover_image_key: str | None = None
    delivery_radius_km: Decimal = Decimal("10")
    packing_fee: Decimal = Decimal("0")
    free_delivery_within_km: Decimal = Decimal("0")
    free_item_threshold: Decimal | None = None
    free_item_name: str | None = None
    opens_at: str | None = None
    closes_at: str | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2 or len(cleaned) > 120:
            raise ValueError("Name must be between 2 and 120 characters long.")
        return cleaned

    @field_validator("cuisine")
    @classmethod
    def validate_cuisine(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2 or len(cleaned) > 120:
            raise ValueError("Cuisine must be between 2 and 120 characters long.")
        return cleaned

    @field_validator("avg_prep_mins")
    @classmethod
    def validate_prep(cls, value: int) -> int:
        if isinstance(value, bool) or value < 5 or value > 180:
            raise ValueError("avg_prep_mins must be between 5 and 180.")
        return value

    @field_validator("is_open", mode="before")
    @classmethod
    def validate_is_open(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("is_open must be 'OPEN' or 'CLOSED'.")
        normalized = value.strip().upper()
        if normalized not in ALLOWED_OPEN_STATES:
            raise ValueError("is_open must be 'OPEN' or 'CLOSED'.")
        return normalized

    @field_validator("cover_image_key")
    @classmethod
    def validate_cover_image_key(cls, value: str | None) -> str | None:
        return _validate_media_key(value)

    @field_validator("delivery_radius_km", mode="before")
    @classmethod
    def validate_radius_create(cls, value: object) -> Decimal:
        return _validate_positive_decimal(value, label="delivery_radius_km", max_val="100")

    @field_validator("packing_fee", mode="before")
    @classmethod
    def validate_packing_fee_create(cls, value: object) -> Decimal:
        return _validate_non_negative_decimal(value, label="packing_fee", max_val="500")

    @field_validator("free_delivery_within_km", mode="before")
    @classmethod
    def validate_free_delivery_create(cls, value: object) -> Decimal:
        return _validate_non_negative_decimal(
            value, label="free_delivery_within_km", max_val="50"
        )

    @field_validator("free_item_threshold", mode="before")
    @classmethod
    def validate_free_item_threshold_create(cls, value: object) -> Decimal | None:
        if value is None or value == "":
            return None
        return _validate_non_negative_decimal(
            value, label="free_item_threshold", max_val="100000"
        )

    @field_validator("free_item_name")
    @classmethod
    def validate_free_item_name_create(cls, value: str | None) -> str | None:
        if value is None or value.strip() == "":
            return None
        cleaned = value.strip()
        if len(cleaned) > 120:
            raise ValueError("free_item_name must be at most 120 characters long.")
        return cleaned

    @field_validator("opens_at")
    @classmethod
    def validate_opens_at_create(cls, value: str | None) -> str | None:
        return _validate_hhmm(value, label="opens_at")

    @field_validator("closes_at")
    @classmethod
    def validate_closes_at_create(cls, value: str | None) -> str | None:
        return _validate_hhmm(value, label="closes_at")


class UpdateRestaurantRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    cuisine: str | None = None
    avg_prep_mins: int | None = None
    location: LocationSchema | None = None
    is_open: Literal["OPEN", "CLOSED"] | None = None
    cover_image_key: str | None = None
    delivery_radius_km: Decimal | None = None
    packing_fee: Decimal | None = None
    free_delivery_within_km: Decimal | None = None
    free_item_threshold: Decimal | None = None
    free_item_name: str | None = None
    opens_at: str | None = None
    closes_at: str | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if len(cleaned) < 2 or len(cleaned) > 120:
            raise ValueError("Name must be between 2 and 120 characters long.")
        return cleaned

    @field_validator("cuisine")
    @classmethod
    def validate_cuisine(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if len(cleaned) < 2 or len(cleaned) > 120:
            raise ValueError("Cuisine must be between 2 and 120 characters long.")
        return cleaned

    @field_validator("avg_prep_mins")
    @classmethod
    def validate_prep(cls, value: int | None) -> int | None:
        if value is None:
            return None
        if isinstance(value, bool) or value < 5 or value > 180:
            raise ValueError("avg_prep_mins must be between 5 and 180.")
        return value

    @field_validator("is_open", mode="before")
    @classmethod
    def validate_is_open(cls, value: object) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("is_open must be 'OPEN' or 'CLOSED'.")
        normalized = value.strip().upper()
        if normalized not in ALLOWED_OPEN_STATES:
            raise ValueError("is_open must be 'OPEN' or 'CLOSED'.")
        return normalized

    @field_validator("cover_image_key")
    @classmethod
    def validate_cover_image_key(cls, value: str | None) -> str | None:
        return _validate_media_key(value)

    @field_validator("delivery_radius_km", mode="before")
    @classmethod
    def validate_radius_update(cls, value: object) -> Decimal | None:
        if value is None or value == "":
            return None
        return _validate_positive_decimal(value, label="delivery_radius_km", max_val="100")

    @field_validator("packing_fee", mode="before")
    @classmethod
    def validate_packing_fee_update(cls, value: object) -> Decimal | None:
        if value is None or value == "":
            return None
        return _validate_non_negative_decimal(value, label="packing_fee", max_val="500")

    @field_validator("free_delivery_within_km", mode="before")
    @classmethod
    def validate_free_delivery_update(cls, value: object) -> Decimal | None:
        if value is None or value == "":
            return None
        return _validate_non_negative_decimal(
            value, label="free_delivery_within_km", max_val="50"
        )

    @field_validator("free_item_threshold", mode="before")
    @classmethod
    def validate_free_item_threshold_update(cls, value: object) -> Decimal | None:
        if value is None or value == "":
            return None
        return _validate_non_negative_decimal(
            value, label="free_item_threshold", max_val="100000"
        )

    @field_validator("free_item_name")
    @classmethod
    def validate_free_item_name_update(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if len(cleaned) > 120:
            raise ValueError("free_item_name must be at most 120 characters long.")
        return cleaned

    @field_validator("opens_at")
    @classmethod
    def validate_opens_at_update(cls, value: str | None) -> str | None:
        return _validate_hhmm(value, label="opens_at")

    @field_validator("closes_at")
    @classmethod
    def validate_closes_at_update(cls, value: str | None) -> str | None:
        return _validate_hhmm(value, label="closes_at")

    @model_validator(mode="after")
    def require_at_least_one_field(self) -> UpdateRestaurantRequest:
        if not self.model_dump(exclude_unset=True):
            raise ValueError("At least one field must be provided for update.")
        return self


class CreateMenuItemRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_id: str | None = None
    name: str
    description: str = ""
    price: Decimal
    category: str
    is_veg: bool = True
    is_available: bool = True
    tags: list[str] = Field(default_factory=list)
    image_key: str | None = None

    @field_validator("item_id")
    @classmethod
    def validate_item_id(cls, value: str | None) -> str | None:
        return _validate_item_id(value)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2 or len(cleaned) > 120:
            raise ValueError("Name must be between 2 and 120 characters long.")
        return cleaned

    @field_validator("description")
    @classmethod
    def validate_description(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) > 500:
            raise ValueError("Description must be at most 500 characters long.")
        return cleaned

    @field_validator("price", mode="before")
    @classmethod
    def validate_price(cls, value: object) -> Decimal:
        return _validate_price(value)

    @field_validator("category")
    @classmethod
    def validate_category(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2 or len(cleaned) > 60:
            raise ValueError("Category must be between 2 and 60 characters long.")
        return cleaned

    @field_validator("tags", mode="before")
    @classmethod
    def validate_tags(cls, value: object) -> list[str]:
        return _validate_tags(value)

    @field_validator("image_key")
    @classmethod
    def validate_image_key(cls, value: str | None) -> str | None:
        return _validate_media_key(value)


class UpdateMenuItemRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    description: str | None = None
    price: Decimal | None = None
    category: str | None = None
    is_veg: bool | None = None
    is_available: bool | None = None
    tags: list[str] | None = None
    image_key: str | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if len(cleaned) < 2 or len(cleaned) > 120:
            raise ValueError("Name must be between 2 and 120 characters long.")
        return cleaned

    @field_validator("description")
    @classmethod
    def validate_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if len(cleaned) > 500:
            raise ValueError("Description must be at most 500 characters long.")
        return cleaned

    @field_validator("price", mode="before")
    @classmethod
    def validate_price(cls, value: object) -> Decimal | None:
        if value is None:
            return None
        return _validate_price(value)

    @field_validator("category")
    @classmethod
    def validate_category(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if len(cleaned) < 2 or len(cleaned) > 60:
            raise ValueError("Category must be between 2 and 60 characters long.")
        return cleaned

    @field_validator("tags", mode="before")
    @classmethod
    def validate_tags(cls, value: object) -> list[str] | None:
        if value is None:
            return None
        return _validate_tags(value)

    @field_validator("image_key")
    @classmethod
    def validate_image_key(cls, value: str | None) -> str | None:
        return _validate_media_key(value)

    @model_validator(mode="after")
    def require_at_least_one_field(self) -> UpdateMenuItemRequest:
        if not self.model_dump(exclude_unset=True):
            raise ValueError("At least one field must be provided for update.")
        return self


class UploadUrlRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content_type: str
    file_size: int | None = None

    @field_validator("content_type")
    @classmethod
    def validate_content_type(cls, value: str) -> str:
        normalized = value.strip().lower()
        if normalized not in ALLOWED_MIME_TYPES:
            raise ValueError(
                "Unsupported content_type. Allowed: image/jpeg, image/png, image/webp."
            )
        return normalized

    @field_validator("file_size")
    @classmethod
    def validate_file_size(cls, value: int | None) -> int | None:
        if value is None:
            return None
        if isinstance(value, bool) or value < 1:
            raise ValueError("file_size must be a positive integer.")
        return value
