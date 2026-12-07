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

PG_BIN="/opt/homebrew/opt/postgresql@17/bin"
if [ ! -x "${PG_BIN}/psql" ]; then
  PG_BIN="$(dirname "$(command -v psql)")"
fi

VERIFY_DB="camera_intel_restore_verify"
"${PG_BIN}/dropdb" -h 127.0.0.1 -U ritik --if-exists "$VERIFY_DB" >/dev/null 2>&1 || true
"${PG_BIN}/createdb" -h 127.0.0.1 -U ritik "$VERIFY_DB"

trap '"${PG_BIN}/dropdb" -h 127.0.0.1 -U ritik --if-exists "$VERIFY_DB" >/dev/null 2>&1 || true' EXIT

"${PG_BIN}/psql" -h 127.0.0.1 -U ritik -d "$VERIFY_DB" -v ON_ERROR_STOP=1 -f "${BACKUP_DIR}/database.sql" >/dev/null
TABLE_COUNT=$("${PG_BIN}/psql" -h 127.0.0.1 -U ritik -d "$VERIFY_DB" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';")

echo "Restore verification passed (restored ${TABLE_COUNT} tables into temporary verification DB)."
