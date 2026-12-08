#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

CLEANUP_BACKUP=false
if [ "${1:-}" = "--cleanup-backup" ]; then
  CLEANUP_BACKUP=true
fi

echo "=== Camera Intelligence Platform — Safe Upgrade & Recovery Verification ==="
echo "1/4 Backing up PostgreSQL and media storage..."
BDIR=$(./scripts/db/backup.sh | awk '/Backup complete:/ {print $3}')
echo "    Backup created at: $BDIR"

echo "2/4 Verifying isolated restore of backup into temporary PostgreSQL database..."
./scripts/db/restore-verify.sh "$BDIR"

echo "3/4 Applying forward-compatible database migrations and building release bundles..."
pnpm db:migrate
pnpm build
pnpm db:status

if [ "$CLEANUP_BACKUP" = true ]; then
  rm -rf "$BDIR"
  echo "4/4 Temporary verification backup cleaned up."
else
  echo "4/4 Verified rollback snapshot preserved at: $BDIR"
fi

echo "Rollback instructions (if needed): stop API/worker, restore PostgreSQL from $BDIR/database.sql, and sync $BDIR/media into \$VAR_ROOT/data/media."
