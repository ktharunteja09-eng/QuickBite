# REST API & WebSocket Contract (v2)

## 1. Global Conventions
- **Base URL:** `/api/v1`
- **Auth Header:** `Authorization: Bearer <access_token>` (15-min expiry)
- **Pagination:** List endpoints accept `?limit=20&cursor=<base64_LastEvaluatedKey>` and return `{ "items": [...], "next_cursor": "..." | null }`.
- **Standard Error Format:**
```json
{
  "error": {
    "code": "CONFLICT",
    "message": "Order has already been claimed by another rider.",
    "request_id": "req_a1b2c3d4"
  }
}
```
- **HTTP Status Codes:** `200 OK`, `201 Created`, `400 Bad Request`, `401 Unauthorized`, `403 Forbidden`, `404 Not Found`, `409 Conflict`, `422 Unprocessable Entity`, `429 Too Many Requests`.

---

## 2. Authentication & Health Endpoints

| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Strict liveness check (`{ "status": "ok" }`). Zero Redis/DynamoDB calls. |
| `GET` | `/api/health/ready` | Internal Only (Caddy returns `404`) | Readiness check verifying Redis PING and DynamoDB connectivity via repository layer. |
| `POST` | `/auth/register` | Public (Rate-limited) | Creates user with `TransactWriteItems` email uniqueness check. Accepts `role` (`CUSTOMER`, `RESTAURANT`, `RIDER`). |
| `POST` | `/auth/login` | Public (Rate-limited) | Verifies Argon2 hash (in gevent threadpool). Returns `access_token` (15m) + `refresh_token` (7d with `jti`). |
| `POST` | `/auth/refresh` | Refresh Token | Rotates refresh token: blocklists old `jti` in Redis AOF and issues a new pair. |
| `POST` | `/auth/logout` | Any Authenticated | Adds current access & refresh `jti` to Redis AOF blocklist until expiry. |
| `GET` | `/auth/me` | Any Authenticated | Returns current user profile. |

---

## 3. Restaurant & Menu Endpoints

| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/restaurants` | Public | Queries `status-rating-index` (`is_open="OPEN"`), sorted by rating desc. Paginated. |
| `GET` | `/restaurants/mine` | `RESTAURANT` | Queries `owner-index` for all restaurants owned by `current_user`. |
| `GET` | `/restaurants/:id` | Public | Single `Query` on `Restaurants` base table returning `META` + all `ITEM#` records (with presigned GET image URLs). |
| `POST` | `/restaurants` | `RESTAURANT` | Creates a new restaurant `META` record. |
| `PATCH` | `/restaurants/:id` | `RESTAURANT` (Owner) | Updates `is_open`, `avg_prep_mins`, or profile details. |
| `POST` | `/restaurants/:id/menu` | `RESTAURANT` (Owner) | Adds a new `ITEM#<uuid>` record. |
| `PATCH` | `/restaurants/:id/menu/:item_id` | `RESTAURANT` (Owner) | Atomically updates price, availability, or details of one `ITEM#`. |
| `DELETE` | `/restaurants/:id/menu/:item_id` | `RESTAURANT` (Owner) | Deletes `ITEM#<item_id>` from DynamoDB. |
| `POST` | `/restaurants/:id/upload-url` | `RESTAURANT` (Owner) | Returns an S3 **Presigned POST** payload restricted to `menu/:id/*`, `image/*`, max `5 MB`. |

---

## 4. Order Endpoints

### `POST /orders` (`CUSTOMER`)
- **Headers:** `Idempotency-Key: <client-uuid>` (prevents duplicate orders on double-click; cached in Redis for 10 mins).
- **Server Validations:**
  1. Verifies restaurant `is_open == "OPEN"`.
  2. Verifies every requested `item_id` exists and `is_available == true`, calculating totals server-side from DynamoDB prices (never trusting client totals).
  3. Computes `eta_minutes = restaurant.avg_prep_mins + ceil(haversine_km(rest, cust) / 20 * 60) + 5`.
- **Request Body:**
```json
{
  "restaurant_id": "rst_101",
  "payment_method": "COD",
  "delivery_address": { "street": "12 MG Road, Sector 4", "lat": 13.6288, "lng": 79.4192 },
  "items": [{ "item_id": "itm_01", "quantity": 2 }]
}
```
- **Response (`201 Created`):** Full created order object (frontend caches this directly to avoid GSI eventual consistency delay).

