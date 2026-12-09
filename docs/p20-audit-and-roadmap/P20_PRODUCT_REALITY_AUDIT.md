# P20 — Product Reality Audit (`P00`–`P19` Verification Baseline)

**Audit Date:** 2026-12-09  
**Baseline Git Commit:** `63f8be7d1f6f8c127ccc46000148be4e99760edb` (`main`)  
**Authorised Scope:** Audit, testing, research, and documentation only (`0` product code, schema, migration, contract, or dependency edits)  
**Target Development Hardware:** Apple Silicon MacBook Air (`arm64`), 16 GB Unified Memory, 512 GB SSD, macOS (`27.2.1`), `$0` mandatory budget

---

## 1. Repository, Environment & Runtime Baseline

### 1.1 Monorepo Inventory
- **Frontend (`apps/web`):** React `19.1.0`, TypeScript `5.8.2`, Vite `6.2.5`, `uqr` `0.1.3` — `9,628` total lines across `App.tsx` (`861` lines), `styles.css` (`639` lines), and 14 domain feature folders (`calibration/`, `camera/`, `collaboration/`, `datasets/`, `deployments/`, `devices/`, `jobs/`, `lib/`, `media/`, `quality/`, `reviews/`, `task-packs/`, `training/`, `transfer/`).
- **Backend API (`apps/api`):** Node.js (`>=24.0.0`), Fastify `5.3.2`, Drizzle ORM `0.45.2`, `pg` `8.15.6`, TypeBox `0.34.28`, `@fastify/websocket`, `@fastify/rate-limit`, `@fastify/cookie`, `@fastify/cors` — 15 domain route/service modules under `apps/api/src/modules/`.
- **Shared Contracts (`packages/api-contracts`):** TypeBox schemas shared between API validation and the web API client (`apps/web/src/lib/api.ts`).
- **Python Vision & Training Runtime (`services/vision_worker`):** Python `3.12.14` isolated in `.venv/` (`527M` disk) — includes `worker.py`, `adapters.py`, `processors.py`, `calibration.py`, `particle_inspection.py`, `particle_eval.py`, `quality_restoration.py`, `dataset_hashing.py`, `media_probe.py`, `runtime_providers.py`, `training_engine.py`, `benchmark.py`.
- **PostgreSQL Database (`database/migrations`):** 14 SQL migrations (`0001_initial_core.sql` through `0014_model_registry_and_deployments.sql`) defining `57` public base tables with append-only/immutability triggers on `model_deployments` and `model_deployment_events` plus `ON DELETE RESTRICT` foreign keys on historical provenance columns.
- **Task Packs (`task-packs/`):** Four seeded built-in packs (`baseline-inspection`, `calibration-check`, `particle-inspection`, `sample-color-stats`).
- **Operational Scripts (`scripts/`):** Separate shell/Node helpers under `scripts/dev/`, `scripts/db/`, `scripts/models/`, `scripts/release/`.

### 1.2 Automated Verification Baseline (`63f8be7d`)
Executed and observed directly on `main`:

| Verification Check | Observed Scope & Output | Verdict |
| :--- | :--- | :--- |
| `biome check .` | `161` files checked, `0` errors | **PASS** |
| `pnpm -r build` & `pnpm -r typecheck` | `@camera-intel/api-contracts`, `@camera-intel/web`, `@camera-intel/api` | **PASS** |
| `@camera-intel/api-contracts` (`vitest`) | `1` file, `19/19` tests | **PASS** |
| `@camera-intel/web` (`vitest`) | `10` files, `15/15` tests | **PASS** |
| `@camera-intel/api` (`vitest`) | `27` files, `67/67` tests (total `101` JS/TS tests) | **PASS** |
| `just test-py` (`ruff`, `pyright`, `pytest`) | `26` Python files formatted, `0` pyright errors, `22/22` tests | **PASS** |
| `just security-full` | `gitleaks` (`29` commits, `0` leaks), `osv-scanner` (`0` issues), `pnpm audit --prod` (`0` vulns), `bandit -ll` (`0` issues), `pip-audit` (`0` vulns) | **PASS** |
| `pnpm db:status` | `14` applied migrations, `0` pending | **PASS** |
| `bash scripts/release/upgrade.sh --cleanup-backup` | `57` tables backed up, SHA-256 verified, restored cleanly | **PASS** |

