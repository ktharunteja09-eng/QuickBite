"""Application configuration driven strictly by environment variables.

Brand neutrality:
- Display branding comes from APP_NAME (never hardcoded in logic/templates).
- AWS resource names derive from lowercase RESOURCE_PREFIX (default: "quickbite")
  with optional explicit overrides per resource.
- Runtime mode uses APP_ENV (development | production | testing).
- Zero hardcoded AWS credentials anywhere; Boto3 uses its default credential
  resolution chain (IAM Instance Profile / IMDSv2 in prod).
"""

from __future__ import annotations

import os
from pathlib import Path

try:
    from dotenv import load_dotenv

    # Load repo-root .env if present (never overrides already-set env vars).
    load_dotenv(Path(__file__).resolve().parent.parent.parent / ".env", override=False)
except ImportError:
    pass


def _parse_csv_env(name: str, default: str) -> list[str]:
    raw = os.getenv(name, default)
    return [item.strip() for item in raw.split(",") if item.strip()]


def _build_config_values() -> dict[str, object]:
    prefix = (os.getenv("RESOURCE_PREFIX") or "quickbite").strip().lower()
    return {
        "APP_NAME": (os.getenv("APP_NAME") or "QuickBite").strip(),
        "RESOURCE_PREFIX": prefix,
        "USERS_TABLE": os.getenv("DYNAMODB_USERS_TABLE") or f"{prefix}-users",
        "RESTAURANTS_TABLE": os.getenv("DYNAMODB_RESTAURANTS_TABLE") or f"{prefix}-restaurants",
        "ORDERS_TABLE": os.getenv("DYNAMODB_ORDERS_TABLE") or f"{prefix}-orders",
        "S3_MEDIA_BUCKET": os.getenv("S3_MEDIA_BUCKET") or f"{prefix}-media",
        "SNS_TOPIC_NAME": f"{prefix}-order-events",
        "SSM_PARAMETER_PREFIX": os.getenv("SSM_PARAMETER_PREFIX") or f"/{prefix}",
        "CLOUDWATCH_LOG_GROUP": os.getenv("CLOUDWATCH_LOG_GROUP") or f"/{prefix}/backend",
        "CLOUDWATCH_NAMESPACE": os.getenv("CLOUDWATCH_NAMESPACE") or prefix,
    }


_DERIVED = _build_config_values()


