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

PYTHON_BIN="${ROOT_DIR}/.venv/bin/python"
if [ ! -x "$PYTHON_BIN" ]; then
  echo "ERROR: Python virtual environment not found at ${PYTHON_BIN}." >&2
  exit 1
fi

VAR_DIR="${VAR_ROOT:-./var}"
RUN_DIR="${VAR_DIR}/run"
LOG_DIR="${VAR_DIR}/logs"
PID_FILE="${RUN_DIR}/worker.pid"
HB_FILE="${RUN_DIR}/worker.heartbeat.json"
LOG_FILE="${LOG_DIR}/worker.log"

mkdir -p "$RUN_DIR" "$LOG_DIR"

if [ -f "$PID_FILE" ]; then
  EXISTING_PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [ -n "$EXISTING_PID" ] && kill -0 "$EXISTING_PID" 2>/dev/null; then
    echo "Vision worker is already running (PID ${EXISTING_PID})."
    exit 0
  fi
  rm -f "$PID_FILE"
fi

rm -f "$HB_FILE"
PYTHONPATH="${ROOT_DIR}/services" nohup "$PYTHON_BIN" -m vision_worker >> "$LOG_FILE" 2>&1 &
LAUNCHED_PID=$!
echo "$LAUNCHED_PID" > "$PID_FILE"

for _ in $(seq 1 40); do
  if ! kill -0 "$LAUNCHED_PID" 2>/dev/null; then
    echo "ERROR: Vision worker exited during startup. Check ${LOG_FILE}." >&2
    rm -f "$PID_FILE"
    exit 1
  fi
  if [ -f "$HB_FILE" ]; then
    echo "Vision worker started and ready (PID ${LAUNCHED_PID})."
    exit 0
  fi
  sleep 0.25
done

echo "ERROR: Vision worker did not write heartbeat within 10s. Check ${LOG_FILE}." >&2
exit 1