### 1.3 Live Apple Silicon Hardware & Runtime Measurements (`arm64` M5)
Observed directly from running services and `PYTHONPATH=services .venv/bin/python -m vision_worker.benchmark`:

- **Runtime Versions:** Python `3.12.14`, OpenCV `5.1.0`, NumPy `2.5.5`, scikit-image `0.26.0`, ONNX Runtime `1.32.0`, `torch_mps_available: false` (PyTorch not installed).
- **Available ONNX Execution Providers:** `['CoreMLExecutionProvider', 'AzureExecutionProvider', 'CPUExecutionProvider']`.
- **OpenCV Classical Baseline Latency:**
  - `640x480`: cold `2.55 ms`, warm `1.53 ms` (`654.82 FPS`)
  - `1280x720`: cold `5.51 ms`, warm `4.55 ms` (`219.55 FPS`)
  - `1920x1080`: cold `16.63 ms`, warm `9.07 ms` (`110.21 FPS`)
- **ONNX Runtime Benchmark (synthetic trivial graph):**
  - `CPUExecutionProvider`: load `1.43 ms`, warm `0.01 ms`
  - `CoreMLExecutionProvider`: load `71.5 ms`, warm `0.22 ms`, `fallback_used: false`, `max_abs_diff_vs_cpu: 0.000244140625` (`within_fp16_tolerance_1e_3: true`)
  - Peak benchmark RSS: `167.95 MB`
- **Live Daemon Idle Memory & Repo Disk Footprint:**
  - Node API (`pid 98211`): `~73.2 MB` RSS (`74,928 KB`)
  - Python Vision Worker (`pid 97881`): `~26.7 MB` RSS (`27,296 KB`)
  - Disk footprint: `var/` `4.6M`, `.venv/` `527M`, `node_modules/` `186M` (`~718 MB` total local footprint).

---

## 2. Verified Feature Matrix (`P00`–`P19`)

