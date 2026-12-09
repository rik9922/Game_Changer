# Next Phase Roadmap (`P21`–`P30`)

This roadmap transforms the `63f8be7` foundation into a complete, usable, multi-industry visual intelligence product. **All phases `P21`–`P30` are `NOT_STARTED` and locked pending explicit human owner authorization.**

Because `P20` uncovered critical runtime split-brain (`DEF-01`), broken CSS (`DEF-05`), missing `pyproject.toml` dependencies (`DEF-06`), and `13,562 px` stacked UI (`DEF-03`), runtime reliability and studio shell fixes are intentionally prioritized **before** deep-learning expansion (`P26`) and domain pilot validation (`P29`).

---

## Phase Overview & Sequence

1. **`P21` — Runtime Reliability, Worker/Deployment Unification & Packaging Repair**
2. **`P22` — Product Shell, Route-Based Studio Navigation & Design System**
3. **`P23` — Visual Workbench, Analysis Configuration & Operator End-to-End Workflows**
4. **`P24` — Camera, Mobile Companion & LAN Reliability Hardening**
5. **`P25` — Media & Image Quality Studio**
6. **`P26` — Pluggable ONNX / CoreML Deep-Learning Runtime & Task Pack SDK**
7. **`P27` — Interactive Dataset & Spatial Annotation Studio**
8. **`P28` — Model Studio, Training Orchestration & Experiment Comparison**
9. **`P29` — Real-World Domain Pilot Validation & Model Operations**
10. **`P30` — Observability, Operational Readiness & Production Local Release**

---

## P21 — Runtime Reliability, Worker/Deployment Unification & Packaging Repair
- **Objective:** Eliminate `DEF-01` (worker/deployed-model split-brain), `DEF-05` (undefined CSS classes), `DEF-06` (empty `pyproject.toml`), `DEF-08` (fragile multi-process startup), and `DEF-10` (initial `401` console noise) while keeping `100%` `P00`–`P19` backward compatibility.
- **Scope:** Unify `JobOrchestrationService.claimNextJob()` and `vision_worker` so queued jobs execute active `model_deployments` (with live checksum/signature check); prevent worker stealing isolated jobs; pin Python deps in `pyproject.toml` + `uv.lock`; add unified foreground supervisor (`just dev` / `scripts/dev/run-local-stack.sh`); fix missing CSS classes in `styles.css`; fix `/api/v1/auth/status` or `/me` unauthenticated probe noise.
- **Explicit Exclusions:** Multi-page router refactor (`P22`), Canvas viewer (`P23`), new DL models (`P26`).
- **Dependencies & Prerequisites:** `P19` accepted.
- **Architecture Decisions:** `ADR-003` (Unified Worker Dispatch), `ADR-009` (Unified Local Supervisor).
- **Implementation Tasks:** Extend `WorkerClaimedJobSchema` with optional `deployed_model` spec -> update `jobs.service.ts` claim & complete paths -> add `training_engine.py` dispatch in `vision_worker/worker.py` -> populate `pyproject.toml` -> add supervisor script -> patch `styles.css` & `/api/v1/me` session probe.
- **API Changes:** Additive optional `deployed_model` object on `WorkerClaimedJobSchema`; additive `GET /api/v1/auth/status` (or non-error unauthenticated envelope).
- **Database Changes:** None.
- **UI Changes:** Fix `.row`, `.stack`, `.secondary`, `.table-wrap`, `.alert.success`, `.row-actions` styles; remove StrictMode `401` console errors on load.
- **Testing Requirements:** Integration test: queue standard job in `JobsQueuePanel` flow -> `vision_worker` claims -> executes active deployed model & writes `model_deployment_id` onto `analysis_results`; fresh virtualenv install test from `pyproject.toml`; supervisor restart test.
- **Acceptance Criteria:** Normal queued jobs execute active deployed models via worker (`DEF-01` closed); fresh venv passes `just test-py`; `0` console `401` errors on login screen; `just check` & `just security-full` pass.
- **Risks & Rollback:** Risk of breaking P07–P11 builtin jobs when no deployment exists -> guard fallback to builtin adapter when no active `model_deployments` row matches `(workspace_id, task_pack_version_id)`. Rollback via Git revert; zero schema changes.
- **Complexity:** Medium.
- **Required Owner Decisions:** Confirm `P19` `ACCEPTED`; approve `P21` scope.

