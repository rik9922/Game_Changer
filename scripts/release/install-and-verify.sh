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

for MEDIA_BIN in ffmpeg ffprobe; do
  if ! command -v "$MEDIA_BIN" >/dev/null 2>&1; then
    echo "ERROR: $MEDIA_BIN is required for video probing and derivative extraction." >&2
    exit 1
  fi
done

if [ ! -x ".venv/bin/python" ]; then
  uv sync --locked --no-dev
fi

if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  GENERATED_SECRET="$(node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))")"
  sed "s|^SESSION_SECRET=.*|SESSION_SECRET=${GENERATED_SECRET}|" .env.example > .env
  chmod 600 .env
  echo "NOTICE: Created .env from .env.example with a fresh random SESSION_SECRET. Verify DATABASE_URL before LAN exposure."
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
else
  echo "ERROR: pg_isready not found; install PostgreSQL 17 client tools before continuing." >&2
  exit 1
fi

pnpm install --frozen-lockfile
pnpm db:migrate
pnpm build
pnpm db:status

echo "Clean install & verification succeeded."
