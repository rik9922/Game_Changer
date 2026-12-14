#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: $0 <backup-dir>" >&2
  exit 1
fi

BACKUP_DIR="$1"
if [ ! -d "$BACKUP_DIR" ] || [ ! -f "${BACKUP_DIR}/sha256sums.txt" ] || [ ! -f "${BACKUP_DIR}/database.sql" ]; then
  echo "ERROR: Invalid backup directory: ${BACKUP_DIR}" >&2
  exit 1
fi

echo "Verifying SHA-256 manifest in ${BACKUP_DIR} ..."
(
  cd "$BACKUP_DIR"
  shasum -a 256 -c sha256sums.txt
)

if [ -f ".env" ]; then
  set -a
  # shellcheck disable=SC1091
  source ".env"
  set +a
fi

PG_BIN="/opt/homebrew/opt/postgresql@17/bin"
if [ ! -x "${PG_BIN}/psql" ]; then
  PG_BIN="$(dirname "$(command -v psql)")"
fi

PG_HOST="${PGHOST:-127.0.0.1}"
PG_PORT="${PGPORT:-5432}"
if [ -n "${PGUSER:-}" ]; then
  PG_USER="$PGUSER"
elif [ -n "${DATABASE_URL:-}" ]; then
  PG_USER="$(node -e "try{const u=new URL(process.argv[1]);process.stdout.write(u.username||'')}catch{}" "$DATABASE_URL")"
fi
PG_USER="${PG_USER:-$(whoami)}"

VERIFY_DB="camera_intel_restore_verify"
"${PG_BIN}/dropdb" -h "$PG_HOST" -p "$PG_PORT" -U "$PG_USER" --if-exists "$VERIFY_DB" >/dev/null 2>&1 || true
"${PG_BIN}/createdb" -h "$PG_HOST" -p "$PG_PORT" -U "$PG_USER" "$VERIFY_DB"

trap '"${PG_BIN}/dropdb" -h "$PG_HOST" -p "$PG_PORT" -U "$PG_USER" --if-exists "$VERIFY_DB" >/dev/null 2>&1 || true' EXIT

"${PG_BIN}/psql" -h "$PG_HOST" -p "$PG_PORT" -U "$PG_USER" -d "$VERIFY_DB" -v ON_ERROR_STOP=1 -f "${BACKUP_DIR}/database.sql" >/dev/null
TABLE_COUNT=$("${PG_BIN}/psql" -h "$PG_HOST" -p "$PG_PORT" -U "$PG_USER" -d "$VERIFY_DB" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';")

echo "Restore verification passed (restored ${TABLE_COUNT} tables into temporary verification DB)."
