#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

if [ -f ".env" ]; then
  set -a
  # shellcheck disable=SC1091
  source ".env"
  set +a
fi

HOST="${API_HOST:-127.0.0.1}"
PORT="${API_PORT:-4000}"
VAR_DIR="${VAR_ROOT:-./var}"
RUN_DIR="${VAR_DIR}/run"
LOG_DIR="${VAR_DIR}/logs"
PID_FILE="${RUN_DIR}/api.pid"
LOG_FILE="${LOG_DIR}/api.log"

mkdir -p "$RUN_DIR" "$LOG_DIR"

if [ -f "$PID_FILE" ]; then
  EXISTING_PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [ -n "$EXISTING_PID" ] && kill -0 "$EXISTING_PID" 2>/dev/null; then
    echo "API server is already running (PID ${EXISTING_PID})."
    exit 0
  fi
  rm -f "$PID_FILE"
fi

if ! node -e "
const net = require('node:net');
const srv = net.createServer();
srv.once('error', () => process.exit(1));
srv.once('listening', () => srv.close(() => process.exit(0)));
srv.listen(Number(process.argv[1]), process.argv[2]);
" "$PORT" "$HOST" 2>/dev/null; then
  echo "ERROR: Port ${HOST}:${PORT} is already occupied by another process. Refusing to kill unrelated processes." >&2
  exit 1
fi

if [ ! -f "apps/api/dist/server.js" ] || [ -n "$(find packages/api-contracts/src apps/api/src -type f -newer apps/api/dist/server.js 2>/dev/null | head -n 1)" ]; then
  pnpm --filter @camera-intel/api-contracts build
  pnpm --filter @camera-intel/api build
fi

WRITE_PID_FILE=1 nohup node apps/api/dist/server.js >> "$LOG_FILE" 2>&1 &
LAUNCHED_PID=$!

for _ in $(seq 1 40); do
  if ! kill -0 "$LAUNCHED_PID" 2>/dev/null; then
    echo "ERROR: API server exited during startup. Check ${LOG_FILE}." >&2
    rm -f "$PID_FILE"
    exit 1
  fi
  if curl -fsS "http://${HOST}:${PORT}/health/ready" >/dev/null 2>&1; then
    echo "API server started and ready (PID ${LAUNCHED_PID}) at http://${HOST}:${PORT}."
    exit 0
  fi
  sleep 0.25
done

echo "ERROR: API server did not become ready within 10s. Check ${LOG_FILE}." >&2
exit 1
