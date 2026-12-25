#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   Local single-file build:
#     ./scripts/deploy.sh
#     TARGET=bun-linux-x64 ./scripts/deploy.sh
#
#   Build & deploy to remote server via SSH (default ~/sub-ok, no sudo required):
#     ./scripts/deploy.sh ubuntu@100.64.1.1
#     ./scripts/deploy.sh ubuntu@100.64.1.1 /path/to/sub-ok
#     TARGET=bun-linux-arm64 ./scripts/deploy.sh ubuntu@100.64.1.1

REMOTE_HOST="${1:-}"
REMOTE_DIR="${2:-}"
OUT_DIR="dist"
OUT_FILE="${OUT_DIR}/sub-ok"
TARGET="${TARGET:-}"

if [[ -n "$REMOTE_HOST" && -z "$TARGET" ]]; then
  TARGET="bun-linux-x64"
fi

echo "==> Running typecheck and tests..."
bun run typecheck
bun test

mkdir -p "$OUT_DIR"

if [[ -n "$TARGET" ]]; then
  echo "==> Compiling single executable for target: ${TARGET}"
else
  echo "==> Compiling single executable for current platform"
fi

OUTFILE="$OUT_FILE" TARGET="$TARGET" bun scripts/build.ts
chmod +x "$OUT_FILE"

if [[ -z "$REMOTE_HOST" ]]; then
  echo ""
  echo "Run locally:"
  echo "  ./${OUT_FILE} start    # start in background"
  echo "  ./${OUT_FILE} status   # check status"
  echo "  ./${OUT_FILE} logs     # view logs"
  echo "  ./${OUT_FILE} stop     # stop background process"
  exit 0
fi

if [[ -z "$REMOTE_DIR" ]]; then
  REMOTE_DIR="$(ssh "$REMOTE_HOST" 'printf %s "$HOME/sub-ok"')"
fi

echo "==> Preparing ${REMOTE_HOST}:${REMOTE_DIR}..."
ssh "$REMOTE_HOST" "mkdir -p '${REMOTE_DIR}'"

echo "==> Uploading binary to ${REMOTE_HOST}:${REMOTE_DIR}..."
scp "$OUT_FILE" "${REMOTE_HOST}:${REMOTE_DIR}/sub-ok.new"
ssh "$REMOTE_HOST" "chmod +x '${REMOTE_DIR}/sub-ok.new' && mv '${REMOTE_DIR}/sub-ok.new' '${REMOTE_DIR}/sub-ok'"

HAS_PASSWORD="$(ssh "$REMOTE_HOST" "
  if grep -q '\"password\"' '${REMOTE_DIR}/config.json' 2>/dev/null || grep -q '^SUB_OK_PASSWORD=' '${REMOTE_DIR}/.env' 2>/dev/null; then
    echo 1
  else
    echo 0
  fi
")"

if [[ "$HAS_PASSWORD" == "1" ]]; then
  echo "==> Restarting sub-ok on ${REMOTE_HOST}..."
  ssh "$REMOTE_HOST" "cd '${REMOTE_DIR}' && set -a && [[ -f .env ]] && . ./.env; set +a; ./sub-ok restart"
else
  echo ""
  echo "==> Binary deployed to ${REMOTE_HOST}:${REMOTE_DIR}, but no password is set yet."
  echo "    Run interactive setup and start in background:"
  echo "      ssh -t ${REMOTE_HOST} 'cd ${REMOTE_DIR} && ./sub-ok start'"
fi

echo "==> Deploy complete."
