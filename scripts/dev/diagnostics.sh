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

echo "=== PostgreSQL Readiness ==="
if command -v pg_isready >/dev/null 2>&1; then
  pg_isready -h 127.0.0.1 -p 5432
else
  echo "pg_isready not found on PATH"
fi

echo "=== Migration Status ==="
pnpm db:status

echo "=== API Health ==="
bash scripts/dev/health.sh

echo "=== Node Summary ==="
curl -fsS "http://${HOST}:${PORT}/api/v1/node"
echo ""
