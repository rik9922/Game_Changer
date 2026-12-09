# Architecture Decision Register (`P20` ADRs)

All decisions below strictly honor the `$0` mandatory budget constraint and Apple Silicon MacBook Air M5 (16 GB RAM, 512 GB SSD) local-first target.

---

### `ADR-001`: Frontend Routing & Server State (`TanStack Router` + `TanStack Query`)
- **Status:** Proposed for `P22`
- **Context:** `App.tsx` renders 18 stacked cards (`13,562 px` tall, `0` `<nav>`, `2x 401` StrictMode calls on initial load).
- **Decision:** Retain **React 19 + TypeScript strict + Vite** and adopt **`@tanstack/react-router`** (MIT) + **`@tanstack/react-query`** (MIT).
- **Alternatives Considered:** React Router v7 (MIT — viable, weaker URL search-param Zod inference); custom `useState` tab switching (loses deep-linking, history, and query deduplication).
- **Consequences:** Type-safe deep-linked studio routes, clean StrictMode deduplication, clean project/asset/tab URL search state.

### `ADR-002`: Shared Visual Canvas & Overlay Engine (`HTML5 <canvas>` + SVG Vector Layer)
- **Status:** Proposed for `P23` / `P27`
- **Context:** `0` `<canvas>` and `0` `<svg>` elements currently exist across the UI; operators type pixel strings manually (`CalibrationPanel`) and cannot draw boxes/polygons or inspect masks.
- **Decision:** Build one shared HTML5 `<canvas>` + SVG overlay component for image display, zoom/pan, split-wipe comparison, calibration point picking, detection/mask overlays, and bbox/polygon dataset annotation.
- **Alternatives Considered:** Fabric.js / OpenSeadragon (heavier dependencies unnecessary unless whole-slide gigapixel tiling is needed); raw CSS `<img>` (cannot draw polygons or precise metrology picks).

### `ADR-003`: Unified Job Claim & Deployed-Model Worker Execution
- **Status:** Proposed for `P21` (Critical Fix)
- **Context:** `vision_worker` polls `analysis_jobs` and always executes hardcoded OpenCV adapters, racing with and bypassing `POST /api/v1/analysis-jobs/:jobId/run-deployed` (`DEF-01`).
- **Decision:** Resolve active `model_deployments` bindings server-side inside `JobOrchestrationService` during job queue & claim, attach verified `deployed_model` execution specs onto `WorkerClaimedJobSchema`, and dispatch deployed weight/ONNX execution directly inside `vision_worker` under `heavy_compute_slot_0`.
- **Consequences:** Eliminates worker/API split-brain while preserving `run-deployed` backward compatibility and `ON DELETE RESTRICT` provenance.

### `ADR-004`: ONNX Runtime (`CPU` + Benchmark-Gated `CoreML EP`) for Inference; PyTorch MPS Optional for Training Only
- **Status:** Proposed for `P26` / `P28`
- **Context:** Direct M5 benchmarking (`vision_worker.benchmark`) proved ONNX Runtime `1.32.0` (`CoreMLExecutionProvider` + `CPUExecutionProvider`) is already installed, whereas CoreML adds `71.5 ms` compile overhead (`0.22 ms` vs `0.01 ms` on tiny graphs) and ORT docs warn of silent CPU fallback. PyTorch MPS has `float64` restrictions and `HIGH_WATERMARK_RATIO` memory hazards on 16 GB unified memory.
- **Decision:** Standardize production worker inference on **ONNX Runtime** (no mandatory PyTorch in inference runtime), default lightweight models to `CPUExecutionProvider`, gate `CoreMLExecutionProvider` on per-model warmup speed + FP16 parity (`<= 1e-3`), and keep PyTorch strictly optional inside an isolated `P28` `[train]` extra exporting to `.onnx`.

