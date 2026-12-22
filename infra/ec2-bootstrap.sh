#!/usr/bin/env bash
# Ubuntu 24.04 EC2 bootstrap for QuickBite production Docker host.
# Note: Provision at least a 16-20 GB gp3 root volume before running this script.
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root or with sudo: sudo bash infra/ec2-bootstrap.sh" >&2
  exit 1
fi

echo "==> Updating apt index and installing prerequisites (git, curl, gnupg)..."
apt-get update -y
apt-get install -y ca-certificates curl gnupg git

echo "==> Installing Docker Engine and Compose plugin from Docker apt repository..."
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc

# shellcheck disable=SC1091
. /etc/os-release
echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
  ${VERSION_CODENAME} stable" > /etc/apt/sources.list.d/docker.list

apt-get update -y
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

echo "==> Enabling Docker service at boot..."
systemctl enable --now docker

if id -u ubuntu >/dev/null 2>&1; then
  usermod -aG docker ubuntu || true
fi

if [[ ! -f /swapfile ]]; then
  echo "==> Creating 2 GB swap file (/swapfile)..."
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  if ! grep -q '^/swapfile ' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
else
  echo "==> /swapfile already exists; skipping swap creation."
fi

echo "==> Bootstrap complete. Verify with: docker --version && docker compose version && free -h"
