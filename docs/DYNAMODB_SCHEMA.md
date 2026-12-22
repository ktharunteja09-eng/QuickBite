# Amazon DynamoDB Schema & Access Patterns (v2)

## 1. Strict Engineering Rules
1. **Zero Table Scans:** Every query uses `GetItem`, `Query`, or `TransactWriteItems` against a Base Table or GSI.
2. **Decimal Serialization (Critical):** Boto3 rejects Python `float` types with `TypeError`. All repository writes must convert `float` (`lat`, `lng`, `rating`, `price`, `total_amount`) to `Decimal(str(val))`, and convert `Decimal` back to `float` in response serializers.
3. **Omit Unassigned Attributes:** Never write `"rider_id": null` on order creation. Omitting `rider_id` is mandatory for `ConditionExpression="attribute_not_exists(rider_id)"` to work.
4. **Lean GSI Projections:** Avoid `ALL` projections on write-heavy tables to prevent 5x write amplification and accidental PII leaks.
5. **Live GPS in Redis:** Rider coordinates are stored in Redis (`rider:loc:<order_id>`, TTL 2h) and broadcast via Socket.IO—never written to DynamoDB on every GPS tick.
6. **Eventual Consistency Awareness:** GSIs are eventually consistent. Immediately after `POST /orders`, the frontend must render the returned order object from the POST response rather than relying on an immediate GSI query.

---

## 2. Table Definitions

> **Physical Table Naming Convention:** All table names are lowercase and derived from `RESOURCE_PREFIX` (default: `quickbite`):
> - `Users` → `{RESOURCE_PREFIX}-users`
> - `Restaurants` → `{RESOURCE_PREFIX}-restaurants`
> - `Orders` → `{RESOURCE_PREFIX}-orders`
>
> Optional overrides (`DYNAMODB_USERS_TABLE`, `DYNAMODB_RESTAURANTS_TABLE`, `DYNAMODB_ORDERS_TABLE`) are supported via environment variables. Runtime mode uses `APP_ENV` (`development` | `production` | `testing`), and custom CloudWatch metrics use `CLOUDWATCH_NAMESPACE` (default: `{RESOURCE_PREFIX}`).

### Table 1: `Users` (`{RESOURCE_PREFIX}-users`)
Stores user profiles and email uniqueness lock items.

- **Partition Key (PK):** `user_id` (`S` — `usr_<uuid>` OR `EMAIL#<lowercased_email>` for uniqueness lock items)
- **Sort Key (SK):** None
- **GSI 1 (`email-index`):**
  - **PK:** `email` (`S`)
  - **Projection:** `ALL` (Used for login lookup)

**Atomic Email Uniqueness (`TransactWriteItems`):**
Registration writes two items in a single transaction:
1. `Put` lock item `{ "user_id": "EMAIL#arjun@example.com" }` with `ConditionExpression="attribute_not_exists(user_id)"`.
2. `Put` user profile `{ "user_id": "usr_8f9a2b1c", "email": "arjun@example.com", ... }`.
If the email exists, DynamoDB aborts the transaction and Flask returns `409 Conflict`.

---

### Table 2: `Restaurants` (`{RESOURCE_PREFIX}-restaurants`, Composite Key for Atomic Menu Edits)
Uses a single-table `PK/SK` pattern so updating or deleting a single dish is an atomic item operation instead of rewriting an entire embedded array.

- **Partition Key (PK):** `restaurant_id` (`S` — e.g., `rst_101`)
- **Sort Key (SK):** `entity_key` (`S` — `"META"` for restaurant profile, `"ITEM#<item_id>"` for menu items)
- **GSI 1 (`owner-index`):**
  - **PK:** `owner_id` (`S`)
  - **SK:** `restaurant_id` (`S`)
  - **Projection:** `INCLUDE` (`name`, `cuisine`, `is_open`, `rating`, `rating_count`, `cover_image_key`) — only populated on `META` items (sparse GSI).
- **GSI 2 (`status-rating-index`):**
  - **PK:** `is_open` (`S` — `"OPEN"` or `"CLOSED"`, only on `META` items)
  - **SK:** `rating` (`N` — default `0`)
  - **Projection:** `INCLUDE` (`name`, `cuisine`, `avg_prep_mins`, `location`, `cover_image_key`, `rating_count`, `delivery_radius_km`, `packing_fee`, `free_delivery_within_km`, `free_item_threshold`, `free_item_name`, `opens_at`, `closes_at`) — excludes menu items to keep list payloads tiny.

