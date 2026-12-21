#!/usr/bin/env python3
"""Idempotent DynamoDB seed script.

Seeds:
- 3 test accounts (CUSTOMER, RESTAURANT owner, RIDER) with atomic email lock items
- 5 realistic restaurants (META items) with 4-5 menu items each (ITEM# items)

Uses zero table scans and converts all floats to Decimal per docs/DYNAMODB_SCHEMA.md.
Uses Boto3 default credential resolution (zero hardcoded AWS credentials).

Usage:
    python infra/seed_db.py
    python infra/seed_db.py --endpoint-url http://localhost:8000 --prefix foodapp
"""

from __future__ import annotations

import argparse
import os
import sys
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import boto3
from argon2 import PasswordHasher
from boto3.dynamodb.types import TypeSerializer
from botocore.exceptions import ClientError

try:
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=False)
except ImportError:
    pass


DEV_FALLBACK_PASSWORD = "DemoUser123!"
_ALLOWED_SEED_ENVS = frozenset({"development", "testing"})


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


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def to_decimal(value: Any) -> Any:
    """Recursively convert Python float values to Decimal for DynamoDB compatibility."""
    if isinstance(value, bool):
        return value
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, dict):
        return {k: to_decimal(v) for k, v in value.items()}
    if isinstance(value, list):
        return [to_decimal(v) for v in value]
    return value


def get_seed_users(password_hash: str, now_iso: str) -> list[dict[str, Any]]:
    return [
        {
            "user_id": "usr_cust_01",
            "email": "customer@demo.local",
            "full_name": "Arjun Reddy",
            "phone": "+919876543210",
            "role": "CUSTOMER",
            "password_hash": password_hash,
            "is_active": True,
            "created_at": now_iso,
        },
        {
            "user_id": "usr_owner_01",
            "email": "owner@demo.local",
            "full_name": "Priya Nair",
            "phone": "+919876543211",
            "role": "RESTAURANT",
            "password_hash": password_hash,
            "is_active": True,
            "created_at": now_iso,
        },
        {
            "user_id": "usr_rider_01",
            "email": "rider@demo.local",
            "full_name": "Vikram Singh",
            "phone": "+919876543212",
            "role": "RIDER",
            "password_hash": password_hash,
            "is_active": True,
            "created_at": now_iso,
        },
    ]


