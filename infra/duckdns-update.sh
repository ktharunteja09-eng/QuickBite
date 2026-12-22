#!/usr/bin/env bash
# Updates DuckDNS A record for DOMAIN using DUCKDNS_TOKEN from env or .env.
# Optional @reboot / periodic cron example (edit with `crontab -e`):
#   @reboot /bin/bash -lc 'cd /opt/quickbite && ./infra/duckdns-update.sh >> /var/log/duckdns.log 2>&1'
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

if [[ -f "${REPO_ROOT}/.env" ]]; then
  while IFS= read -r line || [[ -n "${line}" ]]; do
    [[ -z "${line}" || "${line}" =~ ^[[:space:]]*# ]] && continue
    key="${line%%=*}"
    val="${line#*=}"
    if [[ "${key}" == "DUCKDNS_TOKEN" && -z "${DUCKDNS_TOKEN:-}" ]]; then
      DUCKDNS_TOKEN="${val}"
    elif [[ "${key}" == "DOMAIN" && -z "${DOMAIN:-}" ]]; then
      DOMAIN="${val}"
    fi
  done < "${REPO_ROOT}/.env"
fi

if [[ -z "${DUCKDNS_TOKEN:-}" ]]; then
  echo "DUCKDNS_TOKEN is not set; skipping DuckDNS update." >&2
  exit 1
fi

if [[ -z "${DOMAIN:-}" ]]; then
  echo "DOMAIN is not set in environment or .env." >&2
  exit 1
fi

SUBDOMAIN="${DOMAIN%.duckdns.org}"
RESPONSE="$(curl -fsS --max-time 10 "https://www.duckdns.org/update?domains=${SUBDOMAIN}&token=${DUCKDNS_TOKEN}&ip=")"

if [[ "${RESPONSE}" != "OK" ]]; then
  echo "DuckDNS update failed for ${SUBDOMAIN}: response='${RESPONSE}'" >&2
  exit 1
fi

echo "DuckDNS record updated cleanly for ${DOMAIN}."
