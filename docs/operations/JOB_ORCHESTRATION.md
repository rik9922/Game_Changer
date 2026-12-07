# Durable Job Orchestration (`P07` / `M07`)

## 1. PostgreSQL-Backed Queue & State Machine

- **Tables (`database/migrations/0004_durable_jobs.sql`):**
  - `analysis_jobs` — authoritative queue state, priority, input asset manifest snapshot (`input_manifest_json`), parameters, lease ownership (`worker_id`, `lease_token`, `lease_expires_at`), retry/timeout budget (`attempt`, `max_attempts`, `timeout_seconds`, `next_run_at`), and cancellation metadata.
  - `job_inputs` — normalized relational link to `media_assets` (`ON DELETE RESTRICT` prevents deleting evidence referenced by queued/historical jobs silently without cascade handling).
  - `job_events` — append-only sequential event log (`UNIQUE (job_id, sequence)`) capturing `job.queued`, `job.leased`, `job.started`, `job.progress`, `job.retry_scheduled`, `job.lease_reclaimed`, `job.succeeded`, `job.failed`, `job.cancelled`, and `job.retried`.
  - `analysis_results` — unique per `job_id` (`UNIQUE (job_id)` guarantees duplicate worker completions cannot create duplicate official results).
- **State Transitions (`apps/api/src/modules/jobs/jobs.state-machine.ts`):**
  - `queued -> leased | cancelled`
  - `leased -> running | queued | retry_wait | cancelled | failed`
  - `running -> succeeded | retry_wait | failed | cancelled`
  - `retry_wait -> queued | cancelled`
  - Terminal `succeeded`, `failed`, `cancelled` cannot auto-transition; operators can explicitly `POST /api/v1/analysis-jobs/:jobId/retry` from `failed` or `cancelled` back to `queued` (resetting `attempt = 0`).

---

## 2. Worker Lease & Fencing Protocol (`apps/api/src/modules/jobs/jobs.routes.ts`)

- Worker endpoints are authenticated via `x-worker-token` (timing-safe comparison against HMAC-derived/configured `workerAuthToken`) and redacted from Pino structured logs (`req.headers["x-worker-token"]`, `*.lease_token`).
- **Atomic Claim:** `POST /api/v1/worker/jobs/claim` calls `reclaimExpiredAndPromoteDue()`, then claims the highest-priority due `queued` job via `SELECT ... FOR UPDATE SKIP LOCKED LIMIT 1`.
- **Lease Fencing:** Every `heartbeat`, `complete`, and `fail` request must match active `worker_id` + `lease_token` and non-cancelled state; stale or cancelled workers receive `409 LEASE_LOST` or `409 JOB_CANCELLED`.
- **Crash & Timeout Recovery:** A background `unref()`ed timer runs every `5s` in non-test environments (or `POST /api/v1/worker/jobs/reclaim`) to promote due `retry_wait` jobs and reclaim expired leases / timed-out jobs (`retry_wait` with exponential backoff `2s * 2^(attempt-1)` up to `60s`, or `failed` when `attempt >= max_attempts`).
- **Bounded Queue Protection:** Default limits (`50` active jobs per workspace, `100` active jobs total on node) return `429 QUEUE_FULL` before exhausting the 16 GB local node.
