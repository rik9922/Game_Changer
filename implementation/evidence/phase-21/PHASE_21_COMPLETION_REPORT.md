# Phase 21 Completion Report — Runtime Reliability, Worker/Deployment Unification & Packaging Repair (`M21`)

**Phase:** `P21` (`M21`) — Runtime Reliability, Worker/Deployment Unification & Packaging Repair  
**Baseline Starting Commit:** `7a9c671` (`main`)  
**Status Requested:** `READY_FOR_REVIEW` (awaiting human owner `ACCEPTED` sign-off; `P22`–`P30` remain `NOT_STARTED (LOCKED)`)

---

## 1. Scope Delivered

Fixed all `P21`-scoped defects discovered during `P20` (`DEF-01`, `DEF-05`, `DEF-06`, `DEF-08`, `DEF-10`) with zero regressions across `P00`–`P20`:

1. **Unified Worker & Deployed-Model Execution (`DEF-01` Fixed):**
   - `packages/api-contracts/src/jobs.ts`: Added `WorkerDeployedModelSpecSchema` and optional `deployed_model` field on `WorkerClaimedJobSchema` (`contracts.test.ts`).
   - `apps/api/src/modules/deployments/deployments.service.ts`: Extracted shared `resolveAndVerifyActiveDeployment()` validating live disk SHA-256, signature status, and `REQUIRE_SIGNED_MODEL_DEPLOYMENTS` policy; made `runDeployedInferenceForJob()` idempotent if background worker already completed the job with the active deployment.
   - `apps/api/src/modules/jobs/jobs.routes.ts` & `apps/api/src/app.ts`: `POST /api/v1/worker/jobs/claim` now resolves the active `model_deployments` binding for `(workspace_id, task_pack_version_id)`, attaches `deployed_model` onto the claim, and fails the job cleanly (`ARTIFACT_CHECKSUM_MISMATCH` / `INVALID_MODEL_SIGNATURE` / `UNSIGNED_MODEL_BLOCKED`) if active deployed weights fail live verification instead of silently falling back to OpenCV. Added lease-gated `GET /api/v1/worker/jobs/:jobId/model-weights` endpoint.
   - `services/vision_worker/{contracts.py,client.py,worker.py}`: Background `VisionWorker` downloads weights over the active lease, verifies SHA-256 (`WEIGHT_CHECKSUM_MISMATCH` on tamper), runs `predict_with_weights`, and posts `model_provenance` onto `complete` so standard queued jobs persist `ON DELETE RESTRICT` provenance & lineage identically to `/run-deployed`.

2. **Python Packaging Reproducibility (`DEF-06` Fixed):**
   - `pyproject.toml`: Populated exact runtime dependencies (`albumentations`, `numpy`, `onnxruntime`, `opencv-python-headless`, `opentelemetry-api`, `opentelemetry-sdk`, `pillow`, `pydantic`, `requests`, `scikit-image`, `scipy`) + `dev` group (`bandit`, `hypothesis`, `pip-audit`, `pytest`, `pytest-cov`); verified resolution via `uv pip compile pyproject.toml`.

3. **CSS Utility Classes & StrictMode `401` Elimination (`DEF-05` & `DEF-10` Fixed):**
   - `apps/web/src/styles.css`: Defined `.row`, `.stack`, `.row-actions`, `button.secondary` (`#e2e8f0`), `.alert.success` (`#ecfdf5`), and responsive `.table-wrap` (`overflow-x: auto`).
   - `packages/api-contracts/src/auth.ts`, `apps/api/src/modules/auth/auth.routes.ts`, `apps/web/src/lib/api.ts`: Added `GET /api/v1/auth/status` returning `200 { authenticated: false | true, user, csrf_token }` and switched `getCurrentSession()` to probe `/api/v1/auth/status`, eliminating initial unauthenticated `401` console noise while keeping `GET /api/v1/me` intact.

4. **Unified Local Stack Supervisor (`DEF-08` Fixed):**
   - Added [scripts/dev/run-local-stack.sh](file:///Users/ritik/Documents/AI_Detection/scripts/dev/run-local-stack.sh), `just dev` ([justfile](file:///Users/ritik/Documents/AI_Detection/justfile)), and `"dev:stack"` ([package.json](file:///Users/ritik/Documents/AI_Detection/package.json)) to manage PostgreSQL readiness, migrations, seeding, Fastify API, Python worker, and Vite dev server under one supervisor with automatic bounded restarts and clean `SIGINT`/`SIGTERM` shutdown.

---

## 2. Verification Summary (Section 10 Evidence)

| Check / Requirement | Command / Evidence | Outcome |
| :--- | :--- | :--- |
| Format & Lint (`Biome` 161 files) | `pnpm lint` (`just check`) | **PASS** (0 errors) |
| TypeScript Build & Typecheck (`api-contracts`, `web`, `api`) | `pnpm build && pnpm typecheck` (`just check`) | **PASS** (0 errors) |
| Shared Contracts Tests (incl. `P21` claim/auth status) | `packages/api-contracts` `vitest run` | **PASS** (20/20 tests) |
| Web Unit Tests (incl. `getCurrentSession` non-401 probe) | `apps/web` `vitest run` (10 files) | **PASS** (16/16 tests) |
| P00–P21 API Integration Suite (incl. worker claim/weights/tamper) | `apps/api` `vitest run` (27 files) | **PASS** (68/68 tests; total `104` JS/TS tests) |
| Python Lint, Format, Typecheck & `VisionWorker` Deployed Tests | `just test-py` (`ruff`, `pyright`, `pytest`) | **PASS** (23/23 tests, 0 pyright errors) |
| Python Dependency Resolution Check | `uv pip compile pyproject.toml --quiet` | **PASS** (resolved cleanly on macOS `arm64`) |
| Security & Vulnerability Audit | `just security-full` (`gitleaks`, `osv-scanner`, `pnpm audit --prod`, `bandit -ll`, `pip-audit`) | **PASS** (0 leaks, 0 CVEs/findings) |
| Migration Status (`0001`–`0014`) & 57-Table Restore Drill | `pnpm db:status && bash scripts/release/upgrade.sh --cleanup-backup` | **PASS** (14 applied / 0 pending; 57 tables restored) |
| Live Browser & Background Worker E2E | Headless Chromium on live `:5173` + rebuilt `:4000` + live Python worker | **PASS** (`console_errors: 0`, `http_errors: 0`, `.secondary` bg `rgb(226, 232, 240)`, background worker completed standard queued job using `mdep_ecb7d25b-...` predicting `"quartz"`) |
| Standalone Clean-Temp-Venv `pip install` & Interactive `just dev` `SIGINT` Stress Test | Verified syntax (`bash -n`) and `uv pip compile pyproject.toml`; full clean-dir install rehearsal deferred to `P30` (or owner manual `just dev`) | **NOT TESTED** interactively in this run |

---

## 3. Known Limitations

- Remaining product gaps documented in `P20` — specifically route-based studio navigation (`P22`), HTML5 `<canvas>` overlay/parameter/calibration/annotation UIs (`P23`/`P27`), mobile responsive table/grid breakpoints (`P22`), and ONNX deep-learning adapters (`P26`) — remain intentionally scoped to their respective locked phases (`P22`–`P30`).

---

## 4. Readiness Determination

All `P21` acceptance criteria passed with zero regressions across `P00`–`P20`.

**Recommendation:** Ready for human owner review and `ACCEPTED` sign-off before authorizing `P22`.
