# Installation & Safe Upgrade Guide

**Baseline:** `P00`–`P70` runtime (`22` SQL migrations, `61` app / `62` PostgreSQL tables, `64` web routes, `8` MIT Task Pack manifests incl. `v0.2.0`, live streaming, advisor & admin console, MIT `LICENSE`) + `P31` reproducible CI/lockfile hardening

## 1. Prerequisites (Zero-Cost Local Stack)

- **macOS (Apple Silicon) / Linux** with **Node.js >= 24.0.0** and **`pnpm >= 11`** (`11.22.0`)
- **Python 3.12** (`>=3.12,<3.13`) with **`uv`** (managed from `pyproject.toml` + `uv.lock` into `.venv/`)
- **PostgreSQL 17** running locally on `127.0.0.1:5432`
- **`ffmpeg` & `ffprobe`** on `PATH` (required for server-side video validation, representative frame extraction, and batch sampling)
- **PostgreSQL client tools (`psql`, `pg_dump`, `pg_isready`)** on `PATH` (for backup/restore drills and `install-and-verify.sh`)
- **Security & automation CLIs (optional for dev, required for `just security-full`):** `just`, `gitleaks`, `osv-scanner`
- **Optional LAN mobile camera HTTPS:** `mkcert` (`./scripts/dev/setup-lan-https.sh`)

## 2. Clean Install

```bash
# 1. Copy environment template and configure strong 32+ char SESSION_SECRET & database URLs
cp .env.example .env

# 2. Provision Python .venv reproducibly from uv.lock and verify Node dependencies + migrations + build
uv sync --locked --dev
bash scripts/release/install-and-verify.sh

# 3. Bootstrap or seed initial local operator workspace
pnpm db:seed
```

Note on pnpm build scripts (`P31`): `pnpm-workspace.yaml` uses strict `allowBuilds` permitting lifecycle scripts **only** for `@biomejs/biome` and `esbuild`.

## 3. Starting & Stopping Local Services

Recommended unified stack (Fastify API `:4000`, Python CV Worker, Vite Web UI `:5173`):

```bash
pnpm dev:stack
```

Or run individual services manually:

```bash
./scripts/dev/start.sh          # Fastify API (127.0.0.1:4000)
./scripts/dev/start-worker.sh   # Python CV Worker
pnpm --filter @camera-intel/web dev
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
2. Verifies full restore of all `62` database tables into an isolated temporary verification database (`./scripts/db/restore-verify.sh`).
3. Applies forward-compatible SQL migrations (`pnpm db:migrate` across `0001`–`0022`), rebuilds all packages (`pnpm build`), and confirms migration status (`pnpm db:status`).
4. Prints exact rollback instructions referencing the verified backup snapshot (pass `--cleanup-backup` for automated verification drills).

Security and release compliance verification:

```bash
just security-full
just sbom
```
