"""Pydantic v2 validation schemas for authentication endpoints."""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, field_validator

ALLOWED_SELF_REGISTER_ROLES = frozenset({"CUSTOMER", "RESTAURANT", "RIDER"})
UserRole = Literal["CUSTOMER", "RESTAURANT", "RIDER"]

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PHONE_RE = re.compile(r"^\+?[0-9][0-9\s\-]{6,19}$")


class RegisterRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str
    password: str
    full_name: str
    role: UserRole = "CUSTOMER"
    phone: str | None = None

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not normalized or len(normalized) > 254 or not _EMAIL_RE.match(normalized):
            raise ValueError("Please provide a valid email address.")
        return normalized

    @field_validator("password")
    @classmethod
    def validate_password(cls, value: str) -> str:
        if len(value) < 8 or len(value) > 128:
            raise ValueError("Password must be between 8 and 128 characters long.")
        if not any(ch.isalpha() for ch in value) or not any(ch.isdigit() for ch in value):
            raise ValueError("Password must contain at least one letter and one number.")
        return value

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2 or len(cleaned) > 100:
            raise ValueError("Full name must be between 2 and 100 characters long.")
        return cleaned

    @field_validator("role", mode="before")
    @classmethod
    def validate_role(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("Role must be one of CUSTOMER, RESTAURANT, or RIDER.")
        normalized = value.strip().upper()
        if normalized not in ALLOWED_SELF_REGISTER_ROLES:
            raise ValueError("Role must be one of CUSTOMER, RESTAURANT, or RIDER.")
        return normalized

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return None
        cleaned = value.strip()
        if not _PHONE_RE.match(cleaned):
            raise ValueError("Please provide a valid phone number.")
        return cleaned


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str
    password: str

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not normalized or not _EMAIL_RE.match(normalized):
            raise ValueError("Please provide a valid email address.")
        return normalized

    @field_validator("password")
    @classmethod
    def validate_password(cls, value: str) -> str:
        if not value:
            raise ValueError("Password is required.")
        return value


class RefreshRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    refresh_token: str

    @field_validator("refresh_token")
    @classmethod
    def validate_token(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("refresh_token is required.")
        return cleaned


class LogoutRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    refresh_token: str | None = None
