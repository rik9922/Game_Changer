# Contributing & Local Setup

## Prerequisites (macOS Apple Silicon, Zero-Budget Local Stack)

- Node.js `26.7.0` (see `.node-version`) + `pnpm` (`11.22.0`)
- PostgreSQL `17` (`postgresql@17` running on `127.0.0.1:5432`)
- `uv` (`0.12.9+`) with Python `3.12`
- CLI tools: `ruff`, `pyright`, `gitleaks`, `just`, `pre-commit`, `mkcert`

## Fresh Checkout Setup

1. Copy `.env.example` to `.env` and set a 64-char hex `SESSION_SECRET` (`openssl rand -hex 32`). Never commit `.env`.
2. Create dedicated local databases (replace `<db-user>` or set `PGUSER`, defaults to `$(whoami)`):
   ```bash
   createdb -h 127.0.0.1 -U "${PGUSER:-$(whoami)}" camera_intel_dev
   createdb -h 127.0.0.1 -U "${PGUSER:-$(whoami)}" camera_intel_test
   ```
3. Provision the locked Node and Python 3.12 environments reproducibly:
   ```bash
   pnpm install --frozen-lockfile
   uv sync --locked --dev
   ```
4. Apply migrations, verify build, and optionally seed a local dev operator:
   ```bash
   bash scripts/release/install-and-verify.sh
   pnpm db:seed
   ```
5. Install local pre-commit hooks (optional):
   ```bash
   pre-commit install
   ```

## Common Commands

- `just check` — Run Biome lint/format, TS typecheck, build, Vitest suite, Python ruff/pyright/pytest, and `gitleaks`.
- `pnpm dev:api` / `pnpm dev:web` — Start local Fastify API (`:4000`) and Vite PWA (`:5173`).
- `pnpm health` — Verify `/health/live` and `/health/ready`.

## Rules

- Follow `AGENTS.md` and `docs/phases/IMPLEMENTATION_PLAN_P00_TO_P14.md`.
- Never commit secrets, `.env`, `var/`, `.venv/`, or local media/model binaries.
- Never start a locked phase without owner approval.
