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

API_HOST="${API_HOST:-127.0.0.1}"
API_PORT="${API_PORT:-4000}"
WEB_HOST="${VITE_HOST:-127.0.0.1}"
WEB_PORT="${WEB_PORT:-5173}"
PYTHON_BIN="${ROOT_DIR}/.venv/bin/python"

if [ ! -x "$PYTHON_BIN" ]; then
  echo "ERROR: Python virtual environment not found at ${PYTHON_BIN}." >&2
  exit 1
fi

echo "Checking PostgreSQL readiness..."
pg_isready -h 127.0.0.1 -p 5432 >/dev/null

echo "Applying migrations and ensuring dev operator seed..."
pnpm --filter @camera-intel/api db:migrate >/dev/null
pnpm --filter @camera-intel/api db:seed >/dev/null

if [ ! -f "apps/api/dist/server.js" ] || [ -n "$(find packages/api-contracts/src apps/api/src -type f -newer apps/api/dist/server.js 2>/dev/null | head -n 1)" ]; then
  pnpm --filter @camera-intel/api-contracts build
  pnpm --filter @camera-intel/api build
fi

mkdir -p "${VAR_ROOT:-./var}/run" "${VAR_ROOT:-./var}/logs"

API_PID=""
WORKER_PID=""
WEB_PID=""
STOPPING=0

cleanup() {
  STOPPING=1
  echo ""
  echo "Stopping local Camera Intelligence stack..."
  for pid in "$WEB_PID" "$WORKER_PID" "$API_PID"; do
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done
  for pid in "$WEB_PID" "$WORKER_PID" "$API_PID"; do
    if [ -n "$pid" ]; then
      wait "$pid" 2>/dev/null || true
    fi
  done
  rm -f "${VAR_ROOT:-./var}/run/api.pid" "${VAR_ROOT:-./var}/run/worker.pid"
  echo "Local stack stopped cleanly."
}
trap cleanup INT TERM EXIT

start_api() {
  WRITE_PID_FILE=1 node apps/api/dist/server.js >>"${VAR_ROOT:-./var}/logs/api.log" 2>&1 &
  API_PID=$!
  for _ in $(seq 1 40); do
    if ! kill -0 "$API_PID" 2>/dev/null; then
      echo "ERROR: API failed to start. Check ${VAR_ROOT:-./var}/logs/api.log" >&2
      return 1
    fi
    if curl -fsS "http://${API_HOST}:${API_PORT}/health/ready" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.25
  done
  echo "ERROR: API readiness timeout" >&2
  return 1
}

start_worker() {
  PYTHONPATH="${ROOT_DIR}/services" "$PYTHON_BIN" -m vision_worker >>"${VAR_ROOT:-./var}/logs/worker.log" 2>&1 &
  WORKER_PID=$!
  echo "$WORKER_PID" >"${VAR_ROOT:-./var}/run/worker.pid"
}

start_web() {
  pnpm --filter @camera-intel/web dev -- --host "$WEB_HOST" --port "$WEB_PORT" --strictPort >>"${VAR_ROOT:-./var}/logs/web.log" 2>&1 &
  WEB_PID=$!
}

start_api
start_worker
start_web

echo "Camera Intelligence Local Stack Running:"
echo "  Web UI : http://${WEB_HOST}:${WEB_PORT}/"
echo "  API    : http://${API_HOST}:${API_PORT}/health/ready (PID ${API_PID})"
echo "  Worker : PID ${WORKER_PID}"
echo "Press Ctrl+C to shut down cleanly."

RESTART_COUNT=0
while [ "$STOPPING" -eq 0 ]; do
  sleep 2
  if ! kill -0 "$API_PID" 2>/dev/null; then
    RESTART_COUNT=$((RESTART_COUNT + 1))
    if [ "$RESTART_COUNT" -gt 5 ]; then
      echo "ERROR: API exceeded restart budget; exiting supervisor." >&2
      exit 1
    fi
    echo "WARN: API exited unexpectedly; restarting (${RESTART_COUNT}/5)..." >&2
    start_api
  fi
  if ! kill -0 "$WORKER_PID" 2>/dev/null; then
    RESTART_COUNT=$((RESTART_COUNT + 1))
    if [ "$RESTART_COUNT" -gt 5 ]; then
      echo "ERROR: Vision worker exceeded restart budget; exiting supervisor." >&2
      exit 1
    fi
    echo "WARN: Vision worker exited unexpectedly; restarting (${RESTART_COUNT}/5)..." >&2
    start_worker
  fi
  if ! kill -0 "$WEB_PID" 2>/dev/null; then
    echo "ERROR: Vite dev server exited." >&2
    exit 1
  fi
done