---

## P22 — Product Shell, Route-Based Studio Navigation & Design System
- **Objective:** Replace the `13,562 px` 18-panel single-page stack with a navigable, role-aware, responsive studio shell (`ADR-001`).
- **Scope:** Install `@tanstack/react-router` & `@tanstack/react-query`; create persistent workspace/project context bar, collapsible left sidebar & project tabs (`/overview`, `/capture`, `/media`, `/analyze`, `/results/:resultId`, `/datasets`, `/models`, `/admin`); fix mobile horizontal overflow (`<= 390 px` zero overflow); consolidate duplicate P04 asset list; add first-run admin setup screen & Node Diagnostics panel.
- **Explicit Exclusions:** Canvas overlay/annotation tooling (`P23`/`P27`), PDF generator (`P23`).
- **Dependencies & Prerequisites:** `P21`.
- **Architecture Decisions:** `ADR-001` (`TanStack Router + Query`).
- **Implementation Tasks:** Build layout shell & navigation -> wrap existing panels into clean routes -> remove duplicate `"Project Evidence Assets"` block -> responsive CSS breakpoints (`@media (max-width: 768px)`) -> `/admin` health, audit log, & diagnostics view.
- **API Changes:** Optional `GET /api/v1/system/setup-status` for first-run check (read-only).
- **Database Changes:** None.
- **UI Changes:** Multi-route studio shell, top workspace/project switcher, mobile drawer nav, loading/empty/error/offline banners.
- **Testing Requirements:** Playwright tests across `1440x900` and `390x844` verifying `scrollWidth <= innerWidth`, deep-linked URL reloads, viewer vs owner role nav visibility, and `0` console errors.
- **Acceptance Criteria:** Every `M00`–`M19` workflow reachable in `<= 2` clicks via named routes; zero horizontal overflow on desktop or `390x844` mobile; zero duplicate media panels.
- **Risks & Rollback:** E2E selector breakage during panel reorganization -> preserve existing `data-testid` attributes; Vite bundle isolated to `apps/web`.
- **Complexity:** High.
- **Required Owner Decisions:** Approve `@tanstack/react-router` + `@tanstack/react-query` (`MIT`).

---

## P23 — Visual Workbench, Analysis Configuration & Operator End-to-End Workflows
- **Objective:** Close `GAP-04` and `GAP-05` so operators can inspect images visually, configure Task Pack parameters/calibration/derivatives, pick calibration points on canvas, review overlays, and export PDF + overlay reports.
- **Scope:** Reusable HTML5 `<canvas>` Studio Viewer (zoom/pan, layer toggles, click point picking) -> dynamic form generator for `TaskPackVersion.parameters_schema` -> calibration profile & restored derivative dropdowns in Analysis Workbench -> interactive point clicking in Calibration Studio -> visual detection/mask overlay rendering in Review Studio -> printable/server PDF + overlay PNG export.
- **Explicit Exclusions:** Deep-learning ONNX inference (`P26`), dataset polygon annotation editor (`P27`).
- **Dependencies & Prerequisites:** `P22`.
- **Architecture Decisions:** `ADR-002` (`HTML5 Canvas Studio Engine`).
- **Implementation Tasks:** Build `<VisualCanvasViewer />` -> integrate JSON-schema parameter form in Analysis Workbench -> wire `input_derivative_id`, `restoration_run_id`, and `calibration_profile_id` -> extend `provenance.service.ts` export formats with `pdf` + `overlay_png`.
- **API Changes:** Additive `pdf` and `overlay_png` options on `ExportFormatSchema` (`packages/api-contracts/src/reviews-exports.ts`).
- **Database Changes:** Additive `format` check constraint update if restricted (`Expand -> Migrate`).
- **UI Changes:** Visual Canvas Viewer across Analysis Setup, Calibration, and Review screens.
- **Testing Requirements:** Playwright pointer tests (zoom, pan, point click populating coordinates), analysis job submission with custom params + calibration, PDF export download verification.
- **Acceptance Criteria:** End-to-end operator workflow runs cleanly with zero raw JSON coordinate typing required.
- **Risks & Rollback:** Large image decode lag in browser -> use thumbnail/preview URLs + downscaled display bitmaps for high-res originals.
- **Complexity:** High.
- **Required Owner Decisions:** Choose PDF generation strategy (lightweight headless HTML print/Chromium vs zero-native-dep JS/Python PDF generator).

