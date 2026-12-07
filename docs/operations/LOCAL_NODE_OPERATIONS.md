# Local Node Operations & Recovery (`M02`)

## 1. Environment Configuration

Copy `.env.example` to `.env` and set a 64-character hex `SESSION_SECRET` (`openssl rand -hex 32`).
Required and runtime variables validated by `apps/api/src/config/env.ts`:

- `DATABASE_URL` — PostgreSQL 17 connection string.
- `SESSION_SECRET` — >= 32 characters (placeholder value rejected).
- `API_HOST` / `API_PORT` — bind host and port (default `127.0.0.1:4000`).
- `NODE_NAME` — safe node identifier reported by `/api/v1/node` (defaults to OS hostname).
- `SHUTDOWN_TIMEOUT_MS` — graceful shutdown deadline in milliseconds (`500..60000`, default `10000`).
- `WORKER_HEARTBEAT_STALE_MS` — heartbeat staleness window (`1000..300000`, default `30000`).
- `MIN_FREE_DISK_MB` — readiness disk threshold (default `1024`).

Invalid configuration fails fast at startup with a clear error message and exit code `1`.

## 2. Startup, Shutdown, and Restart

- **Start:** `pnpm dev:start` (or `bash scripts/dev/start.sh`)
  - Checks `var/run/api.pid` and verifies the target port is free before launching.
  - Writes PID to `var/run/api.pid` and logs to `var/logs/api.log`.
  - Waits for `GET /health/ready` to return HTTP `200`.
- **Stop:** `pnpm dev:stop` (or `bash scripts/dev/stop.sh`)
  - Sends `SIGTERM` strictly to the PID recorded in `var/run/api.pid`, waits for graceful close of Fastify and the PostgreSQL pool, and removes `var/run/api.pid`.
- **Diagnostics:** `pnpm diagnostics` (or `bash scripts/dev/diagnostics.sh`)
  - Checks `pg_isready`, `pnpm db:status`, `/health/live`, `/health/ready`, and `/api/v1/node`.
  - Authenticated clients can inspect `GET /api/v1/node/diagnostics` for DB latency, migration counts, RSS/heap memory, storage health, and worker heartbeat status.

## 3. Port Conflicts & Unavailable Dependencies

- **Port conflict (`EADDRINUSE`):** `startApiServer()` throws `PortInUseError`, and `scripts/dev/start.sh` checks socket availability before launch. Neither ever kills unrelated processes.
- **Database / storage failure:** `GET /health/ready` returns HTTP `503` with `status: "degraded"` and pinpoints the failing check (`database`, `migrations`, `media_storage`, or `disk_space`).

## 4. Worker Heartbeat Contract (Prep for `P08`)

Future vision workers report liveness by atomically writing `<VAR_ROOT>/run/worker.heartbeat.json`:

```json
{
  "timestamp": "2026-12-07T18:00:00.000Z"
}
```

`readWorkerHeartbeat()` classifies the file as `not_configured`, `healthy`, `stale`, or `invalid` without crashing the API.

## 5. Logging & Correlation IDs

- Every HTTP response includes an `x-request-id` header (`req_<uuid>`), matching `error.request_id` in error envelopes.
- Pino redacts `req.headers.cookie`, `req.headers["x-csrf-token"]`, `req.headers.authorization`, `*.password`, `*.passwordHash`, `*.token`, `*.csrfToken`, `*.sessionSecret`, and `*.databaseUrl`.
