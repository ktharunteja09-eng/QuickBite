# System Architecture Specification (v2) — Cloud-Native Food Delivery Platform

## 1. Executive Summary
This document defines the production-grade, **scale-ready** architecture for a multi-tenant, role-based online food delivery platform supporting **Customers**, **Restaurants**, and **Delivery Partners (Riders)**. It is engineered for AWS-native security, atomic state transitions, low-latency NoSQL access patterns, and verifiable observability.

---

## 2. Core Technology Stack & Runtime Hardening

| Layer | Technology / AWS Service | Production Configuration & Justification |
| :--- | :--- | :--- |
| **Frontend** | React 18, TypeScript, Vite, Tailwind CSS, TanStack Query, Zustand, Leaflet.js | Type-safe SPA with role-based routing, cached API state, and Leaflet live tracking (note: OSM public tiles are for demo/low-volume; production uses a dedicated tile provider). |
| **Reverse Proxy & TLS** | Caddy (Docker on EC2) | Automatic HTTPS via `<elastic-ip>.sslip.io` (or custom domain). Serves built React static assets and proxies `/api/*` and `/socket.io/*` to `flask:5000` (Docker service name, never `localhost`). |
| **Backend API** | Python 3.11, Flask (App Factory + Blueprints), Gunicorn, Pydantic v2 | Runs with `-w 1 -k geventwebsocket.gunicorn.workers.GeventWebSocketWorker` and early `gevent.monkey.patch_all()`. Argon2 password hashing is offloaded to `gevent.get_hub().threadpool.spawn()` so logins never stall WebSocket heartbeats. |
| **Real-Time & State** | Flask-SocketIO + Redis (`--appendonly yes`, `--maxmemory 128mb --maxmemory-policy noeviction` with Docker volume) | Redis handles SocketIO `message_queue`, API rate-limiting (`flask-limiter`), persistent JWT blocklists, and high-frequency Rider GPS coordinates (avoiding 5x DynamoDB write amplification). |
| **Primary Database** | Amazon DynamoDB (On-Demand + PITR enabled) | Serverless NoSQL with zero table scans, targeted GSI projections, atomic `ConditionExpression` transitions, and `Decimal` numeric serialization. |
| **Notifications** | Amazon SNS (Standard Topic — Email only) + In-App + Kitchen Chime | Publishes structured JSON order lifecycle events to email subscriptions via SNS. **Explicitly NO SMS.** In-app real-time updates flow over Socket.IO, and `order:created` triggers a Web Audio chime on the Kitchen Dashboard. |
| **Media Storage** | Amazon S3 (Block Public Access ON) | Restaurant dish photos uploaded directly via **Presigned POST** (enforcing `image/*` content type and `<= 5 MB` size limit) with bucket CORS configured; served via **Presigned GET** URLs (or CloudFront OAC). |
| **Identity & Secrets** | AWS IAM Instance Profile + AWS SSM Parameter Store + JWT | Zero static AWS keys. EC2 IMDSv2 configured with **`HttpPutResponseHopLimit=2`** so Boto3 inside Docker containers can assume the instance role. `JWT_SECRET_KEY` fetched from SSM (`SecureString`). |
| **Observability** | Amazon CloudWatch (Logs, Metrics, Alarms) + Locust | Structured JSON logs, CloudWatch Agent for EC2 memory metrics, and Locust load testing run from a **separate client machine** (never on the EC2 host). |

---

## 3. High-Level Architecture & Entity-Relationship Mapping (Objective 2)

### System Request Flow
```text
[ React SPA (Customer / Restaurant / Rider) ]
                    │
        HTTPS (443) │ WSS (WebSockets)
                    ▼
┌────────────────────────────────────────────────────────────────┐
│                  AWS EC2 Instance (Elastic IP)                 │
│   IMDSv2 HopLimit=2 | Security Group: 80/443 Public | No SSH   │
│   Admin Access: AWS SSM Session Manager (Port 22 Closed)       │
│                                                                │
│  [ Caddy ] ──► Static React Assets                             │
│      │ (Docker Network: http://flask:5000)                     │
│      ▼                                                         │
│  [ Gunicorn (gevent-websocket, -w 1) + Flask + SocketIO ]      │
│      │                                │                        │
│      ▼                                ▼                        │
│  [ Redis (AOF Volume) ]       [ IAM Instance Profile ]         │
│  - SocketIO PubSub            (Temporary STS Credentials)      │
│  - Live Rider GPS (TTL)                                        │
│  - JWT Blocklist & Rate Limit                                  │
└───────────────────────────────────────┼────────────────────────┘
                                        │ Boto3 SDK
         ┌──────────────────────────────┼──────────────────────────────┐
         ▼                              ▼                              ▼
[ Amazon DynamoDB ]             [ Amazon SNS ]               [ S3 / SSM / CloudWatch ]
 - Users (+ email-index)         - OrderEventsTopic           - Presigned POST/GET S3
 - Restaurants (PK/SK + GSIs)    - Email Alerts Only (No SMS) - SSM SecureString
 - Orders (+ 4 Lean GSIs)                                     - JSON Logs & Alarms
```

