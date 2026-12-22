
"""Amazon SNS order lifecycle event publisher.

Uses lazy regional SNS client from extensions (default IAM credentials only).
Gracefully skips when SNS_ORDER_EVENTS_TOPIC_ARN is unset (local dev) and never
fails committed DynamoDB order transitions on transient SNS errors.
"""

from __future__ import annotations

import json
from typing import Any

from botocore.exceptions import BotoCoreError, ClientError
from flask import current_app

from app.extensions import get_sns_client


class NotificationRepository:
    """Publishes structured JSON order lifecycle events to Amazon SNS."""

    def publish_order_event(
        self,
        *,
        event_type: str,
        order_id: str,
        restaurant_id: str,
        customer_id: str,
        rider_id: str | None,
        previous_status: str | None,
        status: str,
        timestamp: str,
    ) -> bool:
        topic_arn = (current_app.config.get("SNS_ORDER_EVENTS_TOPIC_ARN") or "").strip()
        if not topic_arn:
            current_app.logger.info(
                "SNS order event skipped (topic ARN not configured): event_type=%s order_id=%s",
                event_type,
                order_id,
            )
            return False

        payload: dict[str, Any] = {
            "channel": "email",
            "event_type": event_type,
            "order_id": order_id,
            "restaurant_id": restaurant_id,
            "customer_id": customer_id,
            "rider_id": rider_id,
            "previous_status": previous_status,
            "status": status,
            "timestamp": timestamp,
        }

        message_attributes = {
            "channel": {"DataType": "String", "StringValue": "email"},
            "event_type": {"DataType": "String", "StringValue": event_type},
            "status": {"DataType": "String", "StringValue": status},
            "restaurant_id": {"DataType": "String", "StringValue": restaurant_id},
        }

        app_name = str(current_app.config.get("APP_NAME") or "QuickBite")
        subject = f"[{app_name}] Order {order_id} — {status}"

        try:
            get_sns_client().publish(
                TopicArn=topic_arn,
                Subject=subject[:100],
                Message=json.dumps(payload, separators=(",", ":")),
                MessageAttributes=message_attributes,
            )
            return True
        except (BotoCoreError, ClientError) as exc:
            current_app.logger.error(
                "SNS publish failed (non-fatal): event_type=%s order_id=%s error=%s",
                event_type,
                order_id,
                type(exc).__name__,
            )
            return False


notification_repository = NotificationRepository()
