"""Flask application factory with structured JSON logging and standard error handling."""

from __future__ import annotations

import logging
import sys
from uuid import uuid4

import boto3
from botocore.exceptions import BotoCoreError, ClientError
from flask import Flask, g, jsonify, request
from flask_limiter.errors import RateLimitExceeded
from pythonjsonlogger import jsonlogger
from werkzeug.exceptions import HTTPException
from werkzeug.middleware.proxy_fix import ProxyFix

from app.config import Config, get_config
from app.exceptions import AppError
from app.extensions import init_aws_clients, init_redis, limiter, socketio
from app.routes.auth import auth_bp
from app.routes.delivery import delivery_bp
from app.routes.health import health_bp
from app.routes.orders import orders_bp
from app.routes.restaurants import restaurants_bp
from app.routes.search import search_bp

_STATUS_ERROR_CODES: dict[int, str] = {
    400: "BAD_REQUEST",
    401: "UNAUTHORIZED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED",
    409: "CONFLICT",
    422: "UNPROCESSABLE_ENTITY",
    429: "TOO_MANY_REQUESTS",
    503: "SERVICE_UNAVAILABLE",
}


class _RequestIdFilter(logging.Filter):
    """Attach the active request_id (if inside a request context) to log records."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            record.request_id = getattr(g, "request_id", None)
        except RuntimeError:
            record.request_id = None
        return True


def _configure_logging(app: Flask) -> None:
    level_name = str(app.config.get("LOG_LEVEL", "INFO")).upper()
    level = getattr(logging, level_name, logging.INFO)

    handler = logging.StreamHandler(sys.stdout)
    formatter = jsonlogger.JsonFormatter(
        "%(asctime)s %(levelname)s %(name)s %(request_id)s %(message)s"
    )
    handler.setFormatter(formatter)
    handler.addFilter(_RequestIdFilter())

    root_logger = logging.getLogger()
    root_logger.handlers.clear()
    root_logger.addHandler(handler)
    root_logger.setLevel(level)

    app.logger.handlers.clear()
    app.logger.propagate = True
    app.logger.setLevel(level)


def _fetch_jwt_secret_from_ssm(app: Flask) -> None:
    """Optionally load JWT_SECRET_KEY from AWS SSM Parameter Store (SecureString)."""
    param_name = app.config.get("SSM_JWT_SECRET_PARAM")
    if app.config.get("JWT_SECRET_KEY") or not param_name:
        return

    try:
        ssm = boto3.client("ssm", region_name=app.config["AWS_REGION"])
        response = ssm.get_parameter(Name=param_name, WithDecryption=True)
        app.config["JWT_SECRET_KEY"] = response["Parameter"]["Value"]
        app.logger.info("Loaded JWT signing key from SSM parameter store.")
    except (BotoCoreError, ClientError, KeyError) as exc:
        app.logger.error("Failed to fetch JWT secret from SSM: %s", type(exc).__name__)
        raise RuntimeError("Unable to load JWT_SECRET_KEY from SSM Parameter Store.") from exc


def _validate_runtime_config(app: Flask) -> None:
    if app.config.get("APP_ENV") == "production" and not app.config.get("TESTING"):
        if not app.config.get("JWT_SECRET_KEY"):
            raise RuntimeError(
                "JWT_SECRET_KEY is required in production (set env var or SSM_JWT_SECRET_PARAM)."
            )
        if "*" in app.config.get("CORS_ORIGINS", []):
            raise RuntimeError("Wildcard '*' CORS origin is forbidden in production.")


def _register_request_hooks(app: Flask) -> None:
    @app.before_request
    def assign_request_id() -> None:
        incoming = request.headers.get("X-Request-ID", "").strip()
        g.request_id = incoming[:64] if incoming else f"req_{uuid4().hex[:8]}"

    @app.after_request
    def attach_request_id_header(response):
        req_id = getattr(g, "request_id", None)
        if req_id:
            response.headers["X-Request-ID"] = req_id
        return response


def _register_error_handlers(app: Flask) -> None:
    def _error_response(code: str, message: str, status_code: int, headers: list | None = None):
        req_id = getattr(g, "request_id", f"req_{uuid4().hex[:8]}")
        response = jsonify(
            {
                "error": {
                    "code": code,
                    "message": message,
                    "request_id": req_id,
                }
            }
        )
        response.status_code = status_code
        if headers:
            for key, value in headers:
                if key.lower() not in {"content-type", "content-length"}:
                    response.headers[key] = value
        return response

    @app.errorhandler(AppError)
    def handle_app_error(exc: AppError):
        return _error_response(exc.code, exc.message, exc.status_code)

    @app.errorhandler(RateLimitExceeded)
    def handle_rate_limit_exceeded(exc: RateLimitExceeded):
        headers = list(exc.get_headers() or [])
        has_retry_after = any(k.lower() == "retry-after" for k, _ in headers)
        if not has_retry_after:
            headers.append(("Retry-After", "60"))
        message = f"Rate limit exceeded ({exc.description}). Please try again later."
        return _error_response("TOO_MANY_REQUESTS", message, 429, headers=headers)

    @app.errorhandler(HTTPException)
    def handle_http_exception(exc: HTTPException):
        status_code = exc.code or 500
        code = _STATUS_ERROR_CODES.get(status_code, "HTTP_ERROR")
        message = exc.description or "Request failed."
        return _error_response(code, message, status_code, headers=list(exc.get_headers() or []))

    @app.errorhandler(Exception)
    def handle_unexpected_exception(exc: Exception):
        app.logger.exception("Unhandled exception: %s", type(exc).__name__)
        return _error_response("INTERNAL_ERROR", "An unexpected error occurred.", 500)


def create_app(config_object: type[Config] | str | None = None) -> Flask:
    """Create and configure the Flask application instance."""
    app = Flask(__name__)

    if config_object is None:
        app.config.from_object(get_config())
    else:
        app.config.from_object(config_object)

    # Trust exactly one reverse-proxy hop (Caddy) so X-Forwarded-For cannot be spoofed.
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)  # type: ignore[method-assign]

    _configure_logging(app)
    _fetch_jwt_secret_from_ssm(app)
    _validate_runtime_config(app)

    cors_origins = app.config["CORS_ORIGINS"]

    init_redis(app)
    init_aws_clients(app)

    storage_uri = app.config.get("RATE_LIMIT_STORAGE_URI") or app.config["REDIS_URL"]
    app.config["RATELIMIT_ENABLED"] = app.config.get("RATE_LIMIT_ENABLED", True)
    app.config["RATELIMIT_STORAGE_URI"] = storage_uri
    app.config["RATELIMIT_HEADERS_ENABLED"] = True
    if app.config.get("TESTING"):
        app.config.setdefault("RATELIMIT_KEY_PREFIX", f"test_{uuid4().hex[:8]}")
    limiter.init_app(app)

    message_queue = None if app.config.get("TESTING") else app.config["REDIS_URL"]
    socketio.init_app(
        app,
        async_mode=app.config.get("SOCKETIO_ASYNC_MODE", "gevent"),
        message_queue=message_queue,
        cors_allowed_origins=cors_origins,
    )
    # Register Socket.IO event handlers once the extension is initialized.
    from app.sockets import events as _socket_events  # noqa: F401

    _register_request_hooks(app)
    _register_error_handlers(app)

    app.register_blueprint(health_bp)
    app.register_blueprint(auth_bp)
    app.register_blueprint(restaurants_bp)
    app.register_blueprint(orders_bp)
    app.register_blueprint(delivery_bp)
    app.register_blueprint(search_bp)

    app.logger.info("Application initialized (env=%s).", app.config.get("APP_ENV"))
    return app