### Entity-Relationship (ER) Mapping
```text
[ Users (CUSTOMER) ] 1 ────────── * [ Orders ] * ────────── 1 [ Users (RIDER) ]
                                        │
                                        *
                                        │
                                        1
[ Users (RESTAURANT) ] 1 ──── * [ Restaurants (META) ] 1 ──── * [ Menu Items (ITEM#) ]
```
- **1-to-Many:** One `RESTAURANT` owner can manage one or more `Restaurants`. One `Restaurant` contains many `Menu Items` (co-located under the same partition key).
- **Order Snapshot:** Each `Order` stores immutable snapshots of ordered item prices/names plus denormalized `owner_id` so ownership checks never require an extra `GetItem`. Server enforces `delivery_radius_km` via Haversine (`422` when out of range), computes `packing_fee`, `delivery_fee`, `free_item`, and `total_amount` from restaurant `META`.
- **Reviews & Ratings:** After `DELIVERED`, the owning `CUSTOMER` may call `POST /api/v1/orders/:id/review` exactly once (`attribute_not_exists(reviewed_at)` conditional write, `409` on duplicate). Restaurant `META` atomically increments `rating_sum` and `rating_count` and stores the rounded running average `rating`.
- **Seeding vs. Production Import:** `infra/seed_db.py` is strictly dev/local-only (never run during production startup or deploy). Real restaurants are onboarded through the owner-authenticated HTTP importer `infra/import_restaurant.py` (supports `--local-images` when `APP_ENV=development`; production `image_key` stays strictly under `menu/<restaurant_id>/`).

---

## 4. IAM Security & AWS Academy Fallback (Objectives 2 & 5)

### Resource Naming & Runtime Environment Variables
All AWS resource names derive from lowercase `RESOURCE_PREFIX` (default: `quickbite`), and display branding derives from `APP_NAME` / `VITE_APP_NAME` (default: `QuickBite`):
- **Environment Mode:** `APP_ENV` (`development` | `production` | `testing`) — replaces deprecated `FLASK_ENV`.
- **DynamoDB Tables:** `{RESOURCE_PREFIX}-users`, `{RESOURCE_PREFIX}-restaurants`, `{RESOURCE_PREFIX}-orders` (with optional `DYNAMODB_*_TABLE` overrides).
- **S3 Bucket:** `{RESOURCE_PREFIX}-media-<account>` (presigned access scoped strictly to `menu/*`).
- **SNS Topic:** `{RESOURCE_PREFIX}-order-events`.
- **SSM Parameter Prefix:** `/{RESOURCE_PREFIX}/*`.
- **CloudWatch Log Group & Namespace:** `/{RESOURCE_PREFIX}/backend` and `CLOUDWATCH_NAMESPACE` (default: `{RESOURCE_PREFIX}`).

### Least-Privilege EC2 IAM Policy Requirements
Your `infra/iam-policy.json` must explicitly include **both base table ARNs and `/index/*` ARNs**:
- **DynamoDB:** `GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query`, `BatchGetItem` (note: IAM has no `dynamodb:TransactWriteItems` action; transactions authorize via the underlying item actions, and `dynamodb:Scan` is excluded) on:
  - `arn:aws:dynamodb:<region>:<account>:table/<RESOURCE_PREFIX>-users` and `.../table/<RESOURCE_PREFIX>-users/index/*`
  - `arn:aws:dynamodb:<region>:<account>:table/<RESOURCE_PREFIX>-restaurants` and `.../table/<RESOURCE_PREFIX>-restaurants/index/*`
  - `arn:aws:dynamodb:<region>:<account>:table/<RESOURCE_PREFIX>-orders` and `.../table/<RESOURCE_PREFIX>-orders/index/*`
- **SNS:** `sns:Publish` strictly on `arn:aws:sns:<region>:<account>:<RESOURCE_PREFIX>-order-events`.
- **S3:** `s3:PutObject`, `s3:GetObject` strictly on `arn:aws:s3:::<RESOURCE_PREFIX>-media-<account>/menu/*`.
- **SSM & KMS:** `ssm:GetParameter` on `arn:aws:ssm:<region>:<account>:parameter/<RESOURCE_PREFIX>/*` and `kms:Decrypt` on the default SSM KMS key (`kms:ViaService: ssm.<region>.amazonaws.com`).
- **CloudWatch:** `logs:CreateLogGroup`, `logs:CreateLogStream`, `logs:PutLogEvents`, `logs:DescribeLogStreams`, `logs:PutRetentionPolicy` on `log-group:/<RESOURCE_PREFIX>/*`, and `cloudwatch:PutMetricData` conditioned on `cloudwatch:namespace = <CLOUDWATCH_NAMESPACE>`.

