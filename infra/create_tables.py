#!/usr/bin/env python3
"""Idempotent DynamoDB table & GSI provisioning script.

Schemas match docs/DYNAMODB_SCHEMA.md strictly. Table names are derived from
RESOURCE_PREFIX (default: "quickbite") with optional per-table env overrides.

Usage:
    python infra/create_tables.py
    python infra/create_tables.py --endpoint-url http://localhost:8000 --prefix quickbite
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import boto3
from botocore.exceptions import ClientError

try:
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=False)
except ImportError:
    pass


def resolve_endpoint_url(cli_endpoint: str | None) -> str | None:
    """Resolve DynamoDB endpoint for host execution.

    CLI --endpoint-url always wins. Rejects the container-only hostname
    `dynamodb-local` so host runs never fail with confusing DNS errors.
    """
    endpoint = (
        cli_endpoint
        or os.getenv("DYNAMODB_ENDPOINT_URL_HOST")
        or os.getenv("DYNAMODB_ENDPOINT_URL")
        or None
    )
    if endpoint:
        parsed = urlparse(endpoint)
        if parsed.hostname == "dynamodb-local":
            raise ValueError(
                "Refusing container-only hostname 'dynamodb-local' from a host script. "
                "Pass --endpoint-url http://127.0.0.1:8000 (or set DYNAMODB_ENDPOINT_URL_HOST=http://127.0.0.1:8000)."
            )
    return endpoint


def build_table_definitions(prefix: str) -> list[dict[str, Any]]:
    """Return DynamoDB CreateTable specs matching docs/DYNAMODB_SCHEMA.md."""
    users_table = os.getenv("DYNAMODB_USERS_TABLE") or f"{prefix}-users"
    restaurants_table = os.getenv("DYNAMODB_RESTAURANTS_TABLE") or f"{prefix}-restaurants"
    orders_table = os.getenv("DYNAMODB_ORDERS_TABLE") or f"{prefix}-orders"

    return [
        # Table 1: Users (+ email-index)
        {
            "TableName": users_table,
            "BillingMode": "PAY_PER_REQUEST",
            "AttributeDefinitions": [
                {"AttributeName": "user_id", "AttributeType": "S"},
                {"AttributeName": "email", "AttributeType": "S"},
            ],
            "KeySchema": [
                {"AttributeName": "user_id", "KeyType": "HASH"},
            ],
            "GlobalSecondaryIndexes": [
                {
                    "IndexName": "email-index",
                    "KeySchema": [
                        {"AttributeName": "email", "KeyType": "HASH"},
                    ],
                    "Projection": {"ProjectionType": "ALL"},
                },
            ],
        },
        # Table 2: Restaurants (composite PK/SK + owner-index + status-rating-index)
        {
            "TableName": restaurants_table,
            "BillingMode": "PAY_PER_REQUEST",
            "AttributeDefinitions": [
                {"AttributeName": "restaurant_id", "AttributeType": "S"},
                {"AttributeName": "entity_key", "AttributeType": "S"},
                {"AttributeName": "owner_id", "AttributeType": "S"},
                {"AttributeName": "is_open", "AttributeType": "S"},
                {"AttributeName": "rating", "AttributeType": "N"},
            ],
            "KeySchema": [
                {"AttributeName": "restaurant_id", "KeyType": "HASH"},
                {"AttributeName": "entity_key", "KeyType": "RANGE"},
            ],
            "GlobalSecondaryIndexes": [
                {
                    "IndexName": "owner-index",
                    "KeySchema": [
                        {"AttributeName": "owner_id", "KeyType": "HASH"},
                        {"AttributeName": "restaurant_id", "KeyType": "RANGE"},
                    ],
                    "Projection": {
                        "ProjectionType": "INCLUDE",
                        "NonKeyAttributes": [
                            "name",
                            "cuisine",
                            "is_open",
                            "rating",
                            "rating_count",
                            "cover_image_key",
                        ],
                    },
                },
                {
                    "IndexName": "status-rating-index",
                    "KeySchema": [
                        {"AttributeName": "is_open", "KeyType": "HASH"},
                        {"AttributeName": "rating", "KeyType": "RANGE"},
                    ],
                    "Projection": {
                        "ProjectionType": "INCLUDE",
                        "NonKeyAttributes": [
                            "name",
                            "cuisine",
                            "avg_prep_mins",
                            "location",
                            "cover_image_key",
                            "rating_count",
                            "delivery_radius_km",
                            "packing_fee",
                            "free_delivery_within_km",
                            "free_item_threshold",
                            "free_item_name",
                            "opens_at",
                            "closes_at",
                            "min_price",
                            "is_pure_veg",
                            "item_count",
                            "featured_items",
                        ],
                    },
                },
            ],
        },
        # Table 3: Orders (+ 4 lean GSIs)
        {
            "TableName": orders_table,
            "BillingMode": "PAY_PER_REQUEST",
            "AttributeDefinitions": [
                {"AttributeName": "order_id", "AttributeType": "S"},
                {"AttributeName": "customer_id", "AttributeType": "S"},
                {"AttributeName": "created_at", "AttributeType": "S"},
                {"AttributeName": "restaurant_id", "AttributeType": "S"},
                {"AttributeName": "status_created_at", "AttributeType": "S"},
                {"AttributeName": "status", "AttributeType": "S"},
                {"AttributeName": "rider_id", "AttributeType": "S"},
            ],
            "KeySchema": [
                {"AttributeName": "order_id", "KeyType": "HASH"},
            ],
            "GlobalSecondaryIndexes": [
                {
                    "IndexName": "customer-orders-index",
                    "KeySchema": [
                        {"AttributeName": "customer_id", "KeyType": "HASH"},
                        {"AttributeName": "created_at", "KeyType": "RANGE"},
                    ],
                    "Projection": {
                        "ProjectionType": "INCLUDE",
                        "NonKeyAttributes": [
                            "restaurant_id",
                            "restaurant_name",
                            "status",
                            "total_amount",
                            "eta_minutes",
                            "items",
                        ],
                    },
                },
                {
                    "IndexName": "restaurant-orders-index",
                    "KeySchema": [
                        {"AttributeName": "restaurant_id", "KeyType": "HASH"},
                        {"AttributeName": "status_created_at", "KeyType": "RANGE"},
                    ],
                    "Projection": {
                        "ProjectionType": "INCLUDE",
                        "NonKeyAttributes": [
                            "customer_name",
                            "status",
                            "items",
                            "total_amount",
                            "created_at",
                            "rider_name",
                        ],
                    },
                },
                {
                    "IndexName": "status-orders-index",
                    "KeySchema": [
                        {"AttributeName": "status", "KeyType": "HASH"},
                        {"AttributeName": "created_at", "KeyType": "RANGE"},
                    ],
                    "Projection": {
                        "ProjectionType": "INCLUDE",
                        "NonKeyAttributes": [
                            "restaurant_id",
                            "restaurant_name",
                            "restaurant_location",
                            "delivery_fee",
                            "eta_minutes",
                            "created_at",
                        ],
                    },
                },
                {
                    "IndexName": "rider-orders-index",
                    "KeySchema": [
                        {"AttributeName": "rider_id", "KeyType": "HASH"},
                        {"AttributeName": "created_at", "KeyType": "RANGE"},
                    ],
                    "Projection": {
                        "ProjectionType": "INCLUDE",
                        "NonKeyAttributes": [
                            "restaurant_name",
                            "status",
                            "delivery_fee",
                            "created_at",
                        ],
                    },
                },
            ],
        },
    ]


def ensure_table(client: Any, spec: dict[str, Any], enable_pitr: bool) -> None:
    """Create a DynamoDB table if missing; skip safely if it already exists."""
    table_name = spec["TableName"]
    exists = False

    try:
        client.describe_table(TableName=table_name)
        exists = True
        print(f"[skip] Table '{table_name}' already exists.")
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") != "ResourceNotFoundException":
            raise

    if not exists:
        try:
            client.create_table(**spec)
            waiter = client.get_waiter("table_exists")
            waiter.wait(TableName=table_name, WaiterConfig={"Delay": 2, "MaxAttempts": 30})
            print(f"[created] Table '{table_name}' is ACTIVE.")
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ResourceInUseException":
                print(f"[skip] Table '{table_name}' was created concurrently.")
            else:
                raise

    if enable_pitr:
        try:
            client.update_continuous_backups(
                TableName=table_name,
                PointInTimeRecoverySpecification={"PointInTimeRecoveryEnabled": True},
            )
            print(f"[pitr] Enabled Point-in-Time Recovery on '{table_name}'.")
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "Unknown")
            print(f"[warn] Could not enable PITR on '{table_name}' ({code}).")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Create DynamoDB tables and GSIs.")
    parser.add_argument(
        "--prefix",
        default=os.getenv("RESOURCE_PREFIX", "quickbite"),
        help="Resource prefix for table names (default: env RESOURCE_PREFIX or 'quickbite').",
    )
    parser.add_argument(
        "--region",
        default=os.getenv("AWS_REGION", "ap-south-2"),
        help="AWS region (default: env AWS_REGION or 'ap-south-2').",
    )
    parser.add_argument(
        "--endpoint-url",
        default=None,
        help=(
            "Optional DynamoDB endpoint URL (always overrides env vars; "
            "use http://127.0.0.1:8000 for local DynamoDB from the host)."
        ),
    )
    parser.add_argument(
        "--skip-pitr",
        action="store_true",
        help="Skip enabling Point-in-Time Recovery (auto-skipped for local endpoints).",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    prefix = args.prefix.strip().lower()

    try:
        endpoint_url = resolve_endpoint_url(args.endpoint_url)
    except ValueError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    client_kwargs: dict[str, Any] = {"region_name": args.region}
    if endpoint_url:
        client_kwargs["endpoint_url"] = endpoint_url

    # Uses Boto3 default credential resolution chain (zero hardcoded keys).
    client = boto3.client("dynamodb", **client_kwargs)
    enable_pitr = (not args.skip_pitr) and (endpoint_url is None)

    target = endpoint_url or f"AWS ({args.region})"
    print(f"Provisioning DynamoDB tables with prefix '{prefix}' on {target}...")

    for spec in build_table_definitions(prefix):
        ensure_table(client, spec, enable_pitr=enable_pitr)

    print("Done.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