def get_seed_restaurants(now_iso: str) -> list[dict[str, Any]]:
    return [
        {
            "meta": {
                "restaurant_id": "rst_101",
                "entity_key": "META",
                "owner_id": "usr_owner_01",
                "name": "Spice Route Biryani",
                "cuisine": "Hyderabadi, North Indian",
                "is_open": "OPEN",
                "rating": 4.7,
                "avg_prep_mins": 20,
                "location": {
                    "address": "45 Jubilee Plaza",
                    "lat": 13.6355,
                    "lng": 79.4250,
                },
                "cover_image_key": "menu/rst_101/cover.jpg",
                "created_at": now_iso,
            },
            "items": [
                {
                    "item_id": "itm_01",
                    "name": "Hyderabadi Chicken Dum Biryani",
                    "description": "Slow-cooked basmati rice with saffron and marinated chicken",
                    "price": 280,
                    "category": "Main Course",
                    "is_veg": False,
                    "is_available": True,
                },
                {
                    "item_id": "itm_02",
                    "name": "Paneer Dum Biryani",
                    "description": "Aromatic basmati rice layered with spiced cottage cheese",
                    "price": 240,
                    "category": "Main Course",
                    "is_veg": True,
                    "is_available": True,
                },
                {
                    "item_id": "itm_03",
                    "name": "Chicken 65",
                    "description": "Crispy tempered chicken bites tossed with curry leaves",
                    "price": 210,
                    "category": "Starters",
                    "is_veg": False,
                    "is_available": True,
                },
                {
                    "item_id": "itm_04",
                    "name": "Mirchi Ka Salan",
                    "description": "Traditional peanut, sesame, and tamarind curry",
                    "price": 120,
                    "category": "Sides",
                    "is_veg": True,
                    "is_available": True,
                },
                {
                    "item_id": "itm_05",
                    "name": "Double Ka Meetha",
                    "description": "Warm saffron bread pudding garnished with roasted nuts",
                    "price": 110,
                    "category": "Desserts",
                    "is_veg": True,
                    "is_available": True,
                },
            ],
        },
        {
            "meta": {
                "restaurant_id": "rst_102",
                "entity_key": "META",
                "owner_id": "usr_owner_01",
                "name": "Deccan Tiffin House",
                "cuisine": "South Indian, Breakfast",
                "is_open": "OPEN",
                "rating": 4.6,
                "avg_prep_mins": 15,
                "location": {
                    "address": "18 Gandhi Road",
                    "lat": 13.6292,
                    "lng": 79.4188,
                },
                "cover_image_key": "menu/rst_102/cover.jpg",
                "created_at": now_iso,
            },
            "items": [
                {
                    "item_id": "itm_01",
                    "name": "Ghee Roast Masala Dosa",
                    "description": "Crisp fermented crepe brushed with ghee and spiced potato filling",
                    "price": 130,
                    "category": "Dosa",
                    "is_veg": True,
                    "is_available": True,
                },
                {
                    "item_id": "itm_02",
                    "name": "Podi Idli (3 pcs)",
                    "description": "Steamed rice cakes tossed in toasted lentil spice powder and ghee",
                    "price": 95,
                    "category": "Idli",
                    "is_veg": True,
                    "is_available": True,
                },
                {
                    "item_id": "itm_03",
                    "name": "Pesarattu Upma",
                    "description": "Green gram dosa stuffed with ginger-spiced semolina upma",
                    "price": 140,
                    "category": "Dosa",
                    "is_veg": True,
                    "is_available": True,
                },
                {
                    "item_id": "itm_04",
                    "name": "Filter Coffee",
                    "description": "Freshly brewed South Indian chicory coffee with frothy milk",
                    "price": 55,
                    "category": "Beverages",
                    "is_veg": True,
                    "is_available": True,
                },
            ],
        },
        {
            "meta": {
                "restaurant_id": "rst_103",
                "entity_key": "META",
                "owner_id": "usr_owner_01",
                "name": "Ember & Crust Kitchen",
                "cuisine": "Italian, Wood-Fired Pizza",
                "is_open": "OPEN",
                "rating": 4.5,
                "avg_prep_mins": 22,
                "location": {
                    "address": "72 Air Bypass Road",
                    "lat": 13.6410,
                    "lng": 79.4312,
                },
                "cover_image_key": "menu/rst_103/cover.jpg",
                "created_at": now_iso,
            },
            "items": [
                {
                    "item_id": "itm_01",
                    "name": "Margherita Classica",
                    "description": "San Marzano tomato sauce, fresh mozzarella, and basil",
                    "price": 320,
                    "category": "Pizza",
                    "is_veg": True,
                    "is_available": True,
                },
                {
                    "item_id": "itm_02",
                    "name": "Smoked Chicken Pesto Pizza",
                    "description": "Char-grilled chicken, basil pesto, olives, and mozzarella",
                    "price": 410,
                    "category": "Pizza",
                    "is_veg": False,
                    "is_available": True,
                },
                {
                    "item_id": "itm_03",
                    "name": "Penne Arrabbiata",
                    "description": "Al dente penne in roasted garlic and chili tomato sauce",
                    "price": 290,
                    "category": "Pasta",
                    "is_veg": True,
                    "is_available": True,
                },
                {
                    "item_id": "itm_04",
                    "name": "Garlic Herb Breadsticks",
                    "description": "Baked dough brushed with roasted garlic butter and herbs",
                    "price": 150,
                    "category": "Sides",
                    "is_veg": True,
                    "is_available": True,
                },
                {
                    "item_id": "itm_05",
                    "name": "Classic Tiramisu",
                    "description": "Espresso-soaked savoiardi layered with mascarpone cream",
                    "price": 210,
                    "category": "Desserts",
                    "is_veg": True,
                    "is_available": True,
                },
            ],
        },
        {
            "meta": {
                "restaurant_id": "rst_104",
                "entity_key": "META",
                "owner_id": "usr_owner_01",
                "name": "Coromandel Coast Kitchen",
                "cuisine": "Coastal, Andhra, Seafood",
                "is_open": "OPEN",
                "rating": 4.8,
                "avg_prep_mins": 25,
                "location": {
                    "address": "9 Prakasam Park Lane",
                    "lat": 13.6245,
                    "lng": 79.4298,
                },
                "cover_image_key": "menu/rst_104/cover.jpg",
                "created_at": now_iso,
            },
            "items": [
                {
                    "item_id": "itm_01",
                    "name": "Nellore Fish Pulusu",
                    "description": "Tangy tamarind and raw mango fish curry cooked in clay pot",
                    "price": 340,
                    "category": "Main Course",
                    "is_veg": False,
                    "is_available": True,
                },
                {
                    "item_id": "itm_02",
                    "name": "Pepper Prawn Fry",
                    "description": "Pan-seared prawns coated in crushed black pepper and curry leaves",
                    "price": 380,
                    "category": "Starters",
                    "is_veg": False,
                    "is_available": True,
                },
                {
                    "item_id": "itm_03",
                    "name": "Gongura Veg Pulao",
                    "description": "Fragrant rice tossed with tangy sorrel leaves and cashews",
                    "price": 230,
                    "category": "Rice",
                    "is_veg": True,
                    "is_available": True,
                },
                {
                    "item_id": "itm_04",
                    "name": "Andhra Meals Thali",
                    "description": "Steamed rice, dal, sambar, rasam, pickle, curd, and dry veg fry",
                    "price": 210,
                    "category": "Thali",
                    "is_veg": True,
                    "is_available": True,
                },
            ],
        },
        {
            "meta": {
                "restaurant_id": "rst_105",
                "entity_key": "META",
                "owner_id": "usr_owner_01",
                "name": "Wok & Lantern Express",
                "cuisine": "Indo-Chinese, Pan-Asian",
                "is_open": "OPEN",
                "rating": 4.4,
                "avg_prep_mins": 18,
                "location": {
                    "address": "104 Tilak Road",
                    "lat": 13.6331,
                    "lng": 79.4135,
                },
                "cover_image_key": "menu/rst_105/cover.jpg",
                "created_at": now_iso,
            },
            "items": [
                {
                    "item_id": "itm_01",
                    "name": "Schezwan Hakka Noodles",
                    "description": "Wok-tossed noodles with crunchy vegetables and smoky chili oil",
                    "price": 195,
                    "category": "Noodles",
                    "is_veg": True,
                    "is_available": True,
                },
                {
                    "item_id": "itm_02",
                    "name": "Burnt Garlic Chicken Fried Rice",
                    "description": "Jasmine rice stir-fried with toasted garlic, egg, and chicken",
                    "price": 235,
                    "category": "Rice",
                    "is_veg": False,
                    "is_available": True,
                },
                {
                    "item_id": "itm_03",
                    "name": "Crispy Chilli Paneer",
                    "description": "Golden fried paneer tossed with bell peppers and soy glaze",
                    "price": 225,
                    "category": "Starters",
                    "is_veg": True,
                    "is_available": True,
                },
                {
                    "item_id": "itm_04",
                    "name": "Hot & Sour Veg Soup",
                    "description": "Savory broth with shiitake mushrooms, tofu, and scallions",
                    "price": 135,
                    "category": "Soups",
                    "is_veg": True,
                    "is_available": True,
                },
                {
                    "item_id": "itm_05",
                    "name": "Honey Sesame Lotus Stem",
                    "description": "Crispy sliced lotus stem glazed in chili honey and sesame",
                    "price": 240,
                    "category": "Starters",
                    "is_veg": True,
                    "is_available": True,
                },
            ],
        },
    ]


