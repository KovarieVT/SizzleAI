#!/bin/bash
# Puts Sizzle online on a fresh Ubuntu server (24.04 or newer). Paste this whole file into the
# "user data" / "initialization script" box when you create the server, after changing the two lines below.
# Point your domain's A record at the server's address first, or right after: HTTPS starts working once it does.

DOMAIN="sizzle.example.com"          # the address people will type
SETUP_KEY="change-me-to-your-own-words"   # you type this once, when you create the owner account

set -eux
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y docker.io docker-compose-v2 git
git clone https://github.com/KovarieVT/SizzleAI /opt/sizzle
cd /opt/sizzle
printf 'DOMAIN=%s\nSIZZLE_SETUP_KEY=%s\n' "$DOMAIN" "$SETUP_KEY" > .env
chmod 600 .env
docker compose up -d --build

# To update later:   cd /opt/sizzle && git pull && docker compose up -d --build
# To back up:        docker run --rm -v sizzle_sizzle-data:/data -v /root:/out busybox tar czf /out/sizzle-backup.tgz -C /data .
