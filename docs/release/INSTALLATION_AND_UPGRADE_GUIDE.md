# Installation & Safe Upgrade Guide (`v0.1.0`)

## 1. Prerequisites (Zero-Cost Local Stack)

- **macOS (Apple Silicon) / Linux** with **Node.js >= 24.0.0** and **`pnpm >= 11`**
- **Python 3.12** with **`uv`** (environment at `.venv/`)
- **PostgreSQL 17** running locally on `127.0.0.1:5432`
- **Optional LAN mobile camera HTTPS:** `mkcert` (`./scripts/dev/setup-lan-https.sh`)

## 2. Clean Install

```bash
# 1. Copy environment template and configure strong SESSION_SECRET & database URLs
cp .env.example .env

# 2. Run automated install, migration, and production build verification
bash scripts/release/install-and-verify.sh

# 3. Bootstrap or seed initial local operator workspace
pnpm db:seed
```

## 3. Starting & Stopping Local Services

```bash
./scripts/dev/start.sh          # Fastify API (127.0.0.1:4000)
./scripts/dev/start-worker.sh   # Python CV Worker
pnpm --filter @camera-intel/web dev --port 5173
```

Health & diagnostics:

```bash
./scripts/dev/health.sh
./scripts/dev/diagnostics.sh
```

Stop services cleanly:

```bash
./scripts/dev/stop-worker.sh
./scripts/dev/stop.sh
```

## 4. Safe Upgrade & Recovery Drill

Run the automated upgrade script prior to applying new versions:

```bash
bash scripts/release/upgrade.sh
```

`upgrade.sh` executes four steps in order:
1. Creates a timestamped PostgreSQL dump, media tree copy, and SHA-256 manifest via `./scripts/db/backup.sh`.
2. Verifies full restore of all `30` tables into an isolated temporary verification database (`./scripts/db/restore-verify.sh`).
3. Applies forward-compatible SQL migrations (`pnpm db:migrate`), rebuilds all packages (`pnpm build`), and confirms migration status (`pnpm db:status`).
4. Prints exact rollback instructions referencing the verified backup snapshot (pass `--cleanup-backup` for automated CI/verification drills).