---

## P24 — Camera, Mobile Companion & LAN Reliability Hardening
- **Objective:** Validate and harden desktop camera capture and physical mobile phone LAN HTTPS pairing/transfer workflows.
- **Scope:** Honest camera capability probing (`MediaTrackCapabilities` shown only when browser actually supports resolution/torch/facingMode); retake/crop preview; mobile companion UX polish inside `MobileCompanionView`; interrupted Wi-Fi retry/reconnect tests; physical smartphone LAN HTTPS verification checklist.
- **Explicit Exclusions:** Native iOS/Android mobile apps (PWA/browser only).
- **Dependencies & Prerequisites:** `P22`.
- **Architecture Decisions:** Retain browser `getUserMedia()` + LAN HTTPS `mkcert` + chunked HTTP resume (`P05`/`P06`).
- **Implementation Tasks:** Capability probe helper without fake slider controls -> upload queue persistence across tab refresh -> mobile companion route polish -> physical Android/iOS LAN test runbook & execution.
- **API Changes:** None (or optional device diagnostics telemetry fields).
- **Database Changes:** None.
- **UI Changes:** Improved camera readiness/permission recovery screens and mobile capture controls.
- **Testing Requirements:** Automated offline-interrupt chunk resume test + documented physical phone (`iOS Safari` + `Android Chrome`) LAN HTTPS evidence log.
- **Acceptance Criteria:** Interrupted mobile uploads recover cleanly; fake/unsupported hardware controls never shown; physical phone capture/pairing signed `PASS`.
- **Risks & Rollback:** iOS Safari `MediaRecorder` codec differences -> explicit capability check with clear still-capture fallback.
- **Complexity:** Medium.
- **Required Owner Decisions:** Provide physical mobile device access on same Wi-Fi for `P24` acceptance test.

---

## P25 — Media & Image Quality Studio
- **Objective:** Deliver a cohesive Media Asset Manager & Image Quality/Restoration Workbench with full original-vs-derivative traceability and retention clarity.
- **Scope:** Dedicated Media Library grid/table with server-backed search/state/retention filters; Asset Inspector drawer showing full verification probe details, SHA-256 verify trigger, hold/delete/purge controls; side-by-side & draggable wipe-slider zoom/pan comparison viewer for restored vs original images; transformation parameter diff history and explicit metrology warning badges.
- **Explicit Exclusions:** Super-resolution / generative inpainting.
- **Dependencies & Prerequisites:** `P23`.
- **Architecture Decisions:** Retain filesystem adapter + immutable versioned quality/restoration profiles.
- **Implementation Tasks:** Canvas wipe comparison component -> asset filter/search controls -> clear ephemeral vs project vs training retention UX prompts before processing.
- **API Changes:** Optional query filters (`state`, `retention_mode`, `q`) on asset list endpoint.
- **Database Changes:** Optional indexes for asset search filters.
- **UI Changes:** Unified `/projects/:projectId/media` studio screen.
- **Testing Requirements:** Playwright tests for search/filter, wipe compare, hold blocking safe-delete, and restoration warning visibility.
- **Acceptance Criteria:** Operators can visually compare original vs enhanced pixels at zoom and clearly understand retention status before analysis.
- **Risks & Rollback:** Memory spike viewing multiple uncompressed originals -> serve verified WebP previews with on-demand original zoom.
- **Complexity:** Medium.
- **Required Owner Decisions:** None.

