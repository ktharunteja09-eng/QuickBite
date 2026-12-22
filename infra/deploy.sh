#!/usr/bin/env bash
# Production deployment script for QuickBite on EC2.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}"

ENV_FILE="${REPO_ROOT}/.env"
if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Missing ${ENV_FILE}. Copy .env.prod.example to .env first." >&2
  exit 1
fi

chmod 600 "${ENV_FILE}"

# Load non-comment key=value pairs safely for pre-flight validation
set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

if [[ "${APP_ENV:-}" != "production" ]]; then
  echo "Refusing deploy: APP_ENV must be 'production' (got '${APP_ENV:-}')." >&2
  exit 1
fi

if [[ -z "${DOMAIN:-}" || "${DOMAIN}" == ":80" || "${DOMAIN}" == "localhost" ]]; then
  echo "Refusing deploy: set a valid public DOMAIN in .env (got '${DOMAIN:-}')." >&2
  exit 1
fi

if [[ -z "${ACME_EMAIL:-}" || "${ACME_EMAIL}" == "you@example.com" ]]; then
  echo "Refusing deploy: set a real ACME_EMAIL in .env for Let's Encrypt." >&2
  exit 1
fi

if [[ -n "${AWS_ACCESS_KEY_ID:-}" || -n "${AWS_SECRET_ACCESS_KEY:-}" ]]; then
  echo "Refusing deploy: static AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY must be unset on EC2." >&2
  exit 1
fi

SSM_PARAM="${SSM_JWT_SECRET_PARAM:-}"
JWT_VAL="${JWT_SECRET_KEY:-}"
if [[ -n "${SSM_PARAM}" ]]; then
  if [[ "${SSM_PARAM}" != /* ]]; then
    echo "Invalid SSM_JWT_SECRET_PARAM '${SSM_PARAM}': must start with '/'." >&2
    exit 1
  fi
elif [[ ${#JWT_VAL} -lt 32 ]]; then
  echo "Refusing deploy: set SSM_JWT_SECRET_PARAM or a JWT_SECRET_KEY >= 32 characters." >&2
  exit 1
fi

echo "==> Updating source code (git pull --ff-only)..."
git pull --ff-only

if [[ -n "${DUCKDNS_TOKEN:-}" ]]; then
  echo "==> Refreshing DuckDNS record..."
  bash "${REPO_ROOT}/infra/duckdns-update.sh"
fi

echo "==> Building and starting production containers..."
docker compose --env-file "${ENV_FILE}" -f "${REPO_ROOT}/infra/docker-compose.prod.yml" up -d --build

HEALTH_URL="https://${DOMAIN}/api/health"
echo "==> Waiting for ${HEALTH_URL} to return HTTP 200..."
PASSED=0
for attempt in $(seq 1 20); do
  if curl -fsS --max-time 5 "${HEALTH_URL}" | grep -q '"ok"'; then
    PASSED=1
    echo "Health check passed on attempt ${attempt}: ${HEALTH_URL}"
    break
  fi
  sleep 3
done

if [[ "${PASSED}" -ne 1 ]]; then
  echo "Health check did not pass at ${HEALTH_URL} within 60s." >&2
  docker compose --env-file "${ENV_FILE}" -f "${REPO_ROOT}/infra/docker-compose.prod.yml" ps
  exit 1
fi

echo "==> Pruning dangling images and build cache..."
docker image prune -f
docker builder prune -f

echo "==> Production deploy complete."
