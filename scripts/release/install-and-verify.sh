#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

echo "=== Camera Intelligence Platform — Clean Install & Preflight ==="

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js is required (>=24.0.0)." >&2
  exit 1
fi
NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 24 ]; then
  echo "ERROR: Node.js >=24 is required (found $(node -v))." >&2
  exit 1
fi

if ! command -v pnpm >/dev/null 2>&1; then
  echo "ERROR: pnpm is required." >&2
  exit 1
fi

if ! command -v uv >/dev/null 2>&1; then
  echo "ERROR: uv is required to provision Python 3.12 from uv.lock." >&2
  exit 1
fi

if [ ! -x ".venv/bin/python" ]; then
  uv sync --locked --no-dev
fi

if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  cp .env.example .env
  echo "NOTICE: Created .env from .env.example. Configure strong SESSION_SECRET and database credentials before LAN exposure."
fi

if [ -f ".env" ]; then
  set -a
  # shellcheck disable=SC1091
  source ".env"
  set +a
fi

if ! command -v pg_isready >/dev/null 2>&1; then
  PG_ISREADY_BIN="/opt/homebrew/opt/postgresql@17/bin/pg_isready"
else
  PG_ISREADY_BIN="$(command -v pg_isready)"
fi

if [ -x "$PG_ISREADY_BIN" ]; then
  "$PG_ISREADY_BIN" -h 127.0.0.1 -p 5432
fi

pnpm install --frozen-lockfile
pnpm db:migrate
pnpm build
pnpm db:status

echo "Clean install & verification succeeded."