---

## P26 — Pluggable ONNX / CoreML Deep-Learning Runtime & Task Pack SDK
- **Objective:** Close `DEF-02` and `GAP-09` by replacing hardcoded 4-pack Python dispatch with a safe, declarative Task Pack adapter SDK supporting Apache-2.0 ONNX vision models on CPU + Apple Silicon CoreML (`ADR-004`, `ADR-005`).
- **Scope:** Declarative `execution` pipeline manifest schema (`classification`, `detection`, `instance_segmentation`, `anomaly_detection`, `classical_cv` — zero `eval`/`exec`); runtime ONNX session runner using `CPUExecutionProvider` + benchmark-gated `CoreMLExecutionProvider`; memory-bounded LRU cache (`<= 1` heavy model in RAM on 16 GB M5); canonical bounding-box/polygon/heatmap result serialization; reference Apache-2.0 Task Pack template + SDK guide.
- **Explicit Exclusions:** Mandatory PyTorch runtime dependency, Ultralytics AGPL-3.0 code, remote cloud inference.
- **Dependencies & Prerequisites:** `P21`, `P23`.
- **Architecture Decisions:** `ADR-004` (ONNX Runtime CPU/CoreML), `ADR-005` (Apache-2.0 / MIT Models Only — No AGPL-3.0), `ADR-010` (Declarative Manifest SDK).
- **Implementation Tasks:** Extend `TaskPackManifestSchema` -> refactor `adapters.py` into registry of safe composable step handlers -> build generic ONNX preprocessor/runner/postprocessor (`RT-DETR` box decoder, `Anomalib PatchCore` heatmap decoder, classifier softmax decoder) -> enforce memory & FP16 CoreML parity checks (`<= 1e-3`).
- **API Changes:** Additive `execution_pipeline` & `model_family` fields in Task Pack manifest contracts.
- **Database Changes:** None (stored inside existing `manifest_json`).
- **UI Changes:** Task Pack Catalogue displays model architecture, license badge, memory budget, and hardware acceleration status.
- **Testing Requirements:** E2E test registering a new custom declarative Task Pack + tiny Apache-2.0 ONNX test fixture -> executes via worker without touching core Python files; M5 RSS & latency benchmark report (`< 2 GB` worker RSS).
- **Acceptance Criteria:** New custom Task Pack executes through queue using verified `.onnx` weights with `CoreML`/`CPU` parity logged and `0` core code modifications.
- **Risks & Rollback:** CoreML silent CPU partitioning slowing down small ops -> automatic warmup timing chooses CPU when CoreML overhead exceeds benefit.
- **Complexity:** High.
- **Required Owner Decisions:** Approve Apache-2.0/MIT-only model policy (`ADR-005`).

---