def seed_users(dynamodb_client: Any, users_table_name: str, users: list[dict[str, Any]]) -> None:
    """Insert users + email uniqueness lock items atomically via TransactWriteItems."""
    serializer = TypeSerializer()

    for user in users:
        email = user["email"].strip().lower()
        lock_item = {"user_id": f"EMAIL#{email}"}
        user_item = {**user, "email": email}

        try:
            dynamodb_client.transact_write_items(
                TransactItems=[
                    {
                        "Put": {
                            "TableName": users_table_name,
                            "Item": {k: serializer.serialize(v) for k, v in lock_item.items()},
                            "ConditionExpression": "attribute_not_exists(user_id)",
                        }
                    },
                    {
                        "Put": {
                            "TableName": users_table_name,
                            "Item": {k: serializer.serialize(v) for k, v in user_item.items()},
                            "ConditionExpression": "attribute_not_exists(user_id)",
                        }
                    },
                ]
            )
            print(f"[seeded] User '{user['user_id']}' ({user['role']} / {email})")
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "TransactionCanceledException":
                print(f"[skip] User '{user['user_id']}' ({email}) already exists.")
            else:
                raise


def seed_restaurants(restaurants_table: Any, restaurants: list[dict[str, Any]]) -> None:
    """Insert restaurant META and ITEM# records idempotently without table scans."""
    for entry in restaurants:
        meta = to_decimal(entry["meta"])
        restaurant_id = meta["restaurant_id"]

        try:
            restaurants_table.put_item(
                Item=meta,
                ConditionExpression="attribute_not_exists(restaurant_id) AND attribute_not_exists(entity_key)",
            )
            print(f"[seeded] Restaurant '{restaurant_id}' ({meta['name']})")
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                print(f"[skip] Restaurant '{restaurant_id}' already exists.")
            else:
                raise

        for raw_item in entry["items"]:
            item_id = raw_item["item_id"]
            item = to_decimal(
                {
                    "restaurant_id": restaurant_id,
                    "entity_key": f"ITEM#{item_id}",
                    **raw_item,
                    "image_key": f"menu/{restaurant_id}/{item_id}.jpg",
                }
            )
            try:
                restaurants_table.put_item(
                    Item=item,
                    ConditionExpression=(
                        "attribute_not_exists(restaurant_id) AND attribute_not_exists(entity_key)"
                    ),
                )
            except ClientError as exc:
                if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                    continue
                raise


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Seed DynamoDB with demo accounts and restaurants.")
    parser.add_argument(
        "--prefix",
        default=os.getenv("RESOURCE_PREFIX", "foodapp"),
        help="Resource prefix for table names (default: env RESOURCE_PREFIX or 'foodapp').",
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
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    app_env = (os.getenv("APP_ENV") or "").strip().lower()

    # Fail closed: require APP_ENV to be explicitly set to development or testing.
    if app_env not in _ALLOWED_SEED_ENVS:
        print(
            f"Error: Refusing to seed with APP_ENV={app_env!r}. "
            "APP_ENV must be explicitly set to 'development' or 'testing'.",
            file=sys.stderr,
        )
        return 1

    try:
        endpoint_url = resolve_endpoint_url(args.endpoint_url)
    except ValueError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    seed_password = os.getenv("SEED_DEFAULT_PASSWORD") or ""
    if not seed_password:
        seed_password = DEV_FALLBACK_PASSWORD
        print(
            "[info] SEED_DEFAULT_PASSWORD not set; using dev-only fallback password "
            "for seeded test accounts."
        )

    prefix = args.prefix.strip().lower()
    users_table_name = os.getenv("DYNAMODB_USERS_TABLE") or f"{prefix}-users"
    restaurants_table_name = (
        os.getenv("DYNAMODB_RESTAURANTS_TABLE") or f"{prefix}-restaurants"
    )

    kwargs: dict[str, Any] = {"region_name": args.region}
    if endpoint_url:
        kwargs["endpoint_url"] = endpoint_url

    # Uses Boto3 default credential resolution chain (zero hardcoded keys).
    dynamodb_client = boto3.client("dynamodb", **kwargs)
    dynamodb_resource = boto3.resource("dynamodb", **kwargs)
    restaurants_table = dynamodb_resource.Table(restaurants_table_name)

    password_hash = PasswordHasher().hash(seed_password)
    now_iso = utc_now_iso()

    target = endpoint_url or f"AWS ({args.region})"
    print(f"Seeding tables ('{users_table_name}', '{restaurants_table_name}') on {target}...")

    seed_users(dynamodb_client, users_table_name, get_seed_users(password_hash, now_iso))
    seed_restaurants(restaurants_table, get_seed_restaurants(now_iso))

    print("Seed complete.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