| Capability | Claimed Phase | Implementation | API | UI | Database | Worker | Test Evidence | Status | Defect | Severity | Recommendation |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Local node runtime & diagnostics | P02 | `scripts/dev/*.sh`, `health.routes.ts` | `/health/live`, `/health/ready`, `/api/v1/node` | Readiness card (`App.tsx`) | Migration status check | Heartbeat JSON in `var/run/` | `runtime-lifecycle.test.ts` + live `diagnostics.sh` | **Partial** | `DEF-08`: No unified supervisor; `start.sh` exited cleanly on non-daemon shell, causing `"Node offline"` when `:5173` stayed up. No UI diagnostics viewer. | **High** | Redesign into unified `just dev` process supervisor + Node Admin/Diagnostics UI |
| Identity, RBAC & workspace isolation | P03 | `auth.service.ts`, `workspaces.policy.ts` | `/api/v1/auth/session`, `/workspaces`, `/members` | Login card + workspace/member cards | `users`, `user_sessions`, `workspaces`, `memberships`, `audit_events` | N/A | `identity-workspace.integration.test.ts` | **Partial** | `DEF-10`: StrictMode double-effect fires `2x 401` console errors on unauthenticated `/api/v1/me`. No first-run admin setup UI (CLI only). | **Medium** | Repair session probe / first-run onboarding |
| Resumable uploads & media ingestion | P04 | `media.routes.ts`, `resumable-upload.ts` | `/uploads`, `/chunks/:idx`, `/finalize` | `App.tsx` legacy upload + `MediaLibraryPanel.tsx` | `upload_sessions`, `upload_chunks`, `media_assets` | Quarantine probe via `media_probe.py` | `media-ingestion.integration.test.ts`, `resumable-upload.test.ts` | **Partial** | `DEF-10`: Duplicate P04 `"Project Evidence Assets"` card rendered alongside P15 `"Media Library"` panel on `/`. | **Medium** | Consolidate into single unified Media Library |
| Browser desktop/mobile camera capture | P05 | `CameraCapturePanel.tsx`, `camera-utils.ts`, `setup-lan-https.sh` | `capture-sessions.routes.ts` | `CameraCapturePanel.tsx` | `capture_sessions` | Quality probe at ingest | Headless Chrome fake-camera test (`camera-utils.test.ts`) | **Partial** | `DEF-09`: Real physical smartphone LAN HTTPS capture (`mkcert`), Safari iOS quirks & exposure/focus hardware bounds not tested on physical phone. | **High** | Execute physical device test matrix in P24 |
| QR device pairing & wireless transfer | P06 | `devices.routes.ts`, `transfer-events.ts`, `uqr` | `/pairing-sessions`, `/devices/exchange`, `/ws/transfers` | `DevicePairingPanel.tsx`, `MobileCompanionView.tsx` | `pairing_sessions`, `devices`, `device_sessions` | N/A | `device-pairing.integration.test.ts` | **Partial** | Companion view works on `?pair=`; desktop layout overflows horizontally at mobile width (`993 px` at `390 px` viewport). | **High** | Fix responsive studio layout & test real mobile LAN transfer |
| Durable PostgreSQL job queue | P07 | `jobs.service.ts`, `jobs.state-machine.ts` | `/analysis-jobs`, `/worker/jobs/*` | `JobsQueuePanel.tsx` | `analysis_jobs`, `job_events`, `job_inputs` | `worker.py` `SKIP LOCKED` claim loop | `jobs-orchestration.integration.test.ts` | **Partial** | `DEF-01` (`worker` ignores `model_deployments`) & `DEF-04` (`JobsQueuePanel` lacks `parameters_schema` form, calibration selector, derivative selector). | **Critical** | Unify worker deployment execution & add dynamic job parameter form |
| Vision worker OpenCV & ONNX runtime | P08 | `worker.py`, `processors.py`, `runtime_providers.py` | `/worker/jobs/*`, `/api/v1/node` | Queue progress & results | `runtime_resource_slots`, `analysis_results` | `OpenCv*` adapters + unused `CoreML` loader | `just test-py` (`22/22`), `benchmark.py` | **Partial** | `DEF-02` & `DEF-07`: Worker statically dispatches only 4 hardcoded OpenCV adapters; `onnxruntime` CoreML EP never used in any real Task Pack; no deep-learning vision models. | **Critical** | Build declarative ONNX/CoreML runtime adapter in P26 |
| Calibration & planar metrology | P09 | `calibration.math.ts`, `calibration.py` | `/calibration-profiles`, `/measurements` | `CalibrationPanel.tsx` | `calibration_profiles`, `measurements` | `run_calibration_check` | `calibration-measurement.integration.test.ts` | **Partial** | `DEF-04`: `CalibrationPanel` requires typing raw `"100,100; 350,100"` strings with zero image canvas or point picker; UI jobs queue cannot attach calibration profile to analysis jobs. | **High** | Add interactive visual canvas metrology & job calibration binding |
| Extensible Task Pack runtime | P10 | `task-packs.service.ts`, `task-packs.validator.ts` | `/task-packs`, `/versions` | `TaskPacksPanel.tsx` | `task_packs`, `task_pack_versions`, `model_artifacts` | `adapters.py` (`TASK_PACK_ADAPTER_MAP`) | `task-packs.integration.test.ts` | **Broken** (for custom packs) | `DEF-02`: Registering a new custom Task Pack via API succeeds in DB, but any queued job fails at execution with `UNSUPPORTED_TASK_PACK` because `adapters.py` hardcodes 4 IDs. | **Critical** | Implement declarative Task Pack pipeline + ONNX/classical step runner |
| Particle & material inspection | P11 | `particle_inspection.py`, `particle_eval.py` | `/analysis-jobs` (`particle-inspection`) | `JobsQueuePanel.tsx` JSON text | `analysis_results` | `OpenCvParticleWatershedAdapter` | `particle-inspection.integration.test.ts` | **Partial** | `DEF-04` & `DEF-07`: Classical Otsu+watershed only; fails on textured backgrounds or overlapping/low-contrast materials without real-domain tuning; UI shows raw text/JSON with no mask/contour overlay viewer. | **High** | Add overlay canvas + ONNX segmentation option + domain pilot validation |
| Review, provenance & export | P12 | `provenance.service.ts`, `reviews-exports.routes.ts` | `/reviews`, `/corrections`, `/provenance`, `/exports` | `ReviewExportPanel.tsx` | `review_records`, `annotations`, `result_corrections`, `export_artifacts` | N/A | `reviews-exports.integration.test.ts` | **Partial** | `DEF-04`: Exports only `json | csv | html` (no PDF, no rendered overlay images); review UI has no visual image/overlay inspection canvas. | **High** | Add visual review canvas + PDF / image-overlay export |
| Collaboration & offline sync | P13 | `collaboration.hub.ts`, `collaboration.routes.ts`, `offline-store.ts` | `/ws/workspaces/:id`, `/drafts`, `/offline-sync` | `CollaborationPanel.tsx` | `annotation_drafts`, `sync_operation_receipts` | N/A | `collaboration-sync.integration.test.ts` | **Partial** | `DEF-09`: Text draft revision check only — no Yjs CRDT (`yjs` absent), no concurrent geometric canvas draft sync, real flaky mobile Wi-Fi soak not tested. | **Medium** | Keep PostgreSQL revision drafts or integrate Yjs only when multi-user spatial editing requires it |
| Security hardening, SBOM & recovery | P14 | `security-hardening.integration.test.ts`, `scripts/release/` | Rate-limit, Helmet headers, CSRF, `/api/v1/audit` | Role gating in panels | Audit events + triggers | Credential token | `just security-full`, `upgrade.sh --cleanup-backup` | **Partial** | `REQUIRE_SIGNED_MODEL_DEPLOYMENTS` defaults to `false`; no UI audit-log/security policy viewer; local LAN TLS cert trust requires manual device install. | **Medium** | Surface Security & Audit Console in Node Admin UI |
| Media Asset Manager & safe deletion | P15 | `media-lifecycle.service.ts`, `media_probe.py`, `reconcile.ts` | `/api/v1/assets/*`, `/retention-holds`, `/safe-delete` | `MediaLibraryPanel.tsx` | `media_assets`, `media_derivatives`, `media_verification_jobs`, `media_retention_*` | `media_probe.py`, thumbnail/preview CLI | `media-asset-manager.integration.test.ts` | **Verified** (backend) / **Partial** (UX) | `DEF-03`: Works well in API/panel, but coexists with redundant P04 asset list and sits in `13,562 px` stacked page without dedicated Media detail route. | **Medium** | Promote to dedicated Media Library route and drop legacy duplicate |
| Image quality & controlled restoration | P16 | `quality.service.ts`, `quality_restoration.py` | `/quality-profiles`, `/restoration-profiles`, `/quality-assessments`, `/restoration-runs` | `QualityRestorationPanel.tsx` | `quality_profiles`, `quality_assessments`, `restoration_profiles`, `restoration_runs` | `quality_restoration.py` | `quality-restoration.integration.test.ts` | **Partial** | `DEF-04`: Restoration derivatives work, but comparison UI has no zoom/pan/swipe slider, and `JobsQueuePanel` cannot select a restored derivative ID when queuing jobs. | **High** | Add interactive zoom/pan compare viewer & wire `input_derivative_id` in Job Setup UI |
| Dataset curation & split leakage gates | P17 | `datasets.service.ts`, `dataset_hashing.py`, `snapshot-hash.ts` | `/training-authorizations`, `/asset-annotations`, `/datasets`, `/publish` | `DatasetsCurationPanel.tsx` | `training_authorizations`, `asset_annotations`, `training_datasets`, `training_dataset_versions`, `dataset_compliance_*` | `dataset_hashing.py` | `datasets-curation.integration.test.ts` | **Partial** | `DEF-04`: Backend supports `bbox`, `polygon`, `instance_mask`, `semantic_mask`, `keypoints`, `measurement_ref`, but **UI only creates whole-image text labels** (`classification`). No COCO/YOLO import/export. | **Critical** | Build Canvas Spatial Annotation Studio & COCO/JSON interchange |
| Reproducible training & evaluations | P18 | `training.service.ts`, `training_engine.py`, `signing.ts` | `/training-jobs`, `/trained-models`, `/signing-keys` | `ModelStudioPanel.tsx` | `training_jobs`, `training_runs`, `model_evaluations`, `trusted_signing_keys` | `training_engine.py` CLI | `training-evaluation.integration.test.ts` | **Partial** | `DEF-07`: Only trains 51-feature NumPy linear/MLP classifiers (`classical_*`); no epoch loss curves, confusion matrix charts, or deep-learning transfer learning UI; `.row-actions` CSS undefined (`DEF-05`). | **High** | Add Model Evaluation Charts & bounded PyTorch MPS/ONNX training option |
| Model governance, deployment & lineage | P19 | `deployments.service.ts`, `0014_*.sql` | `/trained-models/:id/lifecycle`, `/model-deployments`, `/run-deployed`, `/results/:id/lineage` | `DeploymentsLineagePanel.tsx` | `model_deployments`, `model_deployment_events`, `analysis_results` FKs | `training_engine.py predict` | `deployments-lineage.integration.test.ts` + Chromium E2E | **Partial** (UI/Worker split-brain) | `DEF-01` & `DEF-05`: Deployed models are ignored by background `worker.py` + `JobsQueuePanel` (`run-deployed` is isolated); UI buttons/tables lack CSS (`rgb(37,99,235)` secondary buttons). | **Critical** | Unify worker deployment resolution + fix CSS & Lineage visualization |

