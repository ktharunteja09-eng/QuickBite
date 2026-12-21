"""Repository layer for Users table operations.

Follows docs/DYNAMODB_SCHEMA.md strictly:
- Zero table scans (GetItem, Query on `email-index`, TransactWriteItems only).
- Atomic email uniqueness using lock item `EMAIL#<lowercased_email>`.
- Never exposes `password_hash` in sanitized API payloads.
"""

from __future__ import annotations

from typing import Any

from boto3.dynamodb.conditions import Key
from boto3.dynamodb.types import TypeSerializer
from botocore.exceptions import BotoCoreError, ClientError
from flask import current_app

from app.exceptions import DuplicateEmailError, ServiceUnavailableError
from app.extensions import get_dynamodb_client, get_users_table
from app.repositories.base import from_decimal, to_decimal

EMAIL_LOCK_PREFIX = "EMAIL#"

_PUBLIC_USER_FIELDS = (
    "user_id",
    "email",
    "full_name",
    "phone",
    "role",
    "is_active",
    "created_at",
)


def normalize_email(email: str) -> str:
    return email.strip().lower()


def sanitize_user(user: dict[str, Any]) -> dict[str, Any]:
    """Return a safe public user dict with `password_hash` strictly omitted."""
    cleaned = from_decimal(user)
    return {field: cleaned[field] for field in _PUBLIC_USER_FIELDS if field in cleaned}


class UserRepository:
    """Data access methods for the Users DynamoDB table."""

    def get_by_id(self, user_id: str) -> dict[str, Any] | None:
        if not user_id or user_id.startswith(EMAIL_LOCK_PREFIX):
            return None
        try:
            response = get_users_table().get_item(Key={"user_id": user_id})
        except (BotoCoreError, ClientError) as exc:
            current_app.logger.error("Users get_by_id failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc

        item = response.get("Item")
        if not item or str(item.get("user_id", "")).startswith(EMAIL_LOCK_PREFIX):
            return None
        return from_decimal(item)

    def get_by_email(self, email: str) -> dict[str, Any] | None:
        normalized = normalize_email(email)
        index_name = current_app.config["GSI_USERS_EMAIL"]
        try:
            response = get_users_table().query(
                IndexName=index_name,
                KeyConditionExpression=Key("email").eq(normalized),
                Limit=1,
            )
        except (BotoCoreError, ClientError) as exc:
            current_app.logger.error("Users get_by_email failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc

        items = response.get("Items") or []
        return from_decimal(items[0]) if items else None

    def create_user(self, user: dict[str, Any]) -> dict[str, Any]:
        """Atomically create an email uniqueness lock item and user profile."""
        table_name = current_app.config["USERS_TABLE"]
        normalized_email = normalize_email(str(user["email"]))
        user_item = to_decimal({**user, "email": normalized_email})
        lock_item = {"user_id": f"{EMAIL_LOCK_PREFIX}{normalized_email}"}

        serializer = TypeSerializer()
        try:
            get_dynamodb_client().transact_write_items(
                TransactItems=[
                    {
                        "Put": {
                            "TableName": table_name,
                            "Item": {k: serializer.serialize(v) for k, v in lock_item.items()},
                            "ConditionExpression": "attribute_not_exists(user_id)",
                        }
                    },
                    {
                        "Put": {
                            "TableName": table_name,
                            "Item": {k: serializer.serialize(v) for k, v in user_item.items()},
                            "ConditionExpression": "attribute_not_exists(user_id)",
                        }
                    },
                ]
            )
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "")
            if code == "TransactionCanceledException":
                reasons = exc.response.get("CancellationReasons") or []
                if any(r.get("Code") == "ConditionalCheckFailed" for r in reasons):
                    raise DuplicateEmailError() from exc
            current_app.logger.error("Users create_user failed: %s", code or type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc
        except BotoCoreError as exc:
            current_app.logger.error("Users create_user failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc

        return from_decimal(user_item)


user_repository = UserRepository()
