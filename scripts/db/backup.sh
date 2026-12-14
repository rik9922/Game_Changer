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

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL must be set (in .env or environment) before running backup." >&2
  exit 1
fi

PG_DUMP_BIN="/opt/homebrew/opt/postgresql@17/bin/pg_dump"
if [ ! -x "$PG_DUMP_BIN" ]; then
  PG_DUMP_BIN="$(command -v pg_dump)"
fi

VAR_DIR="${VAR_ROOT:-./var}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_DIR="${VAR_DIR}/backups/${STAMP}"
mkdir -p "${BACKUP_DIR}/media"

echo "Backing up PostgreSQL to ${BACKUP_DIR}/database.sql ..."
"$PG_DUMP_BIN" --no-owner --no-privileges --clean --if-exists "$DATABASE_URL" > "${BACKUP_DIR}/database.sql"

if [ -d "${VAR_DIR}/data/media" ]; then
  echo "Copying media files..."
  cp -R "${VAR_DIR}/data/media/." "${BACKUP_DIR}/media/"
fi

(
  cd "$BACKUP_DIR"
  find . -type f ! -name 'sha256sums.txt' -print0 | LC_ALL=C sort -z | xargs -0 shasum -a 256 > sha256sums.txt
)

echo "Backup complete: ${BACKUP_DIR}"
