"""Pydantic v2 validation schemas for order creation and lifecycle transitions."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, field_validator

ORDER_STATUSES = frozenset(
    {
        "PLACED",
        "CONFIRMED",
        "REJECTED",
        "CANCELLED",
        "PREPARING",
        "READY_FOR_PICKUP",
        "RIDER_ASSIGNED",
        "PICKED_UP",
        "DELIVERED",
    }
)


class DeliveryAddressSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    street: str
    lat: float
    lng: float

    @field_validator("street")
    @classmethod
    def validate_street(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2 or len(cleaned) > 250:
            raise ValueError("street must be between 2 and 250 characters long.")
        return cleaned

    @field_validator("lat")
    @classmethod
    def validate_lat(cls, value: float) -> float:
        if value < -90 or value > 90:
            raise ValueError("lat must be between -90 and 90.")
        return value

    @field_validator("lng")
    @classmethod
    def validate_lng(cls, value: float) -> float:
        if value < -180 or value > 180:
            raise ValueError("lng must be between -180 and 180.")
        return value


class OrderItemInputSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_id: str
    quantity: int

    @field_validator("item_id")
    @classmethod
    def validate_item_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned or len(cleaned) > 64:
            raise ValueError("item_id is required.")
        return cleaned

    @field_validator("quantity")
    @classmethod
    def validate_quantity(cls, value: int) -> int:
        if isinstance(value, bool) or value < 1 or value > 50:
            raise ValueError("quantity must be between 1 and 50.")
        return value


class CreateOrderRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    restaurant_id: str
    payment_method: Literal["COD"] = "COD"
    delivery_address: DeliveryAddressSchema
    items: list[OrderItemInputSchema]

    @field_validator("restaurant_id")
    @classmethod
    def validate_restaurant_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned or len(cleaned) > 64:
            raise ValueError("restaurant_id is required.")
        return cleaned

    @field_validator("payment_method", mode="before")
    @classmethod
    def validate_payment_method(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("payment_method must be 'COD'.")
        normalized = value.strip().upper()
        if normalized != "COD":
            raise ValueError("Only 'COD' payment_method is supported in v1.")
        return normalized

    @field_validator("items")
    @classmethod
    def validate_items(cls, value: list[OrderItemInputSchema]) -> list[OrderItemInputSchema]:
        if not value:
            raise ValueError("At least one item is required.")
        if sum(entry.quantity for entry in value) > 100:
            raise ValueError("Total item quantity per order cannot exceed 100.")
        return value


class UpdateOrderStatusRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: str

    @field_validator("status")
    @classmethod
    def validate_status(cls, value: str) -> str:
        normalized = value.strip().upper()
        if normalized not in ORDER_STATUSES:
            raise ValueError("Unsupported order status.")
        return normalized


class ReviewOrderRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rating: int
    comment: str | None = None

    @field_validator("rating")
    @classmethod
    def validate_rating(cls, value: int) -> int:
        if isinstance(value, bool) or value < 1 or value > 5:
            raise ValueError("rating must be an integer between 1 and 5.")
        return value

    @field_validator("comment")
    @classmethod
    def validate_comment(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if len(cleaned) > 500:
            raise ValueError("comment must be at most 500 characters long.")
        return cleaned or None