### `ADR-005`: Strict Permissive Model & Dependency Licence Policy (No Ultralytics `AGPL-3.0`)
- **Status:** Proposed (Effective Immediately / `P26`)
- **Context:** Ultralytics YOLO packages are licensed under **AGPL-3.0** (requiring open-sourcing the full networked/product codebase or purchasing paid Enterprise licences), whereas original Baidu **RT-DETR / RT-DETRv2**, **Meta SAM 2**, **Intel Anomalib (PatchCore)**, and **`timm`** backbones carry **Apache 2.0**.
- **Decision:** Prohibit `ultralytics` and any `AGPL-3.0` / `GPL` / non-commercial weights in core dependencies. Use Apache-2.0 / MIT / BSD models only (`RT-DETR`, `SAM 2`, `Anomalib PatchCore`, `timm`).

### `ADR-006`: Native Canvas Annotation + COCO 1.0 JSON Interchange Instead of Mandatory CVAT / FiftyOne Servers
- **Status:** Proposed for `P27`
- **Context:** CVAT runs a full Django + Redis + Kvrocks + ClickHouse + PostgreSQL stack (`16 GB+` RAM recommended); FiftyOne requires a separate **MongoDB** database. Neither fits comfortably alongside PostgreSQL + Node + Python + Browser inside `16 GB` M5 unified memory.
- **Decision:** Implement spatial annotation natively inside the studio UI writing straight to PostgreSQL `asset_annotations` (`P17`), plus lossless **COCO 1.0 JSON** import/export so advanced researchers can optionally interchange batches with external CVAT/FiftyOne tools offline.

### `ADR-007`: Retain PostgreSQL-Native Model Registry & Experiment Tracking Over Standalone MLflow Server
- **Status:** Proposed (Retain & Extend in `P28`)
- **Context:** PostgreSQL already stores `training_jobs`, `training_runs`, `model_evaluations`, `model_artifacts`, `model_deployments`, and `model_deployment_events` with RBAC and immutability triggers.
- **Decision:** Keep PostgreSQL as the single authoritative tracking & registry store (enriching JSONB curve/confusion metrics cleanly) instead of running an extra `mlflow server` daemon.

### `ADR-008`: Local-First OpenTelemetry (`BatchSpanProcessor`) Diagnostics Without Cloud Services
- **Status:** Proposed for `P30`
- **Context:** `opentelemetry-api` + `opentelemetry-sdk` (`1.46.1`) exist in `.venv` unused. Synchronous span export (`SimpleSpanProcessor`) blocks HTTP requests.
- **Decision:** Wire `BatchSpanProcessor` across Node Fastify & Python worker propagating `trace_id`/`correlation_id` into structured ring-buffered local JSONL logs surfaced inside `/admin/diagnostics`, with optional OTLP endpoint override if user configures one later.

### `ADR-009`: Unified Local Process Supervisor (`just dev`)
- **Status:** Proposed for `P21`
- **Context:** Separate manual startup scripts left Vite `:5173` alive while API `:4000` exited, presenting `"Node offline"` in the browser.
- **Decision:** Provide one cohesive foreground local supervisor launching PostgreSQL health check + Node API + Python Vision Worker + Vite web server with automatic restart/clean `SIGINT`/`SIGTERM` teardown.

### `ADR-010`: Declarative JSON Manifest Execution Pipeline for Task Packs (Zero Arbitrary Code)
- **Status:** Proposed for `P26`
- **Context:** `adapters.py` hardcodes 4 Task Pack IDs (`DEF-02`), breaking custom registered packs; executing arbitrary user Python violates zero-trust local security (`AGENTS.md` §8).
- **Decision:** Allow Task Pack `pack.json` manifests to compose allowlisted typed pipeline stages (`preprocess`, `quality_gate`, `classical_cv`, `onnx_classifier`, `onnx_detector`, `onnx_segmenter`, `onnx_anomaly`, `metrology`) validated against TypeBox schemas — strictly forbidding dynamic code execution.
