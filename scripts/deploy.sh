#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   Local single-file build:
#     ./scripts/deploy.sh
#     TARGET=bun-linux-x64 ./scripts/deploy.sh
#
#   Build & deploy to remote server via SSH (default /opt/sub-ok + systemd):
#     ./scripts/deploy.sh ubuntu@100.64.1.1
#     ./scripts/deploy.sh ubuntu@100.64.1.1 /opt/sub-ok
#     TARGET=bun-linux-arm64 SERVICE_NAME=sub-ok ./scripts/deploy.sh ubuntu@100.64.1.1
#     SKIP_SYSTEMD=1 ./scripts/deploy.sh ubuntu@100.64.1.1

REMOTE_HOST="${1:-}"
REMOTE_DIR="${2:-/opt/sub-ok}"
OUT_DIR="dist"
OUT_FILE="${OUT_DIR}/sub-ok"
TARGET="${TARGET:-}"
SERVICE_NAME="${SERVICE_NAME:-sub-ok}"
SKIP_SYSTEMD="${SKIP_SYSTEMD:-0}"

if [[ -n "$REMOTE_HOST" && -z "$TARGET" ]]; then
  TARGET="bun-linux-x64"
fi

echo "==> Running typecheck and tests..."
bun run typecheck
bun test

mkdir -p "$OUT_DIR"

BUILD_ARGS=(build --compile --minify --outfile "$OUT_FILE" index.ts)
if [[ -n "$TARGET" ]]; then
  echo "==> Compiling single executable for target: ${TARGET}"
  BUILD_ARGS=(build --compile --minify --target="$TARGET" --outfile "$OUT_FILE" index.ts)
else
  echo "==> Compiling single executable for current platform"
fi

bun "${BUILD_ARGS[@]}"
chmod +x "$OUT_FILE"
echo "==> Built: ${OUT_FILE}"

if [[ -z "$REMOTE_HOST" ]]; then
  echo ""
  echo "Run locally:"
  echo "  SUB_OK_PASSWORD=your-password ./${OUT_FILE}"
  exit 0
fi

echo "==> Preparing ${REMOTE_HOST}:${REMOTE_DIR}..."
REMOTE_USER="$(ssh "$REMOTE_HOST" "id -un")"
ssh "$REMOTE_HOST" "
  if [[ ! -d '${REMOTE_DIR}' ]]; then
    mkdir -p '${REMOTE_DIR}' 2>/dev/null || { sudo mkdir -p '${REMOTE_DIR}' && sudo chown -R '${REMOTE_USER}:${REMOTE_USER}' '${REMOTE_DIR}'; }
  elif [[ ! -w '${REMOTE_DIR}' ]]; then
    sudo chown -R '${REMOTE_USER}:${REMOTE_USER}' '${REMOTE_DIR}'
  fi
"

echo "==> Uploading binary to ${REMOTE_HOST}:${REMOTE_DIR}..."
scp "$OUT_FILE" "${REMOTE_HOST}:${REMOTE_DIR}/sub-ok.new"
ssh "$REMOTE_HOST" "chmod +x '${REMOTE_DIR}/sub-ok.new' && mv '${REMOTE_DIR}/sub-ok.new' '${REMOTE_DIR}/sub-ok'"

if [[ "$SKIP_SYSTEMD" != "1" ]]; then
  UNIT_PATH="/etc/systemd/system/${SERVICE_NAME}.service"
  echo "==> Configuring systemd service: ${SERVICE_NAME}"
  ssh "$REMOTE_HOST" "
    if [[ ! -f '${UNIT_PATH}' ]]; then
      sudo tee '${UNIT_PATH}' >/dev/null <<'EOF'
[Unit]
Description=sub-ok subscription aggregator
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${REMOTE_USER}
WorkingDirectory=${REMOTE_DIR}
EnvironmentFile=-${REMOTE_DIR}/.env
ExecStart=${REMOTE_DIR}/sub-ok
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
      sudo systemctl daemon-reload
      sudo systemctl enable '${SERVICE_NAME}'
    fi
  "

  HAS_PASSWORD="$(ssh "$REMOTE_HOST" "
    if grep -q '\"password\"' '${REMOTE_DIR}/config.json' 2>/dev/null || grep -q '^SUB_OK_PASSWORD=' '${REMOTE_DIR}/.env' 2>/dev/null; then
      echo 1
    else
      echo 0
    fi
  ")"

  if [[ "$HAS_PASSWORD" == "1" ]]; then
    echo "==> Restarting systemd service: ${SERVICE_NAME}"
    ssh "$REMOTE_HOST" "sudo systemctl restart '${SERVICE_NAME}' && sudo systemctl status '${SERVICE_NAME}' --no-pager -l"
  else
    echo ""
    echo "==> Service installed (${SERVICE_NAME}), but no password is set yet."
    echo "    Set a password first, then start the service:"
    echo "      ssh ${REMOTE_HOST} 'cd ${REMOTE_DIR} && ./sub-ok'   # interactive setup, then Ctrl+C"
    echo "      ssh ${REMOTE_HOST} 'sudo systemctl start ${SERVICE_NAME}'"
  fi
fi

echo "==> Deploy complete."
