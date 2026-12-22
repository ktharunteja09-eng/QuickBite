"""Shared route parsing helpers."""

from __future__ import annotations

from flask import request

from app.exceptions import ValidationAppError


def parse_limit(default: int = 20, max_limit: int = 50) -> int:
    raw = request.args.get("limit")
    if raw is None or raw == "":
        return default
    try:
        limit = int(raw)
    except ValueError as exc:
        raise ValidationAppError("limit query parameter must be an integer.") from exc
    if limit < 1 or limit > max_limit:
        raise ValidationAppError(f"limit query parameter must be between 1 and {max_limit}.")
    return limit
