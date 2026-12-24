#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   Local single-file build:
#     ./scripts/deploy.sh
#     TARGET=bun-linux-x64 ./scripts/deploy.sh
#
#   Build & deploy to remote server via SSH:
#     ./scripts/deploy.sh user@host [/opt/sub-ok]
#     TARGET=bun-linux-arm64 SERVICE_NAME=sub-ok ./scripts/deploy.sh user@host /opt/sub-ok

REMOTE_HOST="${1:-}"
REMOTE_DIR="${2:-/opt/sub-ok}"
OUT_DIR="dist"
OUT_FILE="${OUT_DIR}/sub-ok"
TARGET="${TARGET:-}"
SERVICE_NAME="${SERVICE_NAME:-}"

if [[ -n "$REMOTE_HOST" && -z "$TARGET" ]]; then
  TARGET="bun-linux-x64"
fi

echo "==> Running typecheck and tests..."
bun run typecheck
bun test

OUT_FILE="$OUT_FILE" TARGET="$TARGET" bun scripts/build.ts
chmod +x "$OUT_FILE"

if [[ -z "$REMOTE_HOST" ]]; then
  echo ""
  echo "Run locally:"
  echo "  SUB_OK_PASSWORD=your-password ./${OUT_FILE}"
  exit 0
fi

echo "==> Deploying to ${REMOTE_HOST}:${REMOTE_DIR}..."
ssh "$REMOTE_HOST" "mkdir -p '${REMOTE_DIR}'"
scp "$OUT_FILE" "${REMOTE_HOST}:${REMOTE_DIR}/sub-ok.new"
ssh "$REMOTE_HOST" "chmod +x '${REMOTE_DIR}/sub-ok.new' && mv '${REMOTE_DIR}/sub-ok.new' '${REMOTE_DIR}/sub-ok'"

if [[ -n "$SERVICE_NAME" ]]; then
  echo "==> Restarting systemd service: ${SERVICE_NAME}"
  ssh "$REMOTE_HOST" "if [[ \$(id -u) -eq 0 ]]; then systemctl restart '${SERVICE_NAME}' && systemctl status '${SERVICE_NAME}' --no-pager -l; else sudo -n systemctl restart '${SERVICE_NAME}' && sudo -n systemctl status '${SERVICE_NAME}' --no-pager -l; fi"
fi

echo "==> Deploy complete."
