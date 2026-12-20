set shell := ["bash", "-cu"]

default:
    @just --list

check:
    pnpm check
    just test-py
    just security

lint:
    pnpm lint

format:
    pnpm format

typecheck:
    pnpm typecheck

build:
    pnpm build

test:
    pnpm test

test-py:
    .venv/bin/ruff check services/vision_worker tests/python
    .venv/bin/ruff format --check services/vision_worker tests/python
    .venv/bin/pyright
    .venv/bin/pytest

db-migrate:
    pnpm db:migrate

db-status:
    pnpm db:status

db-seed:
    pnpm db:seed

health:
    pnpm health

dev:
    bash scripts/dev/run-local-stack.sh

dev-start:
    pnpm dev:start

dev-stop:
    pnpm dev:stop

worker-start:
    pnpm worker:start

worker-stop:
    pnpm worker:stop

worker-benchmark:
    pnpm worker:benchmark

diagnostics:
    pnpm diagnostics

media-reconcile:
    pnpm media:reconcile

backup:
    pnpm backup

security:
    gitleaks detect --no-banner --source .

security-full:
    gitleaks detect --no-banner --source .
    osv-scanner scan source . --format table
    pnpm audit --prod
    .venv/bin/bandit -r services/vision_worker -ll -q
    .venv/bin/pip-audit --local

conformance:
    .venv/bin/python scripts/qa/verify_repo_conformance.py

restore-verify backup_dir:
    bash scripts/db/restore-verify.sh "{{backup_dir}}"

release-upgrade:
    bash scripts/release/upgrade.sh --cleanup-backup

sbom:
    node scripts/release/generate-sbom-and-licences.mjs

release-install:
    bash scripts/release/install-and-verify.sh