### Other Order Endpoints
| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/orders/my` | `CUSTOMER` | Queries `customer-orders-index` (paginated, newest first). |
| `GET` | `/orders/:id` | Owner (`CUSTOMER`, `RESTAURANT`, or assigned `RIDER`) | Base table `GetItem` + live `rider_location` merged from Redis. |
| `GET` | `/orders/restaurant/:id` | `RESTAURANT` (Owner) | Queries `restaurant-orders-index` filtered by `?status=PLACED` (active queue) or all. |
| `PATCH` | `/orders/:id/status` | `RESTAURANT` / `CUSTOMER` | Enforces strict FSM (`CONFIRMED`, `REJECTED`, `CANCELLED`, `PREPARING`, `READY_FOR_PICKUP`) with atomic `ConditionExpression`. |

---

## 5. Delivery & Rider Endpoints

| Method | Endpoint | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/delivery/available` | `RIDER` | Queries `status-orders-index` (`READY_FOR_PICKUP`). **Stripped of customer PII** (returns only `order_id`, `restaurant_name`, `restaurant_location`, `delivery_fee`, `eta_minutes`). |
| `GET` | `/delivery/my` | `RIDER` | Queries `rider-orders-index` for active and completed deliveries. |
| `POST` | `/delivery/:id/claim` | `RIDER` | Atomic `READY_FOR_PICKUP` → `RIDER_ASSIGNED`. Returns full order including customer address/phone on `200 OK`, or `409 Conflict` if already claimed. |
| `POST` | `/delivery/:id/pickup` | `RIDER` (Assigned) | Atomic `RIDER_ASSIGNED` → `PICKED_UP` (`ConditionExpression`: `rider_id = caller`). |
| `POST` | `/delivery/:id/complete` | `RIDER` (Assigned) | Atomic `PICKED_UP` → `DELIVERED` (`ConditionExpression`: `rider_id = caller`). |
| `POST` | `/delivery/:id/location` | `RIDER` (Assigned) | Body: `{ "lat": 13.6320, "lng": 79.4220 }`. Writes to Redis (`rider:loc:<id>`) and emits `rider:location` via Socket.IO. |

---

## 6. WebSocket (Socket.IO) Contract

### Connection & Authentication
- Client connects with `auth: { token: "<access_token>" }`.
- Server validates JWT on `connect`; rejects invalid/blocklisted tokens.
- **Token Expiry Handling:** When the frontend refreshes its 15-min JWT via `/auth/refresh`, it emits `auth:refresh` `{ token }` (or reconnects with the new token) so long-lived kitchen/rider sessions stay authenticated.

### Rooms & Server-Side Authorization
| Client Emit | Payload | Server Verification |
| :--- | :--- | :--- |
| `join_order` | `{ "order_id": "ord_..." }` | Fetches order; allows join **only** if `caller` is `customer_id`, `owner_id`, or assigned `rider_id`. |
| `join_restaurant` | `{ "restaurant_id": "rst_..." }` | Allows join **only** if `role == RESTAURANT` and `owner_id == caller`. |
| `join_riders_pool` | `{}` | Allows join **only** if `role == RIDER`. |

### Server-Emitted Events
| Event Name | Target Room(s) | Trigger & Payload |
| :--- | :--- | :--- |
| `order:created` | `restaurant:<id>` | New `PLACED` order summary (triggers kitchen audio chime). |
| `order:updated` | `order:<id>`, `restaurant:<id>` | Any FSM status transition (`{ order_id, status, updated_at, rider_name? }`). |
| `order:cancelled` | `restaurant:<id>`, `order:<id>` | Customer cancels a `PLACED` order (`{ order_id, status: "CANCELLED" }`). |
| `order:ready` | `riders_pool` | Order hits `READY_FOR_PICKUP` (PII-stripped summary). |
| `order:claimed` | `riders_pool` | Rider claims an order (`{ order_id }`) — immediately removes it from all other riders' screens. |
| `rider:location` | `order:<id>` | Live GPS coordinates (`{ order_id, lat, lng, updated_at }`) streamed from Redis/Rider endpoint. |