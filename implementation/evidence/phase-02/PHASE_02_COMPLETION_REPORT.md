# Phase Completion Report — `P02` Local Node & Runtime

- **Phase ID:** `P02`
- **Phase Name:** Local Node & Runtime
- **Status:** `READY_FOR_REVIEW`
- **Pre-change Baseline Commit:** `2c82d3e049f237d745cba8efb2bad3e3be52b170` (`main`)

---

## 1. Implementation Summary

Completed `P02 — Local Node & Runtime` (`M02`) while preserving all accepted `P00` and `P01` functionality and resolving the `gitleaks` false-positive on the `P01` test fixture (`apps/api/test/env-config.test.ts` + `.gitleaksignore`):

- Extended environment validation in `apps/api/src/config/env.ts` and `.env.example` with `NODE_NAME`, `SHUTDOWN_TIMEOUT_MS` (`500..60000`), and `WORKER_HEARTBEAT_STALE_MS` (`1000..300000`).
- Added `NodeDiagnosticsResponseSchema` and `WorkerHeartbeatStatusSchema` to `@camera-intel/api-contracts`.
- Added `apps/api/src/runtime/worker-heartbeat.ts` to read `<varRoot>/run/worker.heartbeat.json` (`not_configured`, `healthy`, `stale`, `invalid`) without crashing on missing/corrupt files.
- Added `apps/api/src/runtime/lifecycle.ts` (`startApiServer`, `PortInUseError`, idempotent `closeGracefully()` with shutdown timeout and PID file cleanup).
- Updated `apps/api/src/app.ts` to emit `x-request-id` on every HTTP response and expand Pino secret redaction (`cookie`, `x-csrf-token`, `authorization`, `password`, `passwordHash`, `token`, `csrfToken`, `sessionSecret`, `databaseUrl`).
- Added authenticated `GET /api/v1/node/diagnostics` in `apps/api/src/modules/health/health.routes.ts` and wired `server.ts` to `startApiServer()`.
- Added `scripts/dev/start.sh`, `scripts/dev/stop.sh`, `scripts/dev/diagnostics.sh`, corresponding `package.json`/`justfile` commands, and `docs/operations/LOCAL_NODE_OPERATIONS.md`.

## 2. Files Changed

| File | Action | Purpose |
| :--- | :--- | :--- |
| `.gitleaksignore` | Created | Narrowly ignore historical `2c82d3e` synthetic fixture fingerprint |
| `.env.example` | Modified | Document `NODE_NAME`, `SHUTDOWN_TIMEOUT_MS`, `WORKER_HEARTBEAT_STALE_MS` |
| `package.json` | Modified | Added `dev:start`, `dev:stop`, `diagnostics`; ordered `check` to build before typecheck |
| `justfile` | Modified | Added `dev-start`, `dev-stop`, `diagnostics` recipes |
| `packages/api-contracts/src/health.ts` | Modified | Added `WorkerHeartbeatStatusSchema` and `NodeDiagnosticsResponseSchema` |
| `packages/api-contracts/test/contracts.test.ts` | Modified | Added valid/invalid schema checks for `NodeDiagnosticsResponseSchema` |
| `apps/api/src/config/env.ts` | Modified | Added validated `nodeName`, `shutdownTimeoutMs`, `workerHeartbeatStaleMs` |
| `apps/api/src/runtime/worker-heartbeat.ts` | Created | Safe worker heartbeat file reader |
| `apps/api/src/runtime/lifecycle.ts` | Created | Port-conflict-safe server startup and bounded graceful shutdown |
| `apps/api/src/app.ts` | Modified | `x-request-id` hook, expanded Pino redaction, optional `loggerStream`, diagnostics auth hook |
| `apps/api/src/modules/health/health.routes.ts` | Modified | Added worker heartbeat status to `/api/v1/node` and authenticated `/api/v1/node/diagnostics` |
| `apps/api/src/server.ts` | Modified | Wired `startApiServer()` and `PortInUseError` diagnostics |
| `apps/api/test/env-config.test.ts` | Modified | Replaced hex literal with expression and tested runtime timeout bounds |
| `apps/api/test/api.integration.test.ts` | Modified | Updated test `AppConfig` fixture for new required config properties |
| `apps/api/test/runtime-lifecycle.test.ts` | Created | Tests for 503 degraded readiness, `x-request-id`, diagnostics auth/non-leakage, worker heartbeat, port conflict, and Pino log redaction |
| `scripts/dev/start.sh` | Created | Port-safe background launcher with `/health/ready` polling and PID file |
| `scripts/dev/stop.sh` | Created | Safe `SIGTERM` shutdown strictly using `var/run/api.pid` |
| `scripts/dev/diagnostics.sh` | Created | Combined Postgres, migration, health, and node summary check |
| `docs/operations/LOCAL_NODE_OPERATIONS.md` | Created | Startup, shutdown, recovery, port-conflict, and worker heartbeat docs |
| `implementation/status/PHASE_STATUS.md` | Modified | Set `P01` to `ACCEPTED`, `P02` to `READY_FOR_REVIEW` |
| `implementation/evidence/phase-02/PHASE_02_COMPLETION_REPORT.md` | Created | Formal Section 10 completion report |

## 3. Acceptance Criteria

| Criterion | Status | Evidence |
| :--- | :--- | :--- |
| Complete local runtime starts reliably | `PASS` | `scripts/dev/start.sh` started PID 20613 and passed `/health/ready` |
| Application detects unavailable dependencies | `PASS` | `runtime-lifecycle.test.ts` verifies HTTP `503` degraded when DB or storage fails |
| Invalid configuration produces clear errors | `PASS` | `env-config.test.ts` (5/5 tests covering missing DB, weak secret, bad port, bad timeouts) |
| Port conflicts do not terminate unrelated applications | `PASS` | `runtime-lifecycle.test.ts` verifies `PortInUseError` while occupying TCP server stays listening; `start.sh` checks socket before launch |
| Shutdown does not corrupt persistent data | `PASS` | `stop.sh` + restart drill verified clean `SIGTERM`, PID file removal, and `users` row count preserved (`1`) |
| Logs do not expose credentials or sensitive media | `PASS` | `runtime-lifecycle.test.ts` verifies Pino stream omits cookie, `x-csrf-token`, and password |
| Restart behaviour is verified | `PASS` | Live drill: `start.sh` → `health.sh` → `diagnostics.sh` → `stop.sh` → `start.sh` → `health.sh` → `stop.sh` |

## 4. Testing Results

| Test Category | Result | Evidence |
| :--- | :--- | :--- |
| Unit testing | `PASS` | `api-contracts`: 4/4; `apps/api`: `env-config` 5/5, `media-storage` 3/3, `runtime-lifecycle` heartbeat; `apps/web`: 1/1; Python: 2/2 |
| Integration testing | `PASS` | `api.integration.test.ts` (3/3) + `runtime-lifecycle.test.ts` (4/4) against `camera_intel_test` |
| API / contract testing | `PASS` | `NodeDiagnosticsResponseSchema` + live `/health/live`, `/health/ready`, `/api/v1/node` |
| End-to-end (Browser UI) | `NOT TESTED` | Deferred to `P05` camera/UI E2E phase |
| Regression testing | `PASS` | `just check` + `pnpm db:status` exited `0` (20 JS/TS tests, 2 Python tests, Biome, tsc, Vite) |
| Security testing | `PASS` | `gitleaks detect --no-banner --source .` (`0` leaks), Pino log redaction test, `/api/v1/node/diagnostics` `401` unauth & non-leakage test |
| Performance testing | `NOT TESTED` | Deferred to `P08` (`POC-05`) |

## 5. Previously Accepted Functionality

- `P00` (repository baseline & DB `0001_initial_core.sql`) and `P01` (Biome, strict TS, Python 3.12 `uv`/`ruff`/`pyright`/`pytest`, `justfile`, `gitleaks`, contract/config tests) — all re-verified `PASS` with zero regressions.

## 6. Data and Security

- `GET /api/v1/node/diagnostics` requires valid session cookie (`401` when unauthenticated) and omits filesystem paths, DB connection strings, and secrets.
- `x-request-id` correlation header verified on `200`, `401`, and `404` responses.
- `.env`, `var/`, `.venv/`, `node_modules/`, and `dist/` remain untracked.

## 7. Performance

- Local `start.sh` startup + `/health/ready` readiness completed in <1s; `stop.sh` clean shutdown completed in <1s. Full workload benchmarks remain deferred to `P08`.

## 8. Known Limitations

- Vision worker process (`services/vision-worker`) is not implemented until `P08`; `worker.status` currently reports `not_configured` unless `<varRoot>/run/worker.heartbeat.json` is written.
- `apps/web` interactive browser E2E remains `NOT TESTED` until `P05`.

## 9. Risks and Blockers

- Recorded in `implementation/risks/RISK_REGISTER.md`.
- No blockers for `P03 — Identity & Workspace`.

## 10. Recovery Procedure

Revert `P02` cleanly to `2c82d3e049f237d745cba8efb2bad3e3be52b170` (`git revert` or `git checkout 2c82d3e` before push) and run `pnpm install && pnpm build`. No database migrations were added or modified in `P02`.

## 11. Final Recommendation

- **Recommendation:** `READY_FOR_REVIEW`
- **Human approval requested:** `YES`
- **Next phase:** `P03 — Identity & Workspace` is **LOCKED** until explicit owner approval of `P02`.
