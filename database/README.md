# Database Schema and Migrations

## Ownership

`@camera-intel/api` (`apps/api`) is the sole owner of PostgreSQL schema migrations. SQL migrations live under `database/migrations/` and are tracked in `schema_migrations` with SHA-256 integrity checks.

## Commands

Run from the repository root:

- `pnpm db:migrate` — Apply pending migrations inside transactions.
- `pnpm db:status` — Show applied and pending migrations.
- `pnpm db:seed` — Idempotently create a local development operator, workspace, and default project.

## Backup Note

PostgreSQL stores authoritative metadata, job state, and provenance, while `var/data/media/` stores immutable original captures and derivatives. Backups must snapshot both PostgreSQL and `var/data/media/` together so database records and media files stay consistent.