**`META` Item Fields:**
- `delivery_radius_km` (`N`, default `10`) — maximum Haversine delivery distance; orders outside are rejected with `422`.
- `packing_fee` (`N`, default `0`) — flat per-order packing fee added server-side.
- `free_delivery_within_km` (`N`, default `0`) — when `> 0` and Haversine distance `<= free_delivery_within_km`, `delivery_fee` is `0`.
- `free_item_threshold` (`N`, optional) — when set (`> 0`) and `subtotal >= free_item_threshold`, `free_item_name` is attached to the order.
- `free_item_name` (`S`, optional) — complimentary item label granted when threshold is met.
- `opens_at`, `closes_at` (`S`, optional `"HH:MM"` 24-hour local hours).
- `rating` (`N`, default `0`), `rating_count` (`N`, default `0`), `rating_sum` (`N`, default `0`, internal atomic accumulator used to compute running average `rating`).
- Derived menu summary fields maintained automatically on menu writes (zero scans): `min_price` (`N`, lowest available item price), `is_pure_veg` (`BOOL`, `true` when at least one available item exists and all available items are vegetarian), `item_count` (`N`, total menu items), `featured_items` (`L`, up to 3 available items prioritized by `tags` with `{item_id, name, price, is_veg, category, tags, image_key}`).

**Example `META` Item:**
```json
{
  "restaurant_id": "rst_101",
  "entity_key": "META",
  "owner_id": "usr_owner_01",
  "name": "Spice Route Biryani",
  "cuisine": "Hyderabadi, North Indian",
  "is_open": "OPEN",
  "rating": 0,
  "rating_count": 0,
  "rating_sum": 0,
  "avg_prep_mins": 20,
  "delivery_radius_km": 10,
  "packing_fee": 15,
  "free_delivery_within_km": 2,
  "free_item_threshold": 500,
  "free_item_name": "Gulab Jamun (2 pcs)",
  "opens_at": "10:00",
  "closes_at": "23:00",
  "location": { "address": "45 Jubilee Plaza", "lat": 13.6355, "lng": 79.4250 },
  "cover_image_key": "menu/rst_101/cover.jpg",
  "created_at": "2026-12-20T09:00:00Z"
}
```

**Example `ITEM#` Item:**
```json
{
  "restaurant_id": "rst_101",
  "entity_key": "ITEM#itm_01",
  "item_id": "itm_01",
  "name": "Hyderabadi Chicken Dum Biryani",
  "description": "Slow-cooked basmati rice with saffron and marinated chicken",
  "price": 280,
  "category": "Main Course",
  "is_veg": false,
  "is_available": true,
  "tags": [],
  "image_key": "menu/rst_101/itm_01.jpg"
}
```
*Fetching a restaurant + its full menu requires a single `Query(KeyConditionExpression=Key("restaurant_id").eq("rst_101"))`.*

---

### Table 3: `Orders` (`{RESOURCE_PREFIX}-orders`)
Central transaction table with lean GSI projections and composite status sort keys.

- **Partition Key (PK):** `order_id` (`S` — `ord_<uuid>`)
- **Sort Key (SK):** None
- **GSI 1 (`customer-orders-index`):**
  - **PK:** `customer_id` (`S`), **SK:** `created_at` (`S`)
  - **Projection:** `INCLUDE` (`restaurant_id`, `restaurant_name`, `status`, `total_amount`, `eta_minutes`, `items`)
- **GSI 2 (`restaurant-orders-index`):**
  - **PK:** `restaurant_id` (`S`), **SK:** `status_created_at` (`S` — e.g., `"PLACED#2026-12-20T12:30:00Z"`)
  - **Projection:** `INCLUDE` (`customer_name`, `status`, `items`, `total_amount`, `created_at`, `rider_name`)
  - *Enables querying active orders (`begins_with(status_created_at, "PLACED#")`) without reading historical delivered orders.*
- **GSI 3 (`status-orders-index`):**
  - **PK:** `status` (`S`), **SK:** `created_at` (`S`)
  - **Projection:** `INCLUDE` (`restaurant_id`, `restaurant_name`, `restaurant_location`, `delivery_fee`, `eta_minutes`, `created_at`)
  - *Privacy-by-design: Customer `phone`, `customer_name`, and `delivery_address` are **excluded** from this index so unclaimed riders cannot view customer PII.*
- **GSI 4 (`rider-orders-index`):**
  - **PK:** `rider_id` (`S`), **SK:** `created_at` (`S`)
  - **Projection:** `INCLUDE` (`restaurant_name`, `status`, `delivery_fee`, `created_at`)