---

## 3. End-to-End 30-Step User Workflow Audit (Section 4.4)

Executed against `http://127.0.0.1:5173/` and `http://127.0.0.1:4000/`, plus inspection of exact component handlers:

| Step | User Workflow Step | Observed Outcome | Classification | Root Cause / Defect Reference |
| :--- | :--- | :--- | :--- | :--- |
| 1 | Open the application | Loads `18` panels stacked (`13,562 px`), fires `2x 401` on `/api/v1/me`, mobile overflows (`993 px`) | **PARTIAL** | `DEF-03`, `DEF-10` |
| 2 | Authenticate | Email/password login succeeds; no first-run onboarding UI | **PASS** | Minor onboarding gap |
| 3 | Create or select workspace | Works via workspace sidebar card | **PASS** | — |
| 4 | Create or select project | Works via project card | **PASS** | — |
| 5 | Connect a camera | Browser `getUserMedia()` starts on click (`CameraCapturePanel`) | **PASS** (desktop) / **NOT TESTED** (physical phone LAN HTTPS) | `DEF-09` |
| 6 | Capture an image | Captures PNG still & short clip; uploads via resumable chunks | **PASS** | — |
| 7 | Pair a mobile device | Generates QR & short-lived token (`?pair=`) cleanly | **PASS** (API/desktop) / **NOT TESTED** (physical phone) | `DEF-09` |
| 8 | Transfer media | Resumable chunked transfer completes and broadcasts WebSocket event | **PASS** (desktop E2E) | `DEF-09` |
| 9 | View the uploaded original | Shown twice (legacy P04 list + P15 thumbnail card), **no full-resolution zoom/pan viewer** | **PARTIAL** | `DEF-04`, `DEF-10` |
| 10 | Inspect image quality | Assesses blur/noise/contrast/exposure and shows warnings | **PASS** | — |
| 11 | Create a restoration derivative | Creates derivative and displays small side-by-side `<img>`, **no zoom/pan/wipe** | **PARTIAL** | `DEF-04` |
| 12 | Select a Task Pack | Dropdown selects built-in packs; **custom registered packs fail in worker** | **PARTIAL** | `DEF-02` |
| 13 | Configure an analysis | **Fails as product workflow:** cannot edit `parameters_schema`, attach calibration profile, or pick restored derivative in `JobsQueuePanel` | **FAIL** | `DEF-04` |
| 14 | Run the processing job | Background worker executes OpenCV packs, **ignores deployed trained models** | **PARTIAL** | `DEF-01` |
| 15 | Review the result | Shows JSON metadata in panel; **zero image/mask/bbox overlay canvas** | **FAIL** | `DEF-04` |
| 16 | Perform manual correction | Textual correction rationale & numeric value; **no visual spatial correction** | **PARTIAL** | `DEF-04` |
| 17 | Approve the result | Admin/owner review decision persists cleanly with audit trail | **PASS** | — |
| 18 | Generate an export | Exports `json`, `csv`, `html`; **no PDF or overlay image bundle** | **PARTIAL** | `DEF-04` |
| 19 | Create a dataset | Creates draft dataset cleanly | **PASS** | — |
| 20 | Authorize eligible training data | Project/session/asset authorization + withdrawal works cleanly | **PASS** | — |
| 21 | Annotate data | **Fails for detection/segmentation:** UI allows text `classification` labels only; no bbox/polygon/mask tools | **FAIL** | `DEF-04` |
| 22 | Publish a dataset snapshot | Deterministic group-aware split & `snapshot_sha256` works cleanly | **PASS** | — |
| 23 | Train a model | Trains 51-feature NumPy linear/MLP classifiers cleanly; no DL/MPS/ONNX training or loss charts | **PARTIAL** | `DEF-07` |
| 24 | Evaluate the model | Stores split metrics in DB, rendered as plain text table (no confusion matrix or ROC/PR visualization) | **PARTIAL** | `DEF-04` |
| 25 | Approve a model | Admin/owner approval works with disk SHA-256 & eval checks; UI button styling broken (`DEF-05`) | **PARTIAL** | `DEF-05` |
| 26 | Deploy it | Binds exact Task Pack version + triggers; **background queue worker ignores binding** | **PARTIAL** | `DEF-01`, `DEF-05` |
| 27 | Run inference | Succeeds ONLY via dedicated `"Create Job & Run Deployed Inference"` button; normal `"Analysis Job Queue"` + worker ignores deployment | **PARTIAL** | `DEF-01` |
| 28 | Inspect lineage and provenance | Shows full cryptographic chain JSON text cleanly in `lineage-explorer-card` | **PASS** (data) / **PARTIAL** (plain text vs graph/images) | `DEF-05` |
| 29 | Verify rollback | Atomic rollback + DB immutability triggers verified in API & UI | **PASS** | — |
| 30 | Verify retention and deletion restrictions | All 6 blocker classes & tombstones enforced cleanly | **PASS** | — |