## P27 — Interactive Dataset & Spatial Annotation Studio
- **Objective:** Upgrade Datasets Curation from text-only labels to an interactive visual Dataset & Annotation Workbench supporting bboxes, polygons, points, class balance charts, duplicate visual triage, and COCO/JSON interchange (`ADR-006`).
- **Scope:** Interactive canvas tools drawing `bbox`, `polygon`, `point`, and `classification` wired to `POST /api/v1/assets/:assetId/annotations`; keyboard shortcuts (`W`/`P`/`Enter`/Undo); side-by-side near-duplicate review modal; SVG class distribution & quality breakdown charts; COCO 1.0 JSON import/export for offline interoperability with CVAT or FiftyOne.
- **Explicit Exclusions:** Mandatory Docker CVAT/FiftyOne background daemons (`ADR-006`).
- **Dependencies & Prerequisites:** `P23`.
- **Architecture Decisions:** `ADR-006` (Native Canvas Studio + COCO JSON Interchange).
- **Implementation Tasks:** Spatial shape serialization matching P17 annotation schemas -> verification queue diff UI -> COCO JSON parser/validator (strictly blocking unverified/malformed imports) -> near-duplicate pair inspector.
- **API Changes:** `POST /api/v1/projects/:id/annotations/import-coco` & `GET /api/v1/dataset-versions/:id/export-coco`.
- **Database Changes:** None (`asset_annotations` already supports `bbox`, `polygon`, `instance_mask`, `semantic_mask`, `keypoints`).
- **UI Changes:** Interactive Dataset Studio route `/projects/:projectId/datasets`.
- **Testing Requirements:** Playwright tests drawing bbox/polygon, approving annotation, importing/exporting COCO JSON preserving specimen grouping and preventing data leakage.
- **Acceptance Criteria:** Full detection/classification dataset authored, verified, inspected visually for duplicates/imbalance, and published as reproducible `snapshot_sha256` without external servers.
- **Risks & Rollback:** Browser slowdown with hundreds of polygons -> paginate annotations per asset and draw onto Canvas rather than thousands of DOM nodes.
- **Complexity:** High.
- **Required Owner Decisions:** Confirm native Canvas + COCO JSON suffices (deferring heavy external CVAT server).

---

## P28 — Model Studio, Training Orchestration & Experiment Comparison
- **Objective:** Upgrade Model Studio into a full experiment evaluation & comparison workspace, plus optional bounded transfer learning exported to ONNX for M5 16 GB hardware.
- **Scope:** Training loss/accuracy SVG epoch curves, interactive confusion matrix & PR/calibration (`ECE`) charts, side-by-side two-run comparison table, optional bounded fine-tuning adapter (`timm` classifier / `anomalib` PatchCore coreset / `torch.mps` with `PYTORCH_ENABLE_MPS_FALLBACK=1` + `0.5` memory fraction limit) exporting to `.onnx` so inference stays PyTorch-free.
- **Explicit Exclusions:** Training multi-billion-parameter foundation models from scratch on MacBook Air M5.
- **Dependencies & Prerequisites:** `P26`, `P27`.
- **Architecture Decisions:** `ADR-004`, `ADR-007` (PostgreSQL-Native Registry over MLflow).
- **Implementation Tasks:** Add eval charts & comparison UI -> add optional bounded `[train]` dependency extra (`torch` MPS/CPU) benchmarked on M5 16 GB -> ONNX export step with post-export parity check + SHA-256/Ed25519 signing.
- **API Changes:** Additive `experiment_comparison` query/fields; extended `TrainingArchitectureSchema`.
- **Database Changes:** Additive evaluation/confusion-matrix fields inside existing JSONB columns (`0` breaking schema changes).
- **UI Changes:** Experiment charts, confusion matrices, side-by-side comparison in `/projects/:projectId/models`.
- **Testing Requirements:** Reproducible training test + ONNX export numerical parity check + M5 RSS memory cap (`<= 6 GB` peak during training).
- **Acceptance Criteria:** Operator can compare runs visually, inspect calibrated confidence/confusion errors, export signed `.onnx` weights, and deploy cleanly via P19 pipeline.
- **Risks & Rollback:** PyTorch MPS thermal throttling or memory swap on 16 GB M5 -> strict batch size/epoch/resolution bounds and CPU fallback.
- **Complexity:** High.
- **Required Owner Decisions:** Select whether optional `torch` `[train]` extra is approved for `P28` (~`400–800 MB` disk, free MIT/BSD).

---