class Config:
    """Base configuration shared across all environments."""

    # Branding & Resource Naming
    APP_NAME: str = str(_DERIVED["APP_NAME"])
    RESOURCE_PREFIX: str = str(_DERIVED["RESOURCE_PREFIX"])

    # Application Runtime
    APP_ENV: str = os.getenv("APP_ENV", "production").strip().lower()
    DEBUG: bool = False
    TESTING: bool = False
    LOG_LEVEL: str = os.getenv("LOG_LEVEL", "INFO").upper()

    # Security & JWT
    SECRET_KEY: str = os.getenv("SECRET_KEY", "")
    JWT_SECRET_KEY: str = os.getenv("JWT_SECRET_KEY", "")
    JWT_ALGORITHM: str = "HS256"
    SSM_JWT_SECRET_PARAM: str = os.getenv("SSM_JWT_SECRET_PARAM", "").strip()
    JWT_ACCESS_EXPIRES_SECONDS: int = int(os.getenv("JWT_ACCESS_EXPIRES_SECONDS", "900"))
    JWT_REFRESH_EXPIRES_SECONDS: int = int(os.getenv("JWT_REFRESH_EXPIRES_SECONDS", "604800"))

    # Redis-backed Rate Limiting (proxy-safe via ProxyFix x_for=1)
    RATE_LIMIT_ENABLED: bool = os.getenv("RATE_LIMIT_ENABLED", "true").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    RATE_LIMIT_STORAGE_URI: str = os.getenv("RATE_LIMIT_STORAGE_URI", "").strip()
    RATE_LIMIT_AUTH_REGISTER: str = os.getenv("RATE_LIMIT_AUTH_REGISTER", "10 per minute")
    RATE_LIMIT_AUTH_LOGIN: str = os.getenv("RATE_LIMIT_AUTH_LOGIN", "10 per minute")
    RATE_LIMIT_AUTH_REFRESH: str = os.getenv("RATE_LIMIT_AUTH_REFRESH", "20 per minute")

    # Allowed Origins (used by Socket.IO; REST API is same-origin behind Caddy / Vite proxy)
    CORS_ORIGINS: list[str] = _parse_csv_env(
        "CORS_ORIGINS", "http://localhost,http://localhost:5173"
    )

    # Redis (Socket.IO message queue, JWT blocklist, rate limits, live rider GPS)
    REDIS_URL: str = os.getenv("REDIS_URL", "redis://localhost:6379/0")
    HEALTHCHECK_TIMEOUT_SECONDS: float = float(os.getenv("HEALTHCHECK_TIMEOUT_SECONDS", "2"))

    # Socket.IO
    SOCKETIO_ASYNC_MODE: str = os.getenv("SOCKETIO_ASYNC_MODE", "gevent")

    # AWS Region & Optional Local Endpoint (leave empty in prod for real AWS DynamoDB)
    AWS_REGION: str = os.getenv("AWS_REGION", "ap-south-2")
    DYNAMODB_ENDPOINT_URL: str | None = os.getenv("DYNAMODB_ENDPOINT_URL") or None

    # DynamoDB Tables (lowercase, derived from RESOURCE_PREFIX)
    USERS_TABLE: str = str(_DERIVED["USERS_TABLE"])
    RESTAURANTS_TABLE: str = str(_DERIVED["RESTAURANTS_TABLE"])
    ORDERS_TABLE: str = str(_DERIVED["ORDERS_TABLE"])

    # DynamoDB GSI Names (strict source of truth: docs/DYNAMODB_SCHEMA.md)
    GSI_USERS_EMAIL: str = "email-index"
    GSI_RESTAURANTS_OWNER: str = "owner-index"
    GSI_RESTAURANTS_STATUS_RATING: str = "status-rating-index"
    GSI_ORDERS_CUSTOMER: str = "customer-orders-index"
    GSI_ORDERS_RESTAURANT: str = "restaurant-orders-index"
    GSI_ORDERS_STATUS: str = "status-orders-index"
    GSI_ORDERS_RIDER: str = "rider-orders-index"

    # S3 Media Storage
    S3_MEDIA_BUCKET: str = str(_DERIVED["S3_MEDIA_BUCKET"])
    S3_MAX_UPLOAD_BYTES: int = int(os.getenv("S3_MAX_UPLOAD_BYTES", str(5 * 1024 * 1024)))
    S3_PRESIGN_EXPIRES_SECONDS: int = int(os.getenv("S3_PRESIGN_EXPIRES_SECONDS", "300"))
    S3_PRESIGN_GET_EXPIRES_SECONDS: int = int(os.getenv("S3_PRESIGN_GET_EXPIRES_SECONDS", "900"))

    # SNS Notifications
    SNS_TOPIC_NAME: str = str(_DERIVED["SNS_TOPIC_NAME"])
    SNS_ORDER_EVENTS_TOPIC_ARN: str = os.getenv("SNS_ORDER_EVENTS_TOPIC_ARN", "").strip()

    # Order Pricing & Idempotency
    DEFAULT_DELIVERY_FEE: str = os.getenv("DEFAULT_DELIVERY_FEE", "40")
    ORDER_IDEMPOTENCY_TTL_SECONDS: int = int(os.getenv("ORDER_IDEMPOTENCY_TTL_SECONDS", "600"))

    # Ephemeral Live Rider GPS (Redis only — never written to DynamoDB)
    RIDER_LOCATION_TTL_SECONDS: int = int(os.getenv("RIDER_LOCATION_TTL_SECONDS", "300"))
    RIDER_LOCATION_MIN_INTERVAL_SECONDS: int = int(
        os.getenv("RIDER_LOCATION_MIN_INTERVAL_SECONDS", "1")
    )

    # SSM & CloudWatch
    SSM_PARAMETER_PREFIX: str = str(_DERIVED["SSM_PARAMETER_PREFIX"])
    CLOUDWATCH_LOG_GROUP: str = str(_DERIVED["CLOUDWATCH_LOG_GROUP"])
    CLOUDWATCH_NAMESPACE: str = str(_DERIVED["CLOUDWATCH_NAMESPACE"])


class DevelopmentConfig(Config):
    """Local development configuration."""

    DEBUG: bool = True
    APP_ENV: str = "development"
    SECRET_KEY: str = os.getenv("SECRET_KEY") or "dev-only-secret-change-in-production"
    JWT_SECRET_KEY: str = os.getenv("JWT_SECRET_KEY") or "dev-only-jwt-secret-change-in-production"


class ProductionConfig(Config):
    """Hardened production configuration (EC2 + IMDSv2 + SSM)."""

    DEBUG: bool = False
    APP_ENV: str = "production"


class TestingConfig(Config):
    """Isolated test configuration."""

    TESTING: bool = True
    APP_ENV: str = "testing"
    SOCKETIO_ASYNC_MODE: str = "threading"
    SECRET_KEY: str = "test-only-secret-key-minimum-32-bytes"
    JWT_SECRET_KEY: str = "test-only-jwt-secret-key-minimum-32-bytes"
    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_STORAGE_URI: str = "memory://"


_CONFIG_MAP: dict[str, type[Config]] = {
    "development": DevelopmentConfig,
    "production": ProductionConfig,
    "testing": TestingConfig,
}


def get_config(env_name: str | None = None) -> type[Config]:
    """Return the config class matching APP_ENV (defaults to production)."""
    resolved = (env_name or os.getenv("APP_ENV") or "production").strip().lower()
    return _CONFIG_MAP.get(resolved, ProductionConfig)