---

## 4. Targeted Technical, UX, Security & Resilience Defects

### 4.1 Critical Defect Deep Dive (`DEF-01`: Worker vs Deployed-Model Split-Brain)
- **Files:** `apps/api/src/modules/jobs/jobs.service.ts`, `services/vision_worker/worker.py`, `apps/api/src/modules/deployments/deployments.service.ts`.
- **Exact Behaviour:** When a user queues a job in `JobsQueuePanel.tsx`, the Python daemon `vision_worker` claims it via `POST /api/v1/worker/jobs/claim` and dispatches `TASK_PACK_ADAPTER_MAP['baseline-inspection']` -> `OpenCvBaselineAdapter` (thresholding + connected components). It never queries `model_deployments`. Meanwhile, `DeploymentsService.runDeployedInferenceForJob` synchronously spawns `training_engine.py predict` in the API request handler instead of unified worker scheduling. Worse, if a queued job sits in `queued` state while `vision_worker` is running, `vision_worker` will claim and complete it with the OpenCV adapter before the user can click `"Run Queued"` in `DeploymentsLineagePanel`.

### 4.2 UX & CSS Defects (`DEF-03`, `DEF-04`, `DEF-05`)
- **Viewport Height & Cognitive Overload:** Measuring `1440x900` live DOM yielded `docHeightPx = 13562` (`15.07x` viewport height) with `navElements = 0`. Users must scroll past workspaces, members, device pairing, camera capture, two separate asset panels, quality, datasets, training, deployments, queue, task packs, calibration, review, and collaboration simultaneously.
- **Mobile Overflow (`390x844`):** `scrollWidth = 993 px` vs `innerWidth = 390 px`. Tables and `.status-grid` / flex rows force mobile operators (the very persona meant to pair and capture on a phone) to pan horizontally.
- **Undefined CSS Classes (`DEF-05`):** `DeploymentsLineagePanel.tsx` relies on `.row`, `.stack`, `.secondary`, `.table-wrap`, and `.alert.success`, none of which exist in `apps/web/src/styles.css`. Chromium computed styles confirmed `button.secondary` renders as bright primary blue (`rgb(37, 99, 235)`). `ModelStudioPanel.tsx` similarly references undefined `.row-actions`.

