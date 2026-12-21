"""Comprehensive tests for Slice 2 auth, JWT, Redis blocklist, RBAC, and rate limiting."""

from __future__ import annotations

import ast
import importlib.util
import time
from pathlib import Path
from typing import Any

import jwt
import pytest
from argon2 import PasswordHasher
from boto3.dynamodb.types import TypeDeserializer
from botocore.exceptions import ClientError
from flask import jsonify
from redis.exceptions import RedisError

from app import create_app
from app.config import TestingConfig
from app.extensions import limiter
from app.middleware.auth import require_roles


class FakeRedis:
    """In-memory Redis stub supporting EXISTS, SET (ex/nx), and optional outage simulation."""

    def __init__(self) -> None:
        self.store: dict[str, tuple[str, float | None]] = {}
        self.ttls: dict[str, int] = {}
        self.fail: bool = False

    def _purge_expired(self) -> None:
        now = time.time()
        expired = [k for k, (_, exp) in self.store.items() if exp is not None and exp <= now]
        for key in expired:
            self.store.pop(key, None)

    def ping(self) -> bool:
        if self.fail:
            raise RedisError("Redis unavailable")
        return True

    def exists(self, key: str) -> int:
        if self.fail:
            raise RedisError("Redis unavailable")
        self._purge_expired()
        return 1 if key in self.store else 0

    def set(self, key: str, value: str, ex: int | None = None, nx: bool = False) -> bool:
        if self.fail:
            raise RedisError("Redis unavailable")
        self._purge_expired()
        if nx and key in self.store:
            return False
        exp = time.time() + ex if ex is not None else None
        self.store[key] = (value, exp)
        if ex is not None:
            self.ttls[key] = ex
        return True


class FakeUsersTable:
    """In-memory DynamoDB Table stub supporting GetItem and Query on `email-index`."""

    def __init__(self, items: dict[str, dict[str, Any]]) -> None:
        self._items = items

    def get_item(self, Key: dict[str, Any], ConsistentRead: bool = False) -> dict[str, Any]:
        item = self._items.get(Key["user_id"])
        return {"Item": dict(item)} if item is not None else {}

    def query(self, IndexName: str, KeyConditionExpression: Any, Limit: int = 1) -> dict[str, Any]:
        assert IndexName == "email-index"
        # boto3 Key("email").eq(val) exposes _values = (Key("email"), val)
        target_email = KeyConditionExpression._values[1]
        matches = [
            dict(item)
            for item in self._items.values()
            if item.get("email") == target_email and not str(item.get("user_id", "")).startswith("EMAIL#")
        ]
        return {"Items": matches[:Limit]}


class FakeDynamoDBClient:
    """In-memory DynamoDB client stub supporting atomic TransactWriteItems."""

    def __init__(self, items: dict[str, dict[str, Any]]) -> None:
        self._items = items
        self._deserializer = TypeDeserializer()

    def transact_write_items(self, TransactItems: list[dict[str, Any]]) -> dict[str, Any]:
        staged: list[tuple[str, dict[str, Any]]] = []
        reasons: list[dict[str, str]] = []
        failed = False

        for entry in TransactItems:
            put = entry["Put"]
            item = {k: self._deserializer.deserialize(v) for k, v in put["Item"].items()}
            pk = item["user_id"]
            cond = put.get("ConditionExpression", "")
            if cond == "attribute_not_exists(user_id)" and pk in self._items:
                reasons.append({"Code": "ConditionalCheckFailed"})
                failed = True
            else:
                reasons.append({"Code": "None"})
                staged.append((pk, item))

        if failed:
            raise ClientError(
                {
                    "Error": {"Code": "TransactionCanceledException", "Message": "Cancelled"},
                    "CancellationReasons": reasons,
                },
                "TransactWriteItems",
            )

        for pk, item in staged:
            self._items[pk] = item
        return {}


class StrictAuthTestConfig(TestingConfig):
    RATE_LIMIT_AUTH_REGISTER = "5 per minute"
    RATE_LIMIT_AUTH_LOGIN = "3 per minute"
    RATE_LIMIT_AUTH_REFRESH = "3 per minute"


@pytest.fixture()
def auth_env():
    items: dict[str, dict[str, Any]] = {}
    fake_redis = FakeRedis()
    app = create_app(StrictAuthTestConfig)

    # Swap external clients with deterministic in-memory stubs.
    app.extensions["redis"] = fake_redis
    app.extensions["aws"]["users_table"] = FakeUsersTable(items)
    app.extensions["aws"]["dynamodb_client"] = FakeDynamoDBClient(items)

    # Test-only RBAC route for @require_roles verification.
    @app.route("/api/v1/test-owner-only", methods=["GET"])
    @require_roles("RESTAURANT")
    def owner_only():
        return jsonify({"ok": True}), 200

    with app.app_context():
        limiter.reset()

    client = app.test_client()
    return app, client, fake_redis, items


def _register(client, **overrides):
    payload = {
        "email": "alice@example.com",
        "password": "StrongPassword1",
        "full_name": "Alice Smith",
        "role": "CUSTOMER",
        "phone": "+919876543210",
    }
    payload.update(overrides)
    return client.post("/api/v1/auth/register", json=payload)


def _decode_unverified(token: str) -> dict[str, Any]:
    return jwt.decode(token, options={"verify_signature": False})


def test_register_success_and_token_claims(auth_env) -> None:
    app, client, _, _ = auth_env
    resp = _register(client)
    assert resp.status_code == 201
    body = resp.get_json()

    assert "password_hash" not in body["user"]
    assert body["user"]["email"] == "alice@example.com"
    assert body["user"]["role"] == "CUSTOMER"
    assert body["token_type"] == "Bearer"
    assert body["expires_in"] == app.config["JWT_ACCESS_EXPIRES_SECONDS"]

    access_claims = jwt.decode(
        body["access_token"], app.config["JWT_SECRET_KEY"], algorithms=["HS256"]
    )
    refresh_claims = jwt.decode(
        body["refresh_token"], app.config["JWT_SECRET_KEY"], algorithms=["HS256"]
    )
    assert access_claims["type"] == "access"
    assert refresh_claims["type"] == "refresh"
    assert access_claims["jti"] != refresh_claims["jti"]
    assert access_claims["sub"] == body["user"]["user_id"]
    assert access_claims["role"] == "CUSTOMER"
    assert access_claims["exp"] - access_claims["iat"] == app.config["JWT_ACCESS_EXPIRES_SECONDS"]
    assert refresh_claims["exp"] - refresh_claims["iat"] == app.config["JWT_REFRESH_EXPIRES_SECONDS"]


@pytest.mark.parametrize(
    "overrides",
    [
        {"email": "not-an-email"},
        {"password": "short1"},
        {"password": "onlyletters"},
        {"password": "1234567890"},
        {"full_name": "A"},
        {"role": "admin"},
        {"role": "ADMIN"},
        {"role": "SUPERUSER"},
        {"is_admin": True},
    ],
)
def test_register_validation_and_role_escalation_rejected(auth_env, overrides) -> None:
    _, client, _, _ = auth_env
    resp = _register(client, **overrides)
    assert resp.status_code == 400
    err = resp.get_json()["error"]
    assert err["code"] == "BAD_REQUEST"
    assert err["request_id"].startswith("req_")


def test_register_duplicate_email_returns_409(auth_env) -> None:
    _, client, _, _ = auth_env
    first = _register(client, email="dup@example.com")
    second = _register(client, email="DUP@example.com")
    assert first.status_code == 201
    assert second.status_code == 409
    assert second.get_json()["error"]["code"] == "CONFLICT"


def test_login_success_and_seeded_user_compatibility(auth_env) -> None:
    _, client, _, items = auth_env

    # Load infra/seed_db.py directly to guarantee login compatibility with seeded Argon2 users.
    seed_path = Path(__file__).resolve().parent.parent.parent / "infra" / "seed_db.py"
    spec = importlib.util.spec_from_file_location("seed_db_mod", seed_path)
    assert spec and spec.loader
    seed_mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(seed_mod)

    demo_pw = "DemoUser123!"
    pw_hash = PasswordHasher().hash(demo_pw)
    for seeded in seed_mod.get_seed_users(pw_hash, "2026-12-21T00:00:00Z"):
        items[seeded["user_id"]] = seeded
        items[f"EMAIL#{seeded['email']}"] = {"user_id": f"EMAIL#{seeded['email']}"}

    resp = client.post(
        "/api/v1/auth/login",
        json={"email": "customer@demo.local", "password": demo_pw},
    )
    assert resp.status_code == 200
    body = resp.get_json()
    assert body["user"]["user_id"] == "usr_cust_01"
    assert body["user"]["role"] == "CUSTOMER"
    assert "password_hash" not in body["user"]


def test_login_invalid_credentials_generic_401(auth_env) -> None:
    _, client, _, _ = auth_env
    assert _register(client, email="bob@example.com", password="ValidPassword1").status_code == 201

    bad_pw = client.post(
        "/api/v1/auth/login", json={"email": "bob@example.com", "password": "WrongPassword9"}
    )
    bad_email = client.post(
        "/api/v1/auth/login", json={"email": "nobody@example.com", "password": "WrongPassword9"}
    )
    assert bad_pw.status_code == 401
    assert bad_email.status_code == 401
    assert bad_pw.get_json()["error"]["message"] == bad_email.get_json()["error"]["message"]


