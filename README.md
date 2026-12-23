# QuickBite

Cloud-native food delivery platform (Flask, Socket.IO, Redis, React, AWS DynamoDB/S3/SNS/SSM/CloudWatch). Display branding is controlled via `APP_NAME` / `VITE_APP_NAME` (default: `QuickBite`) and AWS resource names via `RESOURCE_PREFIX` (default: `quickbite`).

- **Project Report (PDF):** [QuickBite AWS Cloud Computing Project Report](docs/QuickBite_AWS_Project_Report.pdf)
- **Live Demo Video:** [Watch End-to-End Walkthrough on Google Drive](https://drive.google.com/file/d/1PVZw1q-f52yVg9jKUWHEEqqmwUqm92gx/view?usp=sharing)

## One-Command Local Dev Setup (Windows PowerShell)

> **Warning:** `infra/dev-setup.ps1` and `infra/dev-import-all.ps1` create **fake dev-only owner accounts** (`vaibhav.owner@example.com`, `maa.owner@example.com`, and `<slug>.owner@example.com`, password `DevOwner#2026`) and import `"dev_only": true` menu files. **Never run them or use those credentials in production.** Both scripts refuse to run when `APP_ENV=production`.

```powershell
# All 12 local dev kitchens (515 menu items) in one command
.\infra\dev-import-all.ps1

# Or import a single kitchen: Vaibhav Grand (defaults)
.\infra\dev-setup.ps1

# Or Maa Aathidyam alongside Vaibhav Grand (separate dev owner)
.\infra\dev-setup.ps1 -MenuFile infra\data\maa-aathidyam\maa-aathidyam.dev.json -OwnerEmail maa.owner@example.com -OwnerPhone +910000000002 -OwnerName "Maa Aathidyam (dev)" -OwnerPassword DevOwner#2026
```

Optional flags:
- `-DryRunOnly` — validate the menu JSON and image matches without starting Docker or making API calls.
- `-SkipBuild` — skip `npm --prefix frontend run build`.
- `-MenuFile`, `-ImagesDir`, `-OwnerEmail`, `-OwnerPhone`, `-OwnerName`, `-OwnerPassword` — override defaults.

## Manual Local Development (Docker Compose + DynamoDB Local)

Always pass `--env-file` explicitly so Compose interpolates top-level `${RESOURCE_PREFIX}` and `${DOMAIN}`:

```bash
# 1. Configure environment (keep .env untracked)
cp .env.example .env

# 2. Start stack with offline DynamoDB Local profile (from repository root)
docker compose --env-file .env -f infra/docker-compose.yml --profile local up -d --build
#    Or, if running from inside infra/:
#    docker compose --env-file ../.env -f docker-compose.yml --profile local up -d --build

# 3. Provision tables (host scripts block the container-only `dynamodb-local` hostname)
python infra/create_tables.py --endpoint-url http://127.0.0.1:8000

# 4. Validate and import a restaurant menu JSON over the HTTP API (zero DynamoDB access)
python infra/import_restaurant.py --dry-run --input infra/data/vaibhav-grand/vaibhav-grand.dev.json

# 5. Verify liveness
curl http://localhost/api/health
```

> **Note:** Demo seed data (`infra/seed_db.py`) is **not** run in any default flow. Run `python infra/seed_db.py --endpoint-url http://127.0.0.1:8000` only if you explicitly want synthetic sample restaurants during testing (`APP_ENV=development` or `testing` required).
>
> `GET /api/health/ready` is internal-only; Caddy returns `404` for external requests to prevent unauthenticated DynamoDB load.
## Project Documentation & Demo

