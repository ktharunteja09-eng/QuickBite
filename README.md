# Cloud-Native Food Delivery Platform

Brand-neutral, cloud-native food delivery platform (Flask, Socket.IO, Redis, React, AWS DynamoDB/S3/SNS/SSM/CloudWatch). Display branding is controlled via `APP_NAME` / `VITE_APP_NAME` and AWS resource names via `RESOURCE_PREFIX` (default: `foodapp`).

## Local Development (Docker Compose + DynamoDB Local)

Always pass `--env-file` explicitly so Compose interpolates top-level `${RESOURCE_PREFIX}` and `${DOMAIN}`:

```bash
# 1. Configure environment (keep .env untracked)
cp .env.example .env

# 2. Start stack with offline DynamoDB Local profile (from repository root)
docker compose --env-file .env -f infra/docker-compose.yml --profile local up -d --build
#    Or, if running from inside infra/:
#    docker compose --env-file ../.env -f docker-compose.yml --profile local up -d --build

# 3. Provision tables and seed demo data (host scripts block the container-only `dynamodb-local` hostname)
python infra/create_tables.py --endpoint-url http://127.0.0.1:8000
python infra/seed_db.py --endpoint-url http://127.0.0.1:8000

# 4. Verify liveness
curl http://localhost/api/health
```

> `GET /api/health/ready` is internal-only; Caddy returns `404` for external requests to prevent unauthenticated DynamoDB load.
