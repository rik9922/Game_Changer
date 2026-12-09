# Phase 26 Completion Report — Pluggable ONNX / CoreML Deep-Learning Runtime & Task Pack SDK (`M26`)

**Phase:** `P26` (`M26`) — Pluggable ONNX / CoreML Deep-Learning Runtime & Task Pack SDK  
**Baseline Starting Commit:** `800c1bc` (`main`)  
**Status Requested:** `READY_FOR_REVIEW` (awaiting human owner `ACCEPTED` sign-off; `P27`–`P30` remain `NOT_STARTED (LOCKED)`)

---

## 1. Scope Delivered

Closed `DEF-02` and `GAP-09` by introducing a zero-code-execution declarative Task Pack pipeline runtime supporting permissive Apache-2.0 / MIT ONNX models on CPU and benchmark-gated Apple Silicon `CoreMLExecutionProvider` (`ADR-004`, `ADR-005`, `ADR-010`):

1. **Declarative Task Pack Contracts & Worker Delivery Spec:**
   - [packages/api-contracts/src/task-packs.ts](file:///Users/ritik/Documents/AI_Detection/packages/api-contracts/src/task-packs.ts) & [packages/api-contracts/test/contracts.test.ts](file:///Users/ritik/Documents/AI_Detection/packages/api-contracts/test/contracts.test.ts): Added `'declarative_pipeline'` to `TrustedExecutionAdapterSchema`, typed `TaskPackPipelineStageKindSchema` (`preprocess`, `quality_gate`, `classical_cv`, `onnx_classifier`, `onnx_detector`, `onnx_segmenter`, `onnx_anomaly`, `postprocess_metrology`), optional `execution_pipeline` array (`1..16` stages), and optional `onnx_base64` on `RegisterModelArtifactRequestSchema`.
   - [packages/api-contracts/src/jobs.ts](file:///Users/ritik/Documents/AI_Detection/packages/api-contracts/src/jobs.ts): Added `WorkerTaskPackExecutionSpecSchema` (`task_pack_spec`) onto `WorkerClaimedJobSchema`.

2. **Permissive Licence Policy, ONNX Weight Storage & Lease-Fenced Worker Delivery (`ADR-005`, `ADR-010`):**
   - [apps/api/src/storage/media-storage.ts](file:///Users/ritik/Documents/AI_Detection/apps/api/src/storage/media-storage.ts): Added `writeModelWeightAtomic(...)` on `MediaStorageAdapter`.
   - [apps/api/src/modules/task-packs/task-packs.validator.ts](file:///Users/ritik/Documents/AI_Detection/apps/api/src/modules/task-packs/task-packs.validator.ts) & [apps/api/src/modules/task-packs/task-packs.service.ts](file:///Users/ritik/Documents/AI_Detection/apps/api/src/modules/task-packs/task-packs.service.ts): Enforced `assertPermissiveLicence` rejecting `AGPL-3.0`, `GPL`, `ultralytics`, `proprietary`, and `non-commercial` dependencies (`422 LICENCE_POLICY_VIOLATION`), validated `execution_pipeline` stages strictly, decoded & SHA-256-verified `.onnx` binaries under `models/weights/*.onnx`, and resolved `task_pack_spec` + bound ONNX artifacts on worker claim.
   - [apps/api/src/modules/jobs/jobs.routes.ts](file:///Users/ritik/Documents/AI_Detection/apps/api/src/modules/jobs/jobs.routes.ts) & [apps/api/src/app.ts](file:///Users/ritik/Documents/AI_Detection/apps/api/src/app.ts): Delivered `task_pack_spec` on `POST /api/v1/worker/jobs/claim` and added lease-fenced `GET /api/v1/worker/jobs/:jobId/model-artifacts/:modelArtifactId/weights`.
   - [apps/api/test/task-packs-validator.test.ts](file:///Users/ritik/Documents/AI_Detection/apps/api/test/task-packs-validator.test.ts) & [apps/api/test/task-packs.integration.test.ts](file:///Users/ritik/Documents/AI_Detection/apps/api/test/task-packs.integration.test.ts): Verified declarative schema validation, `AGPL-3.0`/`ultralytics` rejection, `.onnx` storage + SHA-256 verification, claim delivery, and lease-fenced ONNX download.

3. **Python Declarative Pipeline, ONNX Providers, CoreML Parity & M5 Bounded Cache (`ADR-004`):**
   - [services/vision_worker/pipeline.py](file:///Users/ritik/Documents/AI_Detection/services/vision_worker/pipeline.py): Implemented allowlisted declarative stage engine covering all 8 stages without `eval()`, `exec()`, or dynamic code loading.
   - [services/vision_worker/runtime_providers.py](file:///Users/ritik/Documents/AI_Detection/services/vision_worker/runtime_providers.py): Added `benchmark_onnx_providers` comparing `CPUExecutionProvider` vs `CoreMLExecutionProvider` after warmup (`max_abs_diff <= 1e-3`, latency comparison, `fallback_used` + `fallback_reason`, `peak_rss_mb`) and aggressive `gc.collect()` on `ModelCache` eviction (`max_models=1` for ONNX sessions inside `VisionWorker`).
   - [services/vision_worker/adapters.py](file:///Users/ritik/Documents/AI_Detection/services/vision_worker/adapters.py), [services/vision_worker/contracts.py](file:///Users/ritik/Documents/AI_Detection/services/vision_worker/contracts.py), [services/vision_worker/client.py](file:///Users/ritik/Documents/AI_Detection/services/vision_worker/client.py), [services/vision_worker/processors.py](file:///Users/ritik/Documents/AI_Detection/services/vision_worker/processors.py), [services/vision_worker/worker.py](file:///Users/ritik/Documents/AI_Detection/services/vision_worker/worker.py), [services/vision_worker/quality_restoration.py](file:///Users/ritik/Documents/AI_Detection/services/vision_worker/quality_restoration.py): Dispatched `declarative_pipeline` cleanly while keeping legacy 4 built-in adapters 100% compatible.
   - [tests/python/test_declarative_pipeline.py](file:///Users/ritik/Documents/AI_Detection/tests/python/test_declarative_pipeline.py): Verified end-to-end ONNX classifier, segmenter, anomaly, classical CV, pixel/calibrated metrology, parity benchmarking (`peak_rss_mb <= 2500`), SHA-256 tamper rejection, and untrusted stage rejection.

4. **Task Pack UI, SDK Docs & Live Queue Auto-Polling:**
   - [apps/web/src/task-packs/TaskPacksPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/task-packs/TaskPacksPanel.tsx): Surfaced declarative `execution_pipeline` stage chips (`[data-testid="task-pack-pipeline-stages"]`) and artifact SPDX licence + `file-backed` indicator.
   - [apps/web/src/jobs/JobsQueuePanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/jobs/JobsQueuePanel.tsx): Added automatic 1-second active-job status polling while queued/leased/running jobs exist.
   - [docs/operations/TASK_PACK_SDK.md](file:///Users/ritik/Documents/AI_Detection/docs/operations/TASK_PACK_SDK.md): Authored complete declarative Task Pack authoring guide, licence rules, stage contracts, and Apple Silicon execution behavior.

---

## 2. Verification Summary (Section 10 Evidence)

| Check / Requirement | Command / Evidence | Outcome |
| :--- | :--- | :--- |
| Format, Lint, Build, Typecheck & JS/TS Suite | `just check` (`biome check` on 172 files, 3-workspace `tsc`/`vite`, `20` contracts + `21` web + `72` API = `113` JS/TS tests across `40` files) | **PASS** (0 errors) |
| Python Lint, Format, Typecheck & `pytest` | `just test-py` (`ruff check`, `ruff format --check` on 29 files, `pyright`, `pytest` 26/26 passed) | **PASS** (0 errors, 26/26 passed) |
| Security & Vulnerability Audit | `just security-full` (`gitleaks`, `osv-scanner`, `pnpm audit --prod`, `bandit -ll`, `pip-audit`) | **PASS** (0 leaks, 0 CVEs/findings) |
| Migration Status (`0001`–`0016`) | `pnpm db:status` | **PASS** (16 applied / 0 pending) |
| Live Playwright + Vision Worker P26 E2E | Chromium + live Vite (`:5173`), Fastify API (`:4000`), PostgreSQL, Python Vision Worker: verified `422 LICENCE_POLICY_VIOLATION` on `AGPL-3.0`/`ultralytics` model -> uploaded Apache-2.0 `.onnx` classifier artifact -> registered brand-new `declarative_pipeline` Task Pack via `/projects/:id/task-packs` UI (`[data-testid="task-pack-pipeline-stages"]`) -> uploaded & probed PNG -> queued analysis job -> live Python worker downloaded lease-fenced `.onnx` weights, ran CoreML/CPU benchmark + ONNX classification -> UI auto-polled `succeeded` -> `View Result` rendered prediction (`normal`/`defect`) -> `0` console/page/500 errors & `0 px` horizontal overflow on desktop & `390x844` mobile | **PASS** (`ALL_P26_E2E_CHECKS_PASSED`) |

---

## 3. Known Limitations

- Pretrained external weights from HuggingFace/Model Zoo (`RT-DETRv2`, `SAM 2`, `PatchCore`) are intentionally **not** auto-downloaded without operator initiation (`AGENTS.md` / `ADR-005`); teams upload or register curated `.onnx` weights locally via the registry.
- `P27`–`P30` capabilities remain locked until authorized.

---

## 4. Readiness Determination

All `P26` declarative contract, licence-policy, Python ONNX/CoreML parity runtime, SDK documentation, and live Playwright + Vision Worker end-to-end verification checks passed after final code edits.

**Recommendation:** Review `/projects/:projectId/task-packs` and [TASK_PACK_SDK.md](file:///Users/ritik/Documents/AI_Detection/docs/operations/TASK_PACK_SDK.md), then mark **`P26` `ACCEPTED`** when ready before authorizing **`P27`**.
