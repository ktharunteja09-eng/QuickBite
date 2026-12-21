"""Pydantic v2 validation schemas for restaurant, menu, and media upload endpoints."""

from __future__ import annotations

from decimal import Decimal, InvalidOperation
from typing import Literal

from pydantic import BaseModel, ConfigDict, field_validator, model_validator

ALLOWED_OPEN_STATES = frozenset({"OPEN", "CLOSED"})
ALLOWED_MIME_TYPES = frozenset({"image/jpeg", "image/png", "image/webp"})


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
    if not cleaned.startswith("menu/") or ".." in cleaned or "\\" in cleaned:
        raise ValueError("Media key must be a valid server-issued key under 'menu/'.")
    return cleaned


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


class UpdateRestaurantRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    cuisine: str | None = None
    avg_prep_mins: int | None = None
    location: LocationSchema | None = None
    is_open: Literal["OPEN", "CLOSED"] | None = None
    cover_image_key: str | None = None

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

    @model_validator(mode="after")
    def require_at_least_one_field(self) -> UpdateRestaurantRequest:
        if not self.model_dump(exclude_unset=True):
            raise ValueError("At least one field must be provided for update.")
        return self


class CreateMenuItemRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    description: str = ""
    price: Decimal
    category: str
    is_veg: bool = True
    is_available: bool = True
    image_key: str | None = None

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