### 4.3 Packaging & Reproducibility (`DEF-06`)
- `pyproject.toml` lists `dependencies = []`. Running `uv sync` or `pip install -e .` on a clean MacBook does **not** install `opencv-python-headless`, `numpy`, `scikit-image`, `scipy`, `pillow`, `onnxruntime`, `pydantic`, `requests`, or `albumentations`. Everything currently works only because `.venv/` was imperatively populated.

### 4.4 Failure-Mode & Resilience Matrix
| Scenario | Test / Observation Method | Outcome | Evidence / Notes |
| :--- | :--- | :--- | :--- |
| API stops while Vite runs | Observed live (`node offline` report) | **FAIL** | Non-daemon `scripts/dev/start.sh` exited leaving Vite on `:5173`; UI showed `"Node offline"` until API restarted as daemon |
| Stale worker lease expiry | Integration test (`jobs-orchestration`, `training-evaluation`) | **PASS** | `409 LEASE_LOST` rejects expired worker writes |
| Interrupted chunked upload & resume | `resumable-upload.test.ts` + `media-ingestion` | **PASS** | Chunk resume & corruption detection work |
| PostgreSQL 57-table backup & restore | `bash scripts/release/upgrade.sh --cleanup-backup` | **PASS** | Restored `57` tables + SHA-256 manifest OK |
| Worker crash / kill mid-job & restart | `jobs-orchestration.integration.test.ts` | **PASS** (lease reclaim) | Reclaims after lease expiry |
| Duplicate client submission | `idempotency_key` integration tests | **PASS** | Returns existing job without duplicate side effect |
| Physical iOS/Android LAN HTTPS camera capture | Not executed on real phone | **NOT TESTED** | Only desktop headless Chrome fake video tested |
| Laptop sleep / wake during active worker job | Not executed | **NOT TESTED** | Needs lease behavior test under OS suspend |
| Actual filesystem `ENOSPC` disk-full write | Only config `minFreeDiskMb` health threshold tested | **NOT TESTED** | Real OS full-disk handling unverified |