def test_me_auth_and_token_type_and_expiry_and_rbac(auth_env) -> None:
    app, client, _, _ = auth_env
    reg = _register(client, role="CUSTOMER").get_json()
    access = reg["access_token"]
    refresh = reg["refresh_token"]

    # Valid access token on /me
    ok = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access}"})
    assert ok.status_code == 200
    assert "password_hash" not in ok.get_json()["user"]

    # Missing / malformed / wrong-type / expired tokens
    assert client.get("/api/v1/auth/me").status_code == 401
    assert client.get("/api/v1/auth/me", headers={"Authorization": "Basic abc"}).status_code == 401
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {refresh}"}).status_code == 401

    expired = jwt.encode(
        {
            "sub": reg["user"]["user_id"],
            "role": "CUSTOMER",
            "type": "access",
            "jti": "expired-jti",
            "iat": int(time.time()) - 1000,
            "exp": int(time.time()) - 10,
        },
        app.config["JWT_SECRET_KEY"],
        algorithm="HS256",
    )
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {expired}"}).status_code == 401

    # RBAC: CUSTOMER denied on RESTAURANT-only route (403); RESTAURANT allowed (200)
    denied = client.get("/api/v1/test-owner-only", headers={"Authorization": f"Bearer {access}"})
    assert denied.status_code == 403

    owner_reg = _register(client, email="owner2@example.com", role="RESTAURANT").get_json()
    allowed = client.get(
        "/api/v1/test-owner-only",
        headers={"Authorization": f"Bearer {owner_reg['access_token']}"},
    )
    assert allowed.status_code == 200


def test_refresh_rotation_replay_and_wrong_type(auth_env) -> None:
    _, client, fake_redis, _ = auth_env
    reg = _register(client).get_json()
    old_refresh = reg["refresh_token"]
    old_access = reg["access_token"]

    # Access token cannot call /refresh
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": old_access}).status_code == 401

    # Valid refresh rotates tokens and revokes consumed refresh jti with TTL
    rotated = client.post("/api/v1/auth/refresh", json={"refresh_token": old_refresh})
    assert rotated.status_code == 200
    body = rotated.get_json()
    assert body["refresh_token"] != old_refresh
    old_jti = _decode_unverified(old_refresh)["jti"]
    assert f"jwt:blocklist:{old_jti}" in fake_redis.store
    assert fake_redis.ttls[f"jwt:blocklist:{old_jti}"] > 0

    # Replay of consumed refresh token fails with 401
    replay = client.post("/api/v1/auth/refresh", json={"refresh_token": old_refresh})
    assert replay.status_code == 401


def test_logout_revokes_access_and_refresh_tokens(auth_env) -> None:
    _, client, _, _ = auth_env
    reg = _register(client).get_json()
    access = reg["access_token"]
    refresh = reg["refresh_token"]

    out = client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": f"Bearer {access}"},
        json={"refresh_token": refresh},
    )
    assert out.status_code == 200

    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access}"}).status_code == 401
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": refresh}).status_code == 401


def test_redis_outage_fails_closed_503(auth_env) -> None:
    _, client, fake_redis, _ = auth_env
    reg = _register(client).get_json()
    fake_redis.fail = True

    me_resp = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {reg['access_token']}"},
    )
    refresh_resp = client.post("/api/v1/auth/refresh", json={"refresh_token": reg["refresh_token"]})
    assert me_resp.status_code == 503
    assert refresh_resp.status_code == 503


def test_rate_limit_and_proxy_fix_spoof_protection(auth_env) -> None:
    _, client, _, _ = auth_env

    # Spoofing the leftmost X-Forwarded-For IP must NOT bypass the limit (ProxyFix x_for=1).
    for attempt in range(3):
        resp = client.post(
            "/api/v1/auth/login",
            json={"email": "nobody@example.com", "password": "WrongPassword1"},
            headers={"X-Forwarded-For": f"10.0.0.{attempt}, 203.0.113.42"},
        )
        assert resp.status_code == 401

    limited = client.post(
        "/api/v1/auth/login",
        json={"email": "nobody@example.com", "password": "WrongPassword1"},
        headers={"X-Forwarded-For": "10.0.0.99, 203.0.113.42"},
    )
    assert limited.status_code == 429
    assert "Retry-After" in limited.headers
    assert limited.get_json()["error"]["code"] == "TOO_MANY_REQUESTS"


def test_routes_and_services_do_not_import_boto3() -> None:
    backend_app = Path(__file__).resolve().parent.parent / "app"
    for folder in (backend_app / "routes", backend_app / "services"):
        for py_file in folder.rglob("*.py"):
            tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    for alias in node.names:
                        assert alias.name.split(".")[0] not in {"boto3", "botocore"}, py_file
                elif isinstance(node, ast.ImportFrom) and node.module:
                    assert node.module.split(".")[0] not in {"boto3", "botocore"}, py_file


def test_default_region_is_ap_south_2() -> None:
    config_path = Path(__file__).resolve().parent.parent / "app" / "config.py"
    source = config_path.read_text(encoding="utf-8")
    assert 'os.getenv("AWS_REGION", "ap-south-2")' in source
