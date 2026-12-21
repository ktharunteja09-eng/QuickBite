"""Repository layer for Restaurants & Menu Items table operations.

Follows docs/DYNAMODB_SCHEMA.md strictly:
- Zero table scans (GetItem, Query on base table or GSIs, conditional writes only).
- Single-table composite key: PK=`restaurant_id`, SK=`entity_key` (`META` | `ITEM#<id>`).
- Converts all floats to Decimal before writes and Decimal back to int/float on reads.
"""

from __future__ import annotations

import base64
import binascii
import json
from typing import Any

from boto3.dynamodb.conditions import Key
from botocore.exceptions import BotoCoreError, ClientError
from flask import current_app

from app.exceptions import (
    ConflictError,
    NotFoundError,
    ServiceUnavailableError,
    ValidationAppError,
)
from app.extensions import get_restaurants_table
from app.repositories.base import from_decimal, to_decimal

META_ENTITY_KEY = "META"
ITEM_KEY_PREFIX = "ITEM#"


def encode_cursor(last_evaluated_key: dict[str, Any] | None) -> str | None:
    if not last_evaluated_key:
        return None
    raw = json.dumps(from_decimal(last_evaluated_key), separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def decode_cursor(cursor: str | None) -> dict[str, Any] | None:
    if not cursor:
        return None
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        decoded = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
        if not isinstance(decoded, dict):
            raise ValueError("Cursor payload must be an object.")
        return to_decimal(decoded)
    except (ValueError, binascii.Error, UnicodeDecodeError) as exc:
        raise ValidationAppError("Invalid pagination cursor.") from exc


def _build_update_expression(updates: dict[str, Any]) -> tuple[str, dict[str, str], dict[str, Any]]:
    names: dict[str, str] = {}
    values: dict[str, Any] = {}
    clauses: list[str] = []

    for idx, (field, raw_val) in enumerate(updates.items()):
        name_token = f"#f{idx}"
        val_token = f":v{idx}"
        names[name_token] = field
        values[val_token] = to_decimal(raw_val)
        clauses.append(f"{name_token} = {val_token}")

    return "SET " + ", ".join(clauses), names, values


class RestaurantRepository:
    """Data access methods for the Restaurants DynamoDB table."""

    def list_by_status(
        self,
        is_open: str = "OPEN",
        *,
        limit: int = 20,
        cursor: str | None = None,
    ) -> tuple[list[dict[str, Any]], str | None]:
        """Query `status-rating-index` sorted by rating descending."""
        index_name = current_app.config["GSI_RESTAURANTS_STATUS_RATING"]
        kwargs: dict[str, Any] = {
            "IndexName": index_name,
            "KeyConditionExpression": Key("is_open").eq(is_open),
            "ScanIndexForward": False,
            "Limit": limit,
        }
        start_key = decode_cursor(cursor)
        if start_key is not None:
            kwargs["ExclusiveStartKey"] = start_key

        try:
            response = get_restaurants_table().query(**kwargs)
        except (BotoCoreError, ClientError) as exc:
            current_app.logger.error("Restaurants list_by_status failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc

        items = [from_decimal(item) for item in (response.get("Items") or [])]
        next_cursor = encode_cursor(response.get("LastEvaluatedKey"))
        return items, next_cursor

    def list_by_owner(
        self,
        owner_id: str,
        *,
        limit: int = 50,
        cursor: str | None = None,
    ) -> tuple[list[dict[str, Any]], str | None]:
        """Query `owner-index` for all restaurants owned by a user."""
        index_name = current_app.config["GSI_RESTAURANTS_OWNER"]
        kwargs: dict[str, Any] = {
            "IndexName": index_name,
            "KeyConditionExpression": Key("owner_id").eq(owner_id),
            "Limit": limit,
        }
        start_key = decode_cursor(cursor)
        if start_key is not None:
            kwargs["ExclusiveStartKey"] = start_key

        try:
            response = get_restaurants_table().query(**kwargs)
        except (BotoCoreError, ClientError) as exc:
            current_app.logger.error("Restaurants list_by_owner failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc

        items = [from_decimal(item) for item in (response.get("Items") or [])]
        next_cursor = encode_cursor(response.get("LastEvaluatedKey"))
        return items, next_cursor

    def get_restaurant_meta(self, restaurant_id: str) -> dict[str, Any] | None:
        try:
            response = get_restaurants_table().get_item(
                Key={"restaurant_id": restaurant_id, "entity_key": META_ENTITY_KEY}
            )
        except (BotoCoreError, ClientError) as exc:
            current_app.logger.error("Restaurants get_meta failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc

        item = response.get("Item")
        return from_decimal(item) if item else None

    def get_restaurant_with_menu(
        self, restaurant_id: str
    ) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
        """Single-partition Query returning restaurant META and all ITEM# records."""
        meta: dict[str, Any] | None = None
        menu_items: list[dict[str, Any]] = []
        table = get_restaurants_table()

        kwargs: dict[str, Any] = {
            "KeyConditionExpression": Key("restaurant_id").eq(restaurant_id),
        }

        try:
            while True:
                response = table.query(**kwargs)
                for raw in response.get("Items") or []:
                    entity_key = str(raw.get("entity_key", ""))
                    if entity_key == META_ENTITY_KEY:
                        meta = from_decimal(raw)
                    elif entity_key.startswith(ITEM_KEY_PREFIX):
                        menu_items.append(from_decimal(raw))

                lek = response.get("LastEvaluatedKey")
                if not lek:
                    break
                kwargs["ExclusiveStartKey"] = lek
        except (BotoCoreError, ClientError) as exc:
            current_app.logger.error("Restaurants get_with_menu failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc

        return meta, menu_items

    def create_restaurant(self, meta: dict[str, Any]) -> dict[str, Any]:
        record = to_decimal({**meta, "entity_key": META_ENTITY_KEY})
        try:
            get_restaurants_table().put_item(
                Item=record,
                ConditionExpression=(
                    "attribute_not_exists(restaurant_id) AND attribute_not_exists(entity_key)"
                ),
            )
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                raise ConflictError("Restaurant already exists.") from exc
            current_app.logger.error("Restaurants create failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc
        except BotoCoreError as exc:
            current_app.logger.error("Restaurants create failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc

        return from_decimal(record)

    def update_restaurant(self, restaurant_id: str, updates: dict[str, Any]) -> dict[str, Any]:
        expr, names, values = _build_update_expression(updates)
        try:
            response = get_restaurants_table().update_item(
                Key={"restaurant_id": restaurant_id, "entity_key": META_ENTITY_KEY},
                UpdateExpression=expr,
                ExpressionAttributeNames=names,
                ExpressionAttributeValues=values,
                ConditionExpression=(
                    "attribute_exists(restaurant_id) AND attribute_exists(entity_key)"
                ),
                ReturnValues="ALL_NEW",
            )
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                raise NotFoundError("Restaurant not found.") from exc
            current_app.logger.error("Restaurants update failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc
        except BotoCoreError as exc:
            current_app.logger.error("Restaurants update failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc

        return from_decimal(response["Attributes"])

    def create_menu_item(self, restaurant_id: str, item: dict[str, Any]) -> dict[str, Any]:
        item_id = str(item["item_id"])
        record = to_decimal(
            {
                **item,
                "restaurant_id": restaurant_id,
                "entity_key": f"{ITEM_KEY_PREFIX}{item_id}",
            }
        )
        try:
            get_restaurants_table().put_item(
                Item=record,
                ConditionExpression=(
                    "attribute_not_exists(restaurant_id) AND attribute_not_exists(entity_key)"
                ),
            )
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                raise ConflictError("Menu item already exists.") from exc
            current_app.logger.error("Menu item create failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc
        except BotoCoreError as exc:
            current_app.logger.error("Menu item create failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc

        return from_decimal(record)

    def update_menu_item(
        self, restaurant_id: str, item_id: str, updates: dict[str, Any]
    ) -> dict[str, Any]:
        expr, names, values = _build_update_expression(updates)
        try:
            response = get_restaurants_table().update_item(
                Key={
                    "restaurant_id": restaurant_id,
                    "entity_key": f"{ITEM_KEY_PREFIX}{item_id}",
                },
                UpdateExpression=expr,
                ExpressionAttributeNames=names,
                ExpressionAttributeValues=values,
                ConditionExpression=(
                    "attribute_exists(restaurant_id) AND attribute_exists(entity_key)"
                ),
                ReturnValues="ALL_NEW",
            )
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                raise NotFoundError("Menu item not found.") from exc
            current_app.logger.error("Menu item update failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc
        except BotoCoreError as exc:
            current_app.logger.error("Menu item update failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc

        return from_decimal(response["Attributes"])

    def delete_menu_item(self, restaurant_id: str, item_id: str) -> None:
        try:
            get_restaurants_table().delete_item(
                Key={
                    "restaurant_id": restaurant_id,
                    "entity_key": f"{ITEM_KEY_PREFIX}{item_id}",
                },
                ConditionExpression=(
                    "attribute_exists(restaurant_id) AND attribute_exists(entity_key)"
                ),
            )
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                raise NotFoundError("Menu item not found.") from exc
            current_app.logger.error("Menu item delete failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc
        except BotoCoreError as exc:
            current_app.logger.error("Menu item delete failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc


restaurant_repository = RestaurantRepository()
