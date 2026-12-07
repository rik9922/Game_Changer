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

VAR_DIR="${VAR_ROOT:-./var}"
PID_FILE="${VAR_DIR}/run/worker.pid"

if [ ! -f "$PID_FILE" ]; then
  echo "Vision worker is not running (no PID file at ${PID_FILE})."
  exit 0
fi

PID="$(cat "$PID_FILE" 2>/dev/null || true)"
if [ -z "$PID" ] || ! kill -0 "$PID" 2>/dev/null; then
  echo "Stale worker PID file removed (${PID_FILE})."
  rm -f "$PID_FILE"
  exit 0
fi

echo "Sending SIGTERM to vision worker (PID ${PID})..."
kill -TERM "$PID"

for _ in $(seq 1 40); do
  if ! kill -0 "$PID" 2>/dev/null; then
    rm -f "$PID_FILE"
    echo "Vision worker stopped cleanly."
    exit 0
  fi
  sleep 0.25
done

echo "ERROR: Vision worker (PID ${PID}) did not stop within 10s." >&2
exit 1
