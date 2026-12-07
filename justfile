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
    ruff check tests/python
    ruff format --check tests/python
    PATH="$HOME/.local/bin:$PATH" pyright
    .venv/bin/pytest

db-migrate:
    pnpm db:migrate

db-status:
    pnpm db:status

db-seed:
    pnpm db:seed

health:
    pnpm health

dev-start:
    pnpm dev:start

dev-stop:
    pnpm dev:stop

diagnostics:
    pnpm diagnostics

media-reconcile:
    pnpm media:reconcile

backup:
    pnpm backup

security:
    gitleaks detect --no-banner --source .