> **AWS Academy Sandbox Note:** If deployed in an AWS Academy Learner Lab where custom IAM roles are restricted, attach the pre-provisioned `LabRole` to EC2, keep `infra/iam-policy.json` in the repo, and run an **IAM Policy Simulator** negative test (proving `Scan` or unauthorized table access is denied) to satisfy Objective 5.

---

## 5. Strict Order Finite State Machine (FSM)

Every state transition is enforced server-side with an atomic DynamoDB `ConditionExpression` (`#st = :expected_current_status`). Invalid transitions return `422 Unprocessable Entity`; race conditions return `409 Conflict`.

| Current Status | Next Status | Authorized Role | Atomic Condition & Side Effects |
| :--- | :--- | :--- | :--- |
| *(New)* | `PLACED` | `CUSTOMER` | Idempotency check + restaurant open/item availability check → `PutItem` (`rider_id` **omitted**) → WS `order:created` to Restaurant → SNS |
| `PLACED` | `CONFIRMED` | `RESTAURANT` | `#st = PLACED` & `owner_id = caller` → WS `order:updated` to Customer → SNS |
| `PLACED` | `REJECTED` | `RESTAURANT` | `#st = PLACED` & `owner_id = caller` → WS `order:updated` to Customer → SNS |
| `PLACED` | `CANCELLED` | `CUSTOMER` | `#st = PLACED` & `customer_id = caller` (no cancel after `CONFIRMED`) → WS `order:cancelled` to Restaurant → SNS |
| `CONFIRMED` | `PREPARING` | `RESTAURANT` | `#st = CONFIRMED` & `owner_id = caller` → WS `order:updated` to Customer |
| `PREPARING` | `READY_FOR_PICKUP` | `RESTAURANT` | `#st = PREPARING` & `owner_id = caller` → WS `order:ready` to Riders Pool & Customer → SNS |
| `READY_FOR_PICKUP` | `RIDER_ASSIGNED` | `RIDER` | **`attribute_not_exists(rider_id) AND #st = READY_FOR_PICKUP`** → WS `order:claimed` to Riders Pool, `order:updated` to Customer & Restaurant → SNS |
| `RIDER_ASSIGNED` | `PICKED_UP` | `RIDER` | `#st = RIDER_ASSIGNED AND rider_id = caller` → WS `order:updated` to Customer & Restaurant → SNS |
| `PICKED_UP` | `DELIVERED` | `RIDER` | `#st = PICKED_UP AND rider_id = caller` → Persist final GPS → WS `order:updated` to Customer & Restaurant → SNS |

---

## 6. Reliability, Scalability Path, Cost & SLOs (Objectives 4 & 5)

### Reliability Controls
- All Docker services configured with `restart: unless-stopped`.
- EC2 Status Check Auto-Recovery CloudWatch Alarm enabled.
- Public `GET /api/health` is a strict liveness check returning `200 {"status": "ok"}` with zero Redis/DynamoDB calls.
- Internal `GET /api/health/ready` checks Redis and DynamoDB readiness (blocked with `404` at Caddy so it cannot be abused publicly).

### Load Testing Targets (Locust — Run from External Machine)
- **Workload:** 100 concurrent users (70% browsing menus, 15% placing orders, 10% restaurant updates, 5% rider claims/GPS).
- **SLOs:** `p95 < 300ms` for reads, `p95 < 500ms` for order writes, `< 1%` error rate (excluding intentional `409 Conflict` race tests), EC2 CPU `< 75%`.

### Estimated Monthly Cost (Free Tier / Demo Scale)
- **EC2 (`t3.micro`):** $0 (Free Tier) / ~$8.50/mo On-Demand.
- **DynamoDB (On-Demand, < 1M requests):** ~$1.25/mo.
- **S3 + SNS + CloudWatch Logs:** < $1.00/mo.
- **Cost Guardrail:** AWS Budgets Alarm configured at **$5.00/month**.

### Production Horizontal Scaling Path (Beyond Single EC2)
1. Move React static assets to **S3 + CloudFront**.
2. Replace local Redis with **Amazon ElastiCache (Redis)**.
3. Place multiple EC2 instances in an **Auto Scaling Group** behind an **Application Load Balancer** with sticky sessions enabled for Socket.IO.
4. Shard available rider orders using a sparse DynamoDB GSI (`pool_zone`) for multi-city geographic filtering.

### Documented v1 Trade-Offs
- **Payment:** Cash on Delivery (COD) for v1; Razorpay/Stripe webhook integration is out of scope.
- **Onboarding:** Public role selection on `/auth/register` is enabled for demo testing; production requires admin KYC approval for Restaurants and Riders.