"""Shared Flask extensions and client accessors.

All AWS clients use Boto3 default credential resolution (IAM Instance Profile /
IMDSv2 in production, standard env/profile in development). Zero static keys
are read or passed here.
"""

from __future__ import annotations

from typing import Any

import boto3
import redis
from argon2 import PasswordHasher
from botocore.config import Config as BotoConfig
from flask import Flask, current_app
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from flask_socketio import SocketIO

socketio = SocketIO()
password_hasher = PasswordHasher()
limiter = Limiter(
    key_func=get_remote_address,
    headers_enabled=True,
    swallow_errors=False,
)


def init_redis(app: Flask) -> redis.Redis:
    """Create and attach the Redis client to the Flask app."""
    timeout = float(app.config.get("HEALTHCHECK_TIMEOUT_SECONDS", 2))
    client = redis.Redis.from_url(
        app.config["REDIS_URL"],
        decode_responses=True,
        socket_connect_timeout=timeout,
        socket_timeout=timeout,
        health_check_interval=30,
    )
    app.extensions["redis"] = client
    return client


def get_redis() -> redis.Redis:
    """Return the Redis client bound to the active Flask app."""
    return current_app.extensions["redis"]


def init_aws_clients(app: Flask) -> dict[str, Any]:
    """Create Boto3 session, DynamoDB resource, S3, and SNS clients.

    Uses Boto3 default credential resolution (no hardcoded credentials).
    """
    region = app.config["AWS_REGION"]
    endpoint_url = app.config.get("DYNAMODB_ENDPOINT_URL")
    timeout = float(app.config.get("HEALTHCHECK_TIMEOUT_SECONDS", 2))

    boto_cfg = BotoConfig(
        region_name=region,
        connect_timeout=timeout,
        read_timeout=timeout,
        retries={"max_attempts": 2, "mode": "standard"},
    )

    s3_cfg = BotoConfig(
        region_name=region,
        signature_version="s3v4",
        s3={"addressing_style": "virtual"},
        connect_timeout=timeout,
        read_timeout=timeout,
        retries={"max_attempts": 2, "mode": "standard"},
    )

    session = boto3.Session(region_name=region)

    ddb_kwargs: dict[str, Any] = {"config": boto_cfg}
    if endpoint_url:
        ddb_kwargs["endpoint_url"] = endpoint_url

    dynamodb = session.resource("dynamodb", **ddb_kwargs)
    dynamodb_client = session.client("dynamodb", **ddb_kwargs)

    bundle = {
        "session": session,
        "dynamodb": dynamodb,
        "dynamodb_client": dynamodb_client,
        "users_table": dynamodb.Table(app.config["USERS_TABLE"]),
        "restaurants_table": dynamodb.Table(app.config["RESTAURANTS_TABLE"]),
        "orders_table": dynamodb.Table(app.config["ORDERS_TABLE"]),
        # S3 and SNS clients are initialized lazily on first access.
        "s3": None,
        "s3_config": s3_cfg,
        "sns": None,
        "sns_config": boto_cfg,
    }
    app.extensions["aws"] = bundle
    return bundle


def get_dynamodb_resource() -> Any:
    return current_app.extensions["aws"]["dynamodb"]


def get_dynamodb_client() -> Any:
    return current_app.extensions["aws"]["dynamodb_client"]


def get_users_table() -> Any:
    return current_app.extensions["aws"]["users_table"]


def get_restaurants_table() -> Any:
    return current_app.extensions["aws"]["restaurants_table"]


def get_orders_table() -> Any:
    return current_app.extensions["aws"]["orders_table"]


def get_s3_client() -> Any:
    """Lazily create and cache a regional SigV4 S3 client using default IAM creds."""
    bundle = current_app.extensions["aws"]
    client = bundle.get("s3")
    if client is None:
        client = bundle["session"].client("s3", config=bundle["s3_config"])
        bundle["s3"] = client
    return client


def get_sns_client() -> Any:
    """Lazily create and cache a regional SNS client using default IAM creds."""
    bundle = current_app.extensions["aws"]
    client = bundle.get("sns")
    if client is None:
        client = bundle["session"].client("sns", config=bundle["sns_config"])
        bundle["sns"] = client
    return client


def hash_password_offloaded(password: str) -> str:
    """Hash password with Argon2id off the gevent event loop when available."""
    try:
        import gevent

        return gevent.get_hub().threadpool.spawn(password_hasher.hash, password).get()
    except ImportError:
        return password_hasher.hash(password)


def verify_password_offloaded(password_hash: str, password: str) -> bool:
    """Verify Argon2id hash off the gevent event loop when available."""
    try:
        import gevent

        return (
            gevent.get_hub()
            .threadpool.spawn(password_hasher.verify, password_hash, password)
            .get()
        )
    except ImportError:
        return password_hasher.verify(password_hash, password)
