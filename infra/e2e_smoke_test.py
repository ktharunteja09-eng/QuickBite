#!/usr/bin/env python3
"""Live full-stack end-to-end smoke suite against the running Docker stack.

Tests all 4 portals' API contracts, static assets, RBAC/security guards,
stock control, and full order lifecycle against http://localhost (ASCII only).

Usage:
    python infra/e2e_smoke_test.py --base-url http://localhost
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.request
import uuid
from typing import Any


class HttpResult:
    def __init__(self, status: int, body: bytes, headers: dict[str, str]) -> None:
        self.status = status
        self.body = body
        self.headers = {k.lower(): v for k, v in headers.items()}

    def json(self) -> Any:
        return json.loads(self.body.decode("utf-8"))


def request_http(
    base_url: str,
    method: str,
    path: str,
    *,
    token: str | None = None,
    payload: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
) -> HttpResult:
    url = f"{base_url.rstrip('/')}{path}"
    req_headers: dict[str, str] = {"Accept": "application/json"}
    if token:
        req_headers["Authorization"] = f"Bearer {token}"
    if headers:
        req_headers.update(headers)

    data: bytes | None = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        req_headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, data=data, method=method.upper(), headers=req_headers)
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return HttpResult(resp.status, resp.read(), dict(resp.headers))
    except urllib.error.HTTPError as exc:
        return HttpResult(exc.code, exc.read(), dict(exc.headers))


def assert_status(res: HttpResult, expected: int | tuple[int, ...], label: str) -> Any:
    allowed = (expected,) if isinstance(expected, int) else expected
    if res.status not in allowed:
        preview = res.body.decode("utf-8", errors="replace")[:300]
        raise AssertionError(
            f"[FAIL] {label}: expected HTTP {allowed}, got {res.status} -> {preview}"
        )
    if res.body and "application/json" in res.headers.get("content-type", ""):
        return res.json()
    return res.body


def login_or_register(
    base_url: str,
    *,
    email: str,
    password: str,
    full_name: str,
    role: str,
    phone: str = "9876543210",
) -> tuple[str, dict[str, Any]]:
    res = request_http(
        base_url,
        "POST",
        "/api/v1/auth/login",
        payload={"email": email, "password": password},
    )
    if res.status == 200:
        data = res.json()
        return data["access_token"], data["user"]

    reg = request_http(
        base_url,
        "POST",
        "/api/v1/auth/register",
        payload={
            "full_name": full_name,
            "email": email,
            "phone": phone,
            "password": password,
            "role": role,
        },
    )
    data = assert_status(reg, (200, 201), f"register {email}")
    return data["access_token"], data["user"]


def step(msg: str) -> None:
    print(f"[PASS] {msg}")


def run_suite(base_url: str) -> None:
    print(f"Running QuickBite live E2E smoke suite against {base_url}")

    # 1. Storefront & Static Assets
    health = assert_status(request_http(base_url, "GET", "/api/health"), 200, "GET /api/health")
    assert health.get("status") == "ok", f"Unexpected health body: {health}"
    step("Health liveness /api/health -> 200")

    rst_res = assert_status(
        request_http(base_url, "GET", "/api/v1/restaurants?limit=50"),
        200,
        "GET /api/v1/restaurants?limit=50",
    )
    restaurants = rst_res.get("items", [])
    assert len(restaurants) == 12, f"Expected 12 restaurants, found {len(restaurants)}"
    covers = set()
    for rst in restaurants:
        assert rst.get("min_price") is not None, f"Missing min_price on {rst['name']}"
        assert rst.get("item_count"), f"Missing item_count on {rst['name']}"
        assert rst.get("featured_items"), f"Missing featured_items on {rst['name']}"
        cover_url = rst.get("cover_image_url")
        assert cover_url, f"Missing cover_image_url on {rst['name']}"
        covers.add(cover_url)
        img_res = request_http(base_url, "GET", cover_url)
        assert_status(img_res, 200, f"cover {cover_url}")
    assert len(covers) == 12, f"Expected 12 distinct cover URLs, got {len(covers)}"
    step("All 12 restaurants loaded with summary fields + 12 distinct HTTP 200 cover images")

    for ui_asset in (
        "/images/ui/hero-feast.webp",
        "/images/ui/hero-christmas.webp",
        "/images/ui/auth-feast.webp",
        "/images/ui/auth-christmas.webp",
        "/images/ui/cat-all.webp",
        "/favicon.svg",
        "/favicon.ico",
    ):
        res = request_http(base_url, "GET", ui_asset)
        assert_status(res, 200, f"GET {ui_asset}")
        ct = res.headers.get("content-type", "")
        assert "text/html" not in ct, f"SPA fallback leaked HTML for {ui_asset} ({ct})"
    step("UI images and favicons return HTTP 200 with binary/SVG content types")

    for term in ("biryani", "dosa"):
        s_res = assert_status(
            request_http(base_url, "GET", f"/api/v1/search?q={term}"),
            200,
            f"GET /api/v1/search?q={term}",
        )
        assert len(s_res.get("dishes", [])) > 0, f"Search '{term}' returned 0 dishes"
    step("Zero-scan search returns matching dishes for 'biryani' and 'dosa'")

    # 2. Partner Menu & Stock Control (Vaibhav Grand)
    owner_token, _ = login_or_register(
        base_url,
        email="vaibhav.owner@example.com",
        password="DevOwner#2026",
        full_name="Vaibhav Owner",
        role="RESTAURANT",
    )
    mine = assert_status(
        request_http(base_url, "GET", "/api/v1/restaurants/mine", token=owner_token),
        200,
        "GET /restaurants/mine",
    )
    vaibhav = next(
        (r for r in mine["items"] if "Vaibhav" in r["name"]),
        None,
    )
    assert vaibhav is not None, "Vaibhav Grand not found under vaibhav.owner@example.com"
    rid = vaibhav["restaurant_id"]

    # Check both /restaurants/<id> and /restaurants/<id>/menu return all 130 items
    detail = assert_status(
        request_http(base_url, "GET", f"/api/v1/restaurants/{rid}", token=owner_token),
        200,
        f"GET /restaurants/{rid}",
    )
    menu_endpoint = assert_status(
        request_http(base_url, "GET", f"/api/v1/restaurants/{rid}/menu", token=owner_token),
        200,
        f"GET /restaurants/{rid}/menu",
    )
    assert len(detail["menu"]) == 130, f"Expected 130 items on detail, got {len(detail['menu'])}"
    assert len(menu_endpoint["items"]) == 130, (
        f"Expected 130 items on /menu, got {len(menu_endpoint['items'])}"
    )

    # Confirm DashboardPage limit=50 orders call works cleanly
    assert_status(
        request_http(base_url, "GET", f"/api/v1/orders/restaurant/{rid}?limit=50", token=owner_token),
        200,
        f"GET /orders/restaurant/{rid}?limit=50",
    )
    step("Vaibhav Grand partner detail & /menu both return all 130 items cleanly")

    # Toggle 1 dish Sold Out -> visible to owner & marked unavailable -> toggle back True
    sample_dish = next(item for item in detail["menu"] if item.get("is_available", True))
    sample_id = sample_dish["item_id"]
    assert_status(
        request_http(
            base_url,
            "PATCH",
            f"/api/v1/restaurants/{rid}/menu/{sample_id}",
            token=owner_token,
            payload={"is_available": False},
        ),
        200,
        "Toggle dish Sold Out",
    )
    after_toggle = assert_status(
        request_http(base_url, "GET", f"/api/v1/restaurants/{rid}/menu", token=owner_token),
        200,
        "Verify Sold Out stays visible to owner",
    )
    toggled_row = next(i for i in after_toggle["items"] if i["item_id"] == sample_id)
    assert toggled_row["is_available"] is False, "Dish availability did not flip to False"
    step("Dish availability toggle (Sold Out) persists and remains visible in owner stock list")

    # Negative check: Customer cannot order unavailable item
    cust_token, _ = login_or_register(
        base_url,
        email="e2e.customer@example.com",
        password="E2ECustomer#2026",
        full_name="E2E Customer",
        role="CUSTOMER",
    )
    rst_loc = detail["restaurant"]["location"]
    bad_order = request_http(
        base_url,
        "POST",
        "/api/v1/orders",
        token=cust_token,
        headers={"Idempotency-Key": str(uuid.uuid4())},
        payload={
            "restaurant_id": rid,
            "payment_method": "COD",
            "delivery_address": {
                "street": "Near Renigunta Circle",
                "lat": rst_loc["lat"],
                "lng": rst_loc["lng"],
            },
            "items": [{"item_id": sample_id, "quantity": 1}],
        },
    )
    assert_status(bad_order, (400, 409), "Ordering unavailable dish rejected")

    # Restore dish availability back to True
    assert_status(
        request_http(
            base_url,
            "PATCH",
            f"/api/v1/restaurants/{rid}/menu/{sample_id}",
            token=owner_token,
            payload={"is_available": True},
        ),
        200,
        "Restore dish Available",
    )
    step("Ordering Sold Out dish rejected (409) and original availability restored")

    # Create temporary dish (131) and clean it up (130)
    temp_res = assert_status(
        request_http(
            base_url,
            "POST",
            f"/api/v1/restaurants/{rid}/menu",
            token=owner_token,
            payload={
                "name": "E2E Temp Special",
                "description": "Smoke check item",
                "price": 199,
                "category": "Starters",
                "is_veg": True,
                "is_available": True,
            },
        ),
        201,
        "Create temp dish",
    )
    temp_id = temp_res["item"]["item_id"]
    after_add = assert_status(
        request_http(base_url, "GET", f"/api/v1/restaurants/{rid}/menu", token=owner_token),
        200,
        "Verify count 131",
    )
    assert after_add["total"] == 131, f"Expected 131 after create, got {after_add['total']}"
    assert_status(
        request_http(
            base_url,
            "DELETE",
            f"/api/v1/restaurants/{rid}/menu/{temp_id}",
            token=owner_token,
        ),
        200,
        "Delete temp dish",
    )
    after_del = assert_status(
        request_http(base_url, "GET", f"/api/v1/restaurants/{rid}/menu", token=owner_token),
        200,
        "Verify count back to 130",
    )
    assert after_del["total"] == 130, f"Expected 130 after delete, got {after_del['total']}"
    step("Temp dish create (131) & cleanup delete (130) verified")

    # Toggle kitchen CLOSED -> verify -> restore OPEN
    assert_status(
        request_http(
            base_url,
            "PATCH",
            f"/api/v1/restaurants/{rid}",
            token=owner_token,
            payload={"is_open": "CLOSED"},
        ),
        200,
        "Close kitchen",
    )
    closed_detail = assert_status(
        request_http(base_url, "GET", f"/api/v1/restaurants/{rid}"),
        200,
        "Verify kitchen CLOSED",
    )
    assert closed_detail["restaurant"]["is_open"] == "CLOSED"
    assert_status(
        request_http(
            base_url,
            "PATCH",
            f"/api/v1/restaurants/{rid}",
            token=owner_token,
            payload={"is_open": "OPEN"},
        ),
        200,
        "Re-open kitchen",
    )
    step("Kitchen OPEN/CLOSED toggle verified and restored to OPEN")

    # 3. Full Live Order Lifecycle (Customer -> Partner -> Rider -> DELIVERED)
    high_value_dish = next(
        (i for i in detail["menu"] if i.get("is_available", True) and int(i["price"]) >= 500),
        sample_dish,
    )
    qty = 1 if int(high_value_dish["price"]) >= 499 else max(2, 500 // int(high_value_dish["price"]) + 1)
    created_res = assert_status(
        request_http(
            base_url,
            "POST",
            "/api/v1/orders",
            token=cust_token,
            headers={"Idempotency-Key": str(uuid.uuid4())},
            payload={
                "restaurant_id": rid,
                "payment_method": "COD",
                "delivery_address": {
                    "street": "E2E Smoke Pin, Renigunta",
                    "lat": rst_loc["lat"],
                    "lng": rst_loc["lng"],
                },
                "items": [{"item_id": high_value_dish["item_id"], "quantity": qty}],
            },
        ),
        201,
        "Customer places >=499 COD order",
    )
    order = created_res["order"]
    oid = order["order_id"]
    assert order["status"] == "PLACED"
    assert order["subtotal"] >= 499
    assert order.get("free_item"), f"Expected complimentary free_item on >=499 order: {order}"
    step(f"Customer placed order {oid} (subtotal={order['subtotal']}, free_item={order['free_item']})")

    # Security & negative checks before completing
    unauth = request_http(base_url, "GET", "/api/v1/orders/my")
    assert_status(unauth, 401, "Unauthenticated /orders/my -> 401")
    forbid_status = request_http(
        base_url,
        "PATCH",
        f"/api/v1/orders/{oid}/status",
        token=cust_token,
        payload={"status": "CONFIRMED"},
    )
    assert_status(forbid_status, 403, "Customer cannot confirm order -> 403")
    forbid_menu = request_http(
        base_url,
        "POST",
        f"/api/v1/restaurants/{rid}/menu",
        token=cust_token,
        payload={
            "name": "Unauthorized Dish",
            "description": "",
            "price": 100,
            "category": "Starters",
            "is_veg": True,
            "is_available": True,
        },
    )
    assert_status(forbid_menu, 403, "Customer cannot edit menu -> 403")
    step("Security & RBAC guards verified (401 unauthenticated, 403 unauthorized roles)")

    # Owner accepts (PLACED -> CONFIRMED -> PREPARING -> READY_FOR_PICKUP)
    owner_orders = assert_status(
        request_http(base_url, "GET", f"/api/v1/orders/restaurant/{rid}?limit=50", token=owner_token),
        200,
        "Owner lists orders",
    )
    assert any(o["order_id"] == oid for o in owner_orders["items"]), "Placed order missing in owner queue"

    for next_st in ("CONFIRMED", "PREPARING", "READY_FOR_PICKUP"):
        assert_status(
            request_http(
                base_url,
                "PATCH",
                f"/api/v1/orders/{oid}/status",
                token=owner_token,
                payload={"status": next_st},
            ),
            200,
            f"Partner moves order to {next_st}",
        )
    step("Partner accepted, prepared, and marked order READY_FOR_PICKUP")

    # Two riders race to claim
    rider1_token, _ = login_or_register(
        base_url,
        email="e2e.rider1@example.com",
        password="E2ERider1#2026",
        full_name="E2E Rider One",
        role="RIDER",
    )
    rider2_token, _ = login_or_register(
        base_url,
        email="e2e.rider2@example.com",
        password="E2ERider2#2026",
        full_name="E2E Rider Two",
        role="RIDER",
    )

    avail = assert_status(
        request_http(base_url, "GET", "/api/v1/delivery/available", token=rider1_token),
        200,
        "Rider 1 lists available pickups",
    )
    assert any(o["order_id"] == oid for o in avail["items"]), "Order missing from rider pool"

    assert_status(
        request_http(base_url, "POST", f"/api/v1/delivery/{oid}/claim", token=rider1_token),
        200,
        "Rider 1 claims order",
    )
    double_claim = request_http(
        base_url, "POST", f"/api/v1/delivery/{oid}/claim", token=rider2_token
    )
    assert_status(double_claim, (400, 409), "Rider 2 double-claim rejected with 409")
    step("Rider 1 claimed order; Rider 2 double-claim rejected atomically (409)")

    # Rider picks up (PICKED_UP), sends GPS ping, completes (DELIVERED)
    assert_status(
        request_http(base_url, "POST", f"/api/v1/delivery/{oid}/pickup", token=rider1_token),
        200,
        "Rider 1 confirms pickup (PICKED_UP)",
    )
    assert_status(
        request_http(
            base_url,
            "POST",
            f"/api/v1/delivery/{oid}/location",
            token=rider1_token,
            payload={"lat": rst_loc["lat"] + 0.001, "lng": rst_loc["lng"] + 0.001, "speed_kmh": 25},
        ),
        200,
        "Rider 1 posts live GPS ping",
    )
    assert_status(
        request_http(base_url, "POST", f"/api/v1/delivery/{oid}/complete", token=rider1_token),
        200,
        "Rider 1 completes delivery (DELIVERED)",
    )
    step("Rider 1 confirmed pickup, sent GPS ping, and marked DELIVERED")

    # Customer & Owner verify final state
    cust_detail = assert_status(
        request_http(base_url, "GET", f"/api/v1/orders/{oid}", token=cust_token),
        200,
        "Customer verifies DELIVERED receipt",
    )
    assert cust_detail["order"]["status"] == "DELIVERED"
    assert cust_detail["order"]["total_amount"] == order["total_amount"]

    owner_final = assert_status(
        request_http(base_url, "GET", f"/api/v1/orders/restaurant/{rid}?limit=50", token=owner_token),
        200,
        "Owner verifies completed order in history",
    )
    assert any(
        o["order_id"] == oid and o["status"] == "DELIVERED" for o in owner_final["items"]
    )
    step("Customer and Owner both observe DELIVERED final state and receipt")
    print("ALL E2E SMOKE CHECKS PASSED CLEANLY.")


def main() -> int:
    parser = argparse.ArgumentParser(description="Live QuickBite E2E smoke test suite")
    parser.add_argument("--base-url", default="http://localhost", help="Stack base URL")
    args = parser.parse_args()
    try:
        run_suite(args.base_url)
        return 0
    except AssertionError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except Exception as exc:  # pragma: no cover
        print(f"[ERROR] Unexpected smoke test failure: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