## P29 — Real-World Domain Pilot Validation & Model Operations
- **Objective:** Prove scientific validity on a real owner-selected domain using physical camera captures, true calibration targets, and independent holdout data (`GAP-12`).
- **Scope:** Onboard 1–2 real domain datasets with verified open/public licences (plus real Mac/mobile captures in lab lighting); calibrate real camera with printed ChArUco/checkerboard target; evaluate classical vs ONNX model error bounds (`mAP`, `macro-F1`, `ECE`, calibrated `mm` RMSE vs physical caliper ground truth); enable strict `REQUIRE_SIGNED_MODEL_DEPLOYMENTS=true` profile & confidence abstention gates.
- **Explicit Exclusions:** Claiming validation on domains outside the tested pilot dataset.
- **Dependencies & Prerequisites:** `P24`, `P26`, `P28`.
- **Architecture Decisions:** Scientific calibration qualification & signed production deployment policy.
- **Implementation Tasks:** Capture & verify real pilot dataset -> publish calibration qualification record -> train & evaluate model on group-split independent holdout -> author formal Scientific Validation Report with exact limitations & abstention thresholds.
- **API Changes:** Optional domain pack manifest/calibration presets.
- **Database Changes:** None.
- **UI Changes:** Domain pilot Task Pack preset & calibrated accuracy/uncertainty disclosures in Review Studio.
- **Testing Requirements:** Real-media accuracy benchmark report comparing predicted count/dimensions/classes against independent human & physical caliper ground truth.
- **Acceptance Criteria:** Real-world pilot accuracy, calibration RMSE, and abstention metrics documented honestly on independent real captures.
- **Risks & Rollback:** Domain model accuracy falls short of industrial threshold -> adjust capture lighting guidance or abstention threshold; never relax metrics or fabricate claims.
- **Complexity:** Medium-High.
- **Required Owner Decisions:** **Select target initial domain** (e.g., particle/material QC, agricultural leaf/grain inspection, surface defect inspection) and approve real-world sample collection.

---

## P30 — Observability, Operational Readiness & Production Local Release
- **Objective:** Harden diagnostics, end-to-end tracing, clean-machine installation, sleep/wake/disk-full resilience, and release packaging for long-term local operation.
- **Scope:** Wire OpenTelemetry (`BatchSpanProcessor`) across Fastify + Python worker correlation IDs (`ADR-008`) surfaced in `/admin/diagnostics`; execute chaos verification (API restart mid-upload, worker crash mid-job, OS sleep/wake, real disk-space low-water protection); clean-install rehearsal (`uv sync` + `pnpm install` + `migrate` + `backup/restore`); complete operator manual & release checklist.
- **Explicit Exclusions:** Cloud SaaS multi-tenant hosting infrastructure.
- **Dependencies & Prerequisites:** `P21`–`P29`.
- **Architecture Decisions:** `ADR-008` (OpenTelemetry `BatchSpanProcessor` Local Traces).
- **Implementation Tasks:** Instrument Node & Python tracing with local JSONL/DB sink -> add UI trace waterfall lookup by `job_id` -> run full chaos & fresh-install suite -> finalize v1.0 local release docs & SBOM.
- **API Changes:** `GET /api/v1/admin/diagnostics/traces?correlation_id=...` (admin/owner only).
- **Database Changes:** Optional bounded `system_traces_summary` or log retention index.
- **UI Changes:** End-to-end Trace Inspector & System Health Bundle exporter in `/admin`.
- **Testing Requirements:** Chaos suite + clean-checkout install test + `just check && just security-full` + `upgrade.sh` restore drill + full Playwright E2E regression.
- **Acceptance Criteria:** Operator can diagnose any failed upload/job/model workflow in UI via correlation trace, survive process/sleep interruptions without media or DB corruption, and install cleanly from scratch.
- **Risks & Rollback:** Trace storage growth on 512 GB SSD -> strict ring-buffer retention limit (`7 days` / `100 MB` max).
- **Complexity:** Medium.
- **Required Owner Decisions:** Final release sign-off (`v1.0.0-local`) & backup schedule policy.
