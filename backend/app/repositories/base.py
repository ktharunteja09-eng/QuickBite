"""Base DynamoDB repository helpers (Decimal serialization and table accessors).

All DynamoDB access in the backend must live inside app/repositories/ using
GetItem, PutItem, UpdateItem, DeleteItem, Query, BatchGetItem, or
TransactWriteItems — never table scans.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any


def to_decimal(value: Any) -> Any:
    """Recursively convert Python float values to Decimal for DynamoDB writes."""
    if isinstance(value, bool):
        return value
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, dict):
        return {k: to_decimal(v) for k, v in value.items()}
    if isinstance(value, list):
        return [to_decimal(v) for v in value]
    return value


def from_decimal(value: Any) -> Any:
    """Recursively convert DynamoDB Decimal values back to int/float for JSON."""
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, dict):
        return {k: from_decimal(v) for k, v in value.items()}
    if isinstance(value, list):
        return [from_decimal(v) for v in value]
    return value
