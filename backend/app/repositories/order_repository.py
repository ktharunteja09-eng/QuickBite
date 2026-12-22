"""Repository layer for Orders table operations.

Follows docs/DYNAMODB_SCHEMA.md strictly:
- Zero table scans (GetItem, Query on GSIs, conditional PutItem/UpdateItem only).
- `rider_id` and `rider_name` are omitted on order creation so
  `ConditionExpression="attribute_not_exists(rider_id)"` works atomically.
- Composite `status_created_at` sort key powers `restaurant-orders-index`.
- All float values are converted to Decimal on writes and back on reads.
"""

from __future__ import annotations

from typing import Any

from boto3.dynamodb.conditions import Key
from botocore.exceptions import BotoCoreError, ClientError
from flask import current_app

from app.exceptions import ConflictError, ServiceUnavailableError
from app.extensions import get_orders_table
from app.repositories.base import from_decimal, to_decimal
from app.repositories.restaurant_repository import decode_cursor, encode_cursor


class OrderRepository:
    """Data access methods for the Orders DynamoDB table."""

    def create_order(self, order: dict[str, Any]) -> dict[str, Any]:
        # Strictly enforce omitting unassigned rider attributes.
        if order.get("rider_id") is None:
            order = {k: v for k, v in order.items() if k not in {"rider_id", "rider_name"}}

        record = to_decimal(order)
        try:
            get_orders_table().put_item(
                Item=record,
                ConditionExpression="attribute_not_exists(order_id)",
            )
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                raise ConflictError("Order already exists.") from exc
            current_app.logger.error("Orders create_order failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc
        except BotoCoreError as exc:
            current_app.logger.error("Orders create_order failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc

        return from_decimal(record)

    def get_by_id(self, order_id: str) -> dict[str, Any] | None:
        try:
            response = get_orders_table().get_item(Key={"order_id": order_id})
        except (BotoCoreError, ClientError) as exc:
            current_app.logger.error("Orders get_by_id failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc

        item = response.get("Item")
        return from_decimal(item) if item else None

    def list_by_customer(
        self,
        customer_id: str,
        *,
        limit: int = 20,
        cursor: str | None = None,
    ) -> tuple[list[dict[str, Any]], str | None]:
        return self._query_index(
            index_name=current_app.config["GSI_ORDERS_CUSTOMER"],
            key_condition=Key("customer_id").eq(customer_id),
            limit=limit,
            cursor=cursor,
            scan_index_forward=False,
        )

    def list_by_restaurant(
        self,
        restaurant_id: str,
        *,
        status: str | None = None,
        limit: int = 20,
        cursor: str | None = None,
    ) -> tuple[list[dict[str, Any]], str | None]:
        key_cond: Any = Key("restaurant_id").eq(restaurant_id)
        if status:
            key_cond = key_cond & Key("status_created_at").begins_with(f"{status}#")
        return self._query_index(
            index_name=current_app.config["GSI_ORDERS_RESTAURANT"],
            key_condition=key_cond,
            limit=limit,
            cursor=cursor,
            scan_index_forward=False,
        )

    def list_by_status(
        self,
        status: str = "READY_FOR_PICKUP",
        *,
        limit: int = 20,
        cursor: str | None = None,
    ) -> tuple[list[dict[str, Any]], str | None]:
        return self._query_index(
            index_name=current_app.config["GSI_ORDERS_STATUS"],
            key_condition=Key("status").eq(status),
            limit=limit,
            cursor=cursor,
            scan_index_forward=False,
        )

    def list_by_rider(
        self,
        rider_id: str,
        *,
        limit: int = 20,
        cursor: str | None = None,
    ) -> tuple[list[dict[str, Any]], str | None]:
        return self._query_index(
            index_name=current_app.config["GSI_ORDERS_RIDER"],
            key_condition=Key("rider_id").eq(rider_id),
            limit=limit,
            cursor=cursor,
            scan_index_forward=False,
        )

    def _query_index(
        self,
        *,
        index_name: str,
        key_condition: Any,
        limit: int,
        cursor: str | None,
        scan_index_forward: bool,
    ) -> tuple[list[dict[str, Any]], str | None]:
        kwargs: dict[str, Any] = {
            "IndexName": index_name,
            "KeyConditionExpression": key_condition,
            "ScanIndexForward": scan_index_forward,
            "Limit": limit,
        }
        start_key = decode_cursor(cursor)
        if start_key is not None:
            kwargs["ExclusiveStartKey"] = start_key

        try:
            response = get_orders_table().query(**kwargs)
        except (BotoCoreError, ClientError) as exc:
            current_app.logger.error("Orders query (%s) failed: %s", index_name, type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc

        items = [from_decimal(item) for item in (response.get("Items") or [])]
        next_cursor = encode_cursor(response.get("LastEvaluatedKey"))
        return items, next_cursor

    def transition_status(
        self,
        *,
        order_id: str,
        expected_status: str,
        next_status: str,
        created_at: str,
        updated_at: str,
        require_owner_id: str | None = None,
        require_customer_id: str | None = None,
        require_rider_id: str | None = None,
        claim_rider_id: str | None = None,
        claim_rider_name: str | None = None,
    ) -> dict[str, Any]:
        """Atomically advance an order status using DynamoDB ConditionExpression."""
        set_clauses = [
            "#st = :next_status",
            "status_created_at = :next_sca",
            "updated_at = :updated_at",
        ]
        cond_clauses = ["#st = :expected_status"]
        names: dict[str, str] = {"#st": "status"}
        values: dict[str, Any] = {
            ":expected_status": expected_status,
            ":next_status": next_status,
            ":next_sca": f"{next_status}#{created_at}",
            ":updated_at": updated_at,
        }

        if claim_rider_id is not None:
            cond_clauses.append("attribute_not_exists(rider_id)")
            set_clauses.append("rider_id = :claim_rider_id")
            values[":claim_rider_id"] = claim_rider_id
            if claim_rider_name is not None:
                set_clauses.append("rider_name = :claim_rider_name")
                values[":claim_rider_name"] = claim_rider_name

        if require_owner_id is not None:
            cond_clauses.append("owner_id = :req_owner_id")
            values[":req_owner_id"] = require_owner_id

        if require_customer_id is not None:
            cond_clauses.append("customer_id = :req_customer_id")
            values[":req_customer_id"] = require_customer_id

        if require_rider_id is not None:
            cond_clauses.append("rider_id = :req_rider_id")
            values[":req_rider_id"] = require_rider_id

        try:
            response = get_orders_table().update_item(
                Key={"order_id": order_id},
                UpdateExpression="SET " + ", ".join(set_clauses),
                ConditionExpression=" AND ".join(cond_clauses),
                ExpressionAttributeNames=names,
                ExpressionAttributeValues=to_decimal(values),
                ReturnValues="ALL_NEW",
            )
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                raise ConflictError(
                    "Order state changed concurrently or transition is no longer valid."
                ) from exc
            current_app.logger.error("Orders transition_status failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc
        except BotoCoreError as exc:
            current_app.logger.error("Orders transition_status failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc

        return from_decimal(response["Attributes"])

    def submit_review(
        self,
        *,
        order_id: str,
        customer_id: str,
        rating: int,
        comment: str | None,
        reviewed_at: str,
    ) -> dict[str, Any]:
        """Conditionally record a single review per DELIVERED order (409 on duplicate)."""
        set_clauses = [
            "review_rating = :rating",
            "reviewed_at = :reviewed_at",
            "updated_at = :reviewed_at",
        ]
        values: dict[str, Any] = {
            ":delivered": "DELIVERED",
            ":cid": customer_id,
            ":rating": rating,
            ":reviewed_at": reviewed_at,
        }
        if comment:
            set_clauses.append("review_comment = :comment")
            values[":comment"] = comment

        try:
            response = get_orders_table().update_item(
                Key={"order_id": order_id},
                UpdateExpression="SET " + ", ".join(set_clauses),
                ConditionExpression=(
                    "#st = :delivered AND customer_id = :cid AND attribute_not_exists(reviewed_at)"
                ),
                ExpressionAttributeNames={"#st": "status"},
                ExpressionAttributeValues=to_decimal(values),
                ReturnValues="ALL_NEW",
            )
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                raise ConflictError(
                    "Order cannot be reviewed (must be DELIVERED and reviewed only once)."
                ) from exc
            current_app.logger.error("Orders submit_review failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc
        except BotoCoreError as exc:
            current_app.logger.error("Orders submit_review failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Database temporarily unavailable.") from exc

        return from_decimal(response["Attributes"])


order_repository = OrderRepository()