**Base Table `Orders` Attributes:**
```json
{
  "order_id": "ord_55f4e3d2",
  "idempotency_key": "idem_998877",
  "customer_id": "usr_8f9a2b1c",
  "customer_name": "Arjun Reddy",
  "customer_phone": "+919876543210",
  "restaurant_id": "rst_101",
  "owner_id": "usr_owner_01",
  "restaurant_name": "Spice Route Biryani",
  "restaurant_location": { "address": "45 Jubilee Plaza", "lat": 13.6355, "lng": 79.4250 },
  "status": "READY_FOR_PICKUP",
  "status_created_at": "READY_FOR_PICKUP#2026-12-20T12:30:00Z",
  "payment_method": "COD",
  "items": [
    { "item_id": "itm_01", "name": "Hyderabadi Chicken Dum Biryani", "quantity": 2, "unit_price": 280 }
  ],
  "subtotal": 560,
  "packing_fee": 15,
  "delivery_fee": 40,
  "total_amount": 615,
  "free_item": "Gulab Jamun (2 pcs)",
  "delivery_address": { "street": "12 MG Road, Sector 4", "lat": 13.6288, "lng": 79.4192 },
  "eta_minutes": 28,
  "created_at": "2026-12-20T12:30:00Z",
  "updated_at": "2026-12-20T12:42:00Z"
}
```
*(Notice `rider_id`, `rider_name`, `free_item`, `review_rating`, `review_comment`, and `reviewed_at` are **omitted** until applicable.)*

---

## 3. Atomic Transition Examples

### Rider Atomic Claim (`READY_FOR_PICKUP` → `RIDER_ASSIGNED`)
```python
orders_table.update_item(
    Key={"order_id": order_id},
    UpdateExpression=(
        "SET rider_id = :rid, rider_name = :rname, #st = :assigned, "
        "status_created_at = :sca, updated_at = :now"
    ),
    ConditionExpression="attribute_not_exists(rider_id) AND #st = :ready",
    ExpressionAttributeNames={"#st": "status"},
    ExpressionAttributeValues={
        ":rid": rider_id,
        ":rname": rider_name,
        ":assigned": "RIDER_ASSIGNED",
        ":ready": "READY_FOR_PICKUP",
        ":sca": f"RIDER_ASSIGNED#{created_at}",
        ":now": utc_now_iso(),
    },
)
```

### Restaurant Confirm (`PLACED` → `CONFIRMED`)
```python
orders_table.update_item(
    Key={"order_id": order_id},
    UpdateExpression="SET #st = :confirmed, status_created_at = :sca, updated_at = :now",
    ConditionExpression="#st = :placed AND owner_id = :owner",
    ExpressionAttributeNames={"#st": "status"},
    ExpressionAttributeValues={
        ":confirmed": "CONFIRMED",
        ":placed": "PLACED",
        ":owner": current_user_id,
        ":sca": f"CONFIRMED#{created_at}",
        ":now": utc_now_iso(),
    },
)
```

### Order Review (Once Per Delivered Order) & Atomic Restaurant Rating Update
```python
# 1. Conditionally mark the order reviewed (409 if already reviewed or not DELIVERED)
orders_table.update_item(
    Key={"order_id": order_id},
    UpdateExpression=(
        "SET review_rating = :stars, review_comment = :comment, "
        "reviewed_at = :now, updated_at = :now"
    ),
    ConditionExpression=(
        "#st = :delivered AND customer_id = :cid AND attribute_not_exists(reviewed_at)"
    ),
    ExpressionAttributeNames={"#st": "status"},
    ExpressionAttributeValues={
        ":delivered": "DELIVERED",
        ":cid": current_user_id,
        ":stars": Decimal(str(stars)),
        ":comment": comment,
        ":now": utc_now_iso(),
    },
)

# 2. Atomically increment rating_sum and rating_count on Restaurants META, then store running avg
updated = restaurants_table.update_item(
    Key={"restaurant_id": restaurant_id, "entity_key": "META"},
    UpdateExpression="ADD rating_sum :stars, rating_count :one",
    ExpressionAttributeValues={":stars": Decimal(str(stars)), ":one": Decimal("1")},
    ReturnValues="ALL_NEW",
)
new_avg = (updated["Attributes"]["rating_sum"] / updated["Attributes"]["rating_count"]).quantize(
    Decimal("0.1")
)
restaurants_table.update_item(
    Key={"restaurant_id": restaurant_id, "entity_key": "META"},
    UpdateExpression="SET rating = :avg",
    ExpressionAttributeValues={":avg": new_avg},
)
```

### Dev-Only Seeding vs. Owner HTTP Import
- `infra/seed_db.py` is **strictly dev/local-only** and refuses to run unless `APP_ENV` is explicitly `development` or `testing`. Production deployments never execute seed scripts.
- Real restaurants and menu imagery are onboarded via `infra/import_restaurant.py`, which authenticates as a `RESTAURANT` owner over HTTP, creates the restaurant & menu items via the REST API, uploads local images via S3 presigned POST, and attaches the resulting `menu/<restaurant_id>/...` keys.