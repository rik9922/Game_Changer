# Phase Completion Report — `P07` Durable Job Orchestration

- **Phase ID:** `P07`
- **Phase Name:** Durable Job Orchestration
- **Status:** `READY_FOR_REVIEW`
- **Pre-change Baseline Commit:** `a9fe84bbef3a2097ea451db7de459240a88e98e6` (`main`)

---

## 1. Implementation Summary

Implemented `P07 — Durable Job Orchestration` (`M07`) using Expand → Migrate → Contract compatibility without modifying `0001`–`0003` migrations or introducing premature external brokers, and without regressing `P00`–`P06`:

- Added additive migration `database/migrations/0004_durable_jobs.sql` defining `analysis_jobs`, `job_inputs`, `job_events`, and `analysis_results` (with unique `(project_id, idempotency_key)` and `(job_id, sequence)` constraints, plus priority queue index), and added matching Drizzle models in `apps/api/src/db/schema.ts`.
- Added shared job and worker protocol schemas in `packages/api-contracts/src/jobs.ts` (`CreateAnalysisJobRequestSchema`, `AnalysisJobSchema`, `AnalysisJobListResponseSchema`, `JobEventListResponseSchema`, `AnalysisResultSchema`, `WorkerClaimJobRequestSchema`, `WorkerClaimJobResponseSchema`, `WorkerHeartbeatRequestSchema`, `WorkerHeartbeatResponseSchema`, `WorkerCompleteJobRequestSchema`, `WorkerFailJobRequestSchema`, `ReclaimJobsResponseSchema`) and extended `TransferProgressEventTypeSchema` in `packages/api-contracts/src/devices.ts` with `job.queued`, `job.progress`, `job.completed`, `job.failed`, and `job.cancelled`.
- Implemented `apps/api/src/modules/jobs/jobs.state-machine.ts` enforcing legal active/terminal transitions, manual retry rules (`failed`/`cancelled` -> `queued`), and capped exponential retry backoff (`2s`..`60s`).
- Implemented `apps/api/src/modules/jobs/jobs.service.ts` (`JobOrchestrationService`) supporting idempotent job submission (`client_request_id`), bounded active queue limits (`50` per workspace / `100` total returning `429 QUEUE_FULL`), asset verification & `input_manifest` snapshotting, PostgreSQL `FOR UPDATE SKIP LOCKED` concurrent worker claiming, lease-fenced heartbeat (`409 LEASE_LOST` / `409 JOB_CANCELLED`), single-result completion (`UNIQUE (job_id)`), retry scheduling, cancellation fencing, crash/timeout reclaim (`reclaimExpiredAndPromoteDue()`), monotonic `job_events`, and `TransferEventHub` broadcasting.
- Exposed operator & worker HTTP endpoints in `apps/api/src/modules/jobs/jobs.routes.ts` and registered them in `apps/api/src/app.ts` with timing-safe `x-worker-token` verification, Pino redaction (`x-worker-token`, `lease_token`), and a clean `unref()`ed 5s reclaim interval cleared on `onClose`.
- Built `apps/web/src/jobs/JobsQueuePanel.tsx`, added client methods in `apps/web/src/lib/api.ts`, wired live WS `job.*` refreshes in `apps/web/src/devices/DevicePairingPanel.tsx`, and mounted the queue UI in `apps/web/src/App.tsx`.

## 2. Files Changed

| File | Action | Purpose |
| :--- | :--- | :--- |
| `database/migrations/0004_durable_jobs.sql` | Created | Additive `analysis_jobs`, `job_inputs`, `job_events`, `analysis_results` tables and indexes |
| `apps/api/src/db/schema.ts` | Modified | Added Drizzle definitions for the 4 durable job tables |
| `packages/api-contracts/src/{jobs.ts,devices.ts,index.ts}` | Created / Modified | Job, result, event, and worker protocol schemas + WS `job.*` event types |
| `packages/api-contracts/test/contracts.test.ts` | Modified | Added contract validation tests for `P07` job and worker schemas |
| `apps/api/src/modules/jobs/jobs.state-machine.ts` | Created | Strict job transition rules and capped exponential backoff |
| `apps/api/src/modules/jobs/jobs.service.ts` | Created | Transactional PostgreSQL job queue, `SKIP LOCKED` claim, lease fencing, reclaim, cancel, retry |
| `apps/api/src/modules/jobs/jobs.routes.ts` | Created | Operator job APIs + `x-worker-token` worker claim/heartbeat/complete/fail/reclaim APIs |
| `apps/api/src/app.ts` | Modified | Registered `jobsRoutes`, reclaim timer + `onClose` cleanup, log redaction |
| `apps/api/test/jobs-state-machine.test.ts` | Created | Unit tests for job transition rules and exponential backoff |
| `apps/api/test/jobs-orchestration.integration.test.ts` | Created | Integration tests for idempotency, `SKIP LOCKED`, lease fencing, single result, crash/timeout reclaim, cancel, `429 QUEUE_FULL`, WS events |
| `apps/api/test/runtime-lifecycle.test.ts` | Modified | Updated expected `applied_count` to `4` |
| `apps/web/src/jobs/JobsQueuePanel.tsx` | Created | Operator Analysis Job Queue panel (asset selector, submit, cancel, retry, sequential event viewer) |
| `apps/web/src/{lib/api.ts,devices/DevicePairingPanel.tsx,App.tsx,styles.css}` | Modified | Job client API helpers, live WS `job.*` updates, and UI integration |
| `docs/operations/JOB_ORCHESTRATION.md` | Created | State machine, worker lease protocol, bounded queue, and recovery documentation |
| `implementation/status/PHASE_STATUS.md` | Modified | Set `P06` to `ACCEPTED` and `P07` to `READY_FOR_REVIEW` |
| `implementation/evidence/phase-07/PHASE_07_COMPLETION_REPORT.md` | Created | Section 10 completion report |

## 3. Acceptance Criteria

| Criterion | Status | Evidence |
| :--- | :--- | :--- |
| Accepted jobs are not silently lost | `PASS` | Jobs persist durably in PostgreSQL `analysis_jobs` + `job_inputs` + sequential `job_events`; verified across integration tests & Chrome E2E |
| Worker failures & crashes are recoverable | `PASS` | `jobs-orchestration.integration.test.ts` verifies retryable fail -> `retry_wait` -> `attempt = 2`, simulated worker crash (`lease_expires_at` expired) -> `reclaim` -> `failed` after `max_attempts`, and manual operator `retry` |
| Duplicate processing does not create duplicate official results | `PASS` | Concurrent `SKIP LOCKED` claim race yields strictly 1 winner; `UNIQUE (job_id)` on `analysis_results` + lease check rejects duplicate `complete` with `409`; `client_request_id` replay returns `200` with existing job |
| Cancellation works safely | `PASS` | `cancelJob` fences stale workers (`409 JOB_CANCELLED`), prevents `analysis_results` writes, and verified in Chrome E2E (`queued -> cancelled -> retried -> queued`) |
| Queue size bounded & transitions validated | `PASS` | `jobs-state-machine.test.ts` enforces legal transitions; `jobs-orchestration.integration.test.ts` verifies `429 QUEUE_FULL` at bounded limit (`2`) and recovery after cancellation |
| Execution history traceable | `PASS` | `job_events` records sequential `1, 2, 3, 4...` events (`job.queued`, `job.leased`, `job.started`, `job.succeeded`, `job.cancelled`, `job.retried`) plus workspace `audit_events` |
| Real Python Vision Worker runtime execution | `NOT TESTED` | Worker lease protocol is verified end-to-end via HTTP integration tests; connecting the actual Python OpenCV/AI worker process is the scope of `P08` |

## 4. Testing Results

| Test Category | Result | Evidence |
| :--- | :--- | :--- |
| Unit testing | `PASS` | `api-contracts`: 9/9; `apps/web`: 9/9; `apps/api`: `jobs-state-machine.test.ts` (2/2), `upload-concurrency.test.ts` (2/2), plus all existing unit suites; Python `pytest`: 2/2 |
| Integration testing | `PASS` | `jobs-orchestration.integration.test.ts` (3/3) + `device-pairing` (3/3), `capture-sessions` (3/3), `media-ingestion` (3/3), `identity-workspace` (2/2), `api` (3/3), `runtime-lifecycle` (4/4) — 39/39 tests across 13 files in `apps/api` |
| API / contract testing | `PASS` | 9/9 TypeBox schemas, `injectWS` live `job.*` events, live `/health/live` & `/health/ready` (`200`) |
| End-to-end (Browser UI) | `PASS` | Headless Chrome E2E captured fake-camera PNG -> queued job -> expanded Event History (`#1 job.queued`) -> cancelled -> manually retried -> cleaned up with 0 page/HTTP errors |
| Regression testing | `PASS` | `just check && pnpm db:status` exited `0` (Biome 86 files, 3 package builds + typechecks, 57 JS/TS tests, Python `ruff`/`pyright`/2 `pytest` tests, `gitleaks` 0 leaks) |
| Backup & Recovery testing | `PASS` | `scripts/db/backup.sh` + `scripts/db/restore-verify.sh` verified `sha256sums.txt` and restored all 19 tables into isolated temp DB |
| Security testing | `PASS` | Timing-safe `x-worker-token` (`401`), wrong/cancelled `lease_token` (`409`), viewer `403`, cross-workspace asset rejection (`400`), cross-workspace result isolation (`404`), logger redaction, `gitleaks` 0 leaks |

## 5. Previously Accepted Functionality

- `P00`–`P06` (governance, CI, local runtime, identity/roles, chunked media storage/reconcile/backup, browser capture, QR device pairing & WebSocket transfer) — all verified passing with zero regressions (`just check` exit `0` + 19-table backup/restore + Chrome E2E).

## 6. Data and Security

- Additive migration `0004_durable_jobs.sql` applied (`4` applied, `0` pending).
- Worker endpoints reject missing/invalid `x-worker-token` with `401 WORKER_UNAUTHORIZED`; Pino redacts `req.headers["x-worker-token"]` and `*.lease_token`.
- Worker endpoints do not trust filesystem paths from job payloads; `input_manifest_json` snapshots server-verified asset IDs, SHA-256s, MIME types, and sizes.

## 7. Performance

- PostgreSQL `FOR UPDATE SKIP LOCKED` enables contention-free concurrent worker claiming; bounded queue defaults (`50` active jobs/workspace, `100` active jobs/node) protect the 16 GB local host from unbounded queue accumulation. Full sustained CV worker memory/throughput benchmarks are scheduled in `P08`.

## 8. Known Limitations

- Real Python worker execution of computer vision algorithms (OpenCV / CoreML / CPU fallback) is not implemented yet (`P08`), so `JobsQueuePanel` queued jobs remain in `queued` until `P08` connects the Python worker loop or an API caller claims via `/api/v1/worker/jobs/*`.
- Background reclaim polling runs every `5s` when the API process is running; on full API + worker stop/restart, due retries/expired leases reclaim within `<= 5s` of startup or immediately on first worker `claim`.

## 9. Risks and Blockers

- Active risk register in `implementation/risks/RISK_REGISTER.md`.
- Note: `job_inputs.media_asset_id` uses `ON DELETE RESTRICT` to protect audit/provenance integrity; hard-deleting rows from `media_assets` referenced by historical jobs is intentionally blocked (API asset deletion sets `state = 'deleted'` cleanly).

## 10. Recovery Procedure

- Code rollback: `git revert` back to `a9fe84bbef3a2097ea451db7de459240a88e98e6`.
- Database compatibility: `0004_durable_jobs.sql` adds only 4 new tables without modifying `P00`–`P06` schemas or data.

## 11. Final Recommendation

- **Recommendation:** `READY_FOR_REVIEW`
- **Human approval requested:** `YES`
- **Next phase:** `P08 — Vision Worker Runtime` is **LOCKED** until explicit owner approval of `P07`.
