# Deep Technical & Product Research Report (`P20`)

**Target Constraint:** Apple Silicon MacBook Air M5, 16 GB Unified Memory, 512 GB SSD, `$0` mandatory budget, local-first offline execution.

---

## 1. Professional Visual Studio Frontend Architecture

### 1.1 Routing & Server State (`React 19 + Vite`)
Current frontend (`apps/web/src/`) stacks 18 `section.card` blocks vertically (`13,562 px` tall). Evaluating studio-grade React 19 patterns:

| Option | Licence | Maintenance & Compatibility | Benefits | Limitations | Recommendation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **TanStack Router + TanStack Query** | **MIT** | Active; first-class React 19 & TypeScript 5.8 support | Type-safe nested studio routes (`/projects/:projectId/media`, `/datasets/:id/annotate`); Zod-validated URL search params (filters, asset selection, zoom state); `Query` deduplicates StrictMode fetches & manages polling/invalidation cleanly | Slightly higher initial route-tree learning curve than plain JSX links | **SELECT** for `P22` (`ADR-001`) |
| **React Router v7** | **MIT** | Active; React 19 compatible | Broad familiarity; optional codegen `routes.d.ts` | Search-param typing and Query cache coordination require manual glue | Alternative if team prefers RR conventions |
| **Custom React `useState` tabs** | N/A | In-house | Zero dependencies | Loses deep-linking, browser back/forward history, filter URL state, and standardized cache invalidation | **REJECT** (current `App.tsx` already shows scaling failure) |

### 1.2 Visual Inspection, Overlay & Spatial Annotation Canvas
The current UI has `0` `<canvas>` and `0` `<svg>` elements.
- **Selected Engine (`ADR-002`):** Native **HTML5 `<canvas>` + SVG overlay layer** (or lightweight MIT `konva` / `react-konva` if multi-shape hit-testing grows complex) paired with pointer-event zoom (`wheel`), pan (`drag`), swipe split compare (clip-path/canvas blend), and spatial serialization straight to P17 schemas (`classification`, `bbox`, `polygon`, `point`, `measurement_ref`).
- **Why not heavy third-party GIS/CAD viewers:** OpenSeadragon or full Fabric.js are overkill unless gigapixel whole-slide microscopy TIFF tiling is explicitly added later. Direct `<canvas>` + `ImageBitmap` + viewport transforms keeps bundle size under `~50 KB`, supports `60 FPS` pan/zoom on M5, and renders bounding boxes, instance masks, and pixel-to-mm calibration rulers cleanly.

---

## 2. Computer Vision & Deep Learning Architectures

All model families were audited for **accuracy suitability, label cost, memory on 16 GB M5, offline execution, and commercial licence risk**:

| Family / Architecture | Problem Type | Licence | M5 16 GB Feasibility | Label Requirement | Known Limitations & Caveats | Decision |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Classical OpenCV + Scikit-Image** | Edge/contour particle counting, colour stats, ChArUco/checkerboard calibration, CLAHE/NLM restoration | **Apache 2.0 / BSD-3** | Trivial (`< 100 MB` RSS, `1.5–9 ms` @ 1080p observed) | Low / threshold tuning | Breaks on cluttered/textured backgrounds, overlapping particles, or subtle semantic defects | **RETAIN** for metrology, calibration, and simple high-contrast baselines |
| **RT-DETR / RT-DETRv2 (Original Baidu weights)** | Real-time Object Detection (bboxes, object counting) | **Apache 2.0** | High (`ONNX` export runs `CPU`/`CoreML` in `< 1.5 GB` RSS) | Bounding boxes | **Licensing Trap:** If imported via the `ultralytics` Python package, code becomes **AGPL-3.0**. Must consume clean original Apache-2.0 weights/export or independent wrappers (e.g. LibreYOLO/HuggingFace Transformers Apache-2.0 checkpoints) | **RECOMMEND** (`P26`) via pure Apache-2.0 ONNX export |
| **Ultralytics YOLO (v5/v8/11)** | Object Detection / Instance Seg | **AGPL-3.0** (Enterprise paid bypass) | High | Bounding boxes / polygons | **Strong Copyleft Risk:** Embedding Ultralytics in an application or network service obligates disclosing the entire platform source under AGPL-3.0 or buying a paid Enterprise licence (violates `$0` constraint) | **REJECT** for core dependency (`ADR-005`) |
| **Meta SAM 2 (Tiny / Small)** | Interactive & Prompted Instance Segmentation (annotation acceleration + mask extraction) | **Apache 2.0** (weights & core code) | Moderate (`SAM2-Tiny` ~`155 MB` weights; fits in `1–2.5 GB` RSS on M5) | Point/box prompt or zero-shot assist | Heavy for high-throughput batch video on CPU; best used for **interactive Annotation Studio click-to-segment** and bounded single-image masks | **RECOMMEND (Optional Pack/Assist)** in `P26`/`P27` |
| **Intel Anomalib (PatchCore)** | Industrial surface & defect anomaly detection (normal-only training) | **Apache 2.0** | Moderate (`ResNet-18` / `WideResNet-50` memory bank with coreset subsampling) | **Normal-only images** (low annotation burden!) | Nearest-neighbor memory bank grows with dataset size & bakes into `.onnx` bundle; PyTorch `torch.cdist` must use Anomalib's ONNX-safe distance helpers; MPS memory cache requires explicit `sampling_ratio` bounds | **RECOMMEND** (`P26`/`P28`) for manufacturing/surface defect packs |
| **MobileNetV4 / ConvNeXt-Tiny (`timm`)** | Image Classification & compact feature extraction | **Apache 2.0** | Very High (`5–30 MB` ONNX; runs fast on both CPU & CoreML) | Image labels | Whole-image prediction only; requires softmax temperature scaling (`ECE`) for calibrated confidence | **RECOMMEND** (`P26`/`P28`) as deep upgrade over NumPy 51-feature vectors |

---

## 3. Apple Silicon M5 (16 GB Unified Memory) Execution Backends

Primary documentation audit of **ONNX Runtime CoreML EP** vs **PyTorch MPS**:

### 3.1 ONNX Runtime (`1.32.0`, already installed in `.venv`)
- **Providers Observed Locally:** `CoreMLExecutionProvider`, `CPUExecutionProvider`.
- **Measured Baseline (`vision_worker.benchmark`):** Load `71.5 ms` vs `1.43 ms` (CPU); warm trivial op `0.22 ms` vs `0.01 ms` (CPU); max FP16 numerical diff `0.000244 < 1e-3`.
- **Official Technical Caveats (`onnxruntime.ai` docs):**
  1. **Silent CPU Subgraph Partitioning:** CoreML EP silently falls back unsupported operators/types (e.g., `INT8` dynamic quant, non-constant `Slice`/`Resize` attributes, 3D/5D convolutions) onto CPU without raising an exception, which can degrade performance via CPU<->ANE memory copies.
  2. **Dispatch Overhead on Tiny Models:** Sub-millisecond or `< 1 MB` models often run *slower* on CoreML EP than CPU due to marshaling/ANE scheduling overhead (directly confirmed by our `0.22 ms` CoreML vs `0.01 ms` CPU micro-benchmark!).
  3. **Shape Constraints:** CoreML prefers static shapes; dynamic spatial inputs trigger recompilation or CPU fallback.
- **Architectural Rule (`ADR-004`):** Inference runs on **ONNX Runtime** behind `runtime_providers.py`, defaulting small models (`< 5 ms` CPU) to `CPUExecutionProvider`, enabling `CoreMLExecutionProvider` only when an explicit per-model benchmark confirms net speedup + numerical parity (`< 1e-3`), and logging `fallback_used` cleanly.

### 3.2 PyTorch MPS (`Metal Performance Shaders`)
- **Current State:** `torch` is **not installed** in `.venv` (`torch_mps_available: false`), keeping `.venv` compact (`527M`). Installing PyTorch adds ~`400–800 MB`.
- **Official Technical Caveats (`pytorch.org` MPS docs):**
  1. **CPU Fallback Flag (`PYTORCH_ENABLE_MPS_FALLBACK=1`):** Prevents crashes on missing MPS ops by falling back to CPU, **except** for `float64` / `complex128` (Metal Shading Language lacks FP64 and throws `TypeError` — all tensors must be explicitly cast to `float32`).
  2. **Unified Memory Watermarks:** Default `PYTORCH_MPS_HIGH_WATERMARK_RATIO` (`1.7`) can exhaust 16 GB RAM and freeze macOS unless bounded via `torch.mps.set_per_process_memory_fraction(...)` (e.g., `0.45`–`0.55` max -> `~7–8 GB`) and explicit `torch.mps.empty_cache()` between epochs/jobs.
- **Architectural Rule (`ADR-004`):** Keep PyTorch **optional** (only introduced in `P28` as an optional training extra if real-domain tasks require fine-tuning beyond classical + ONNX inference), export trained checkpoints to **ONNX** so production inference stays dependency-light and PyTorch-free (`<= 1.5 GB` RSS).

---

## 4. Dataset Quality, Restoration Integrity & Tooling Ecosystem

### 4.1 Annotation & Dataset Inspection Tooling (`CVAT`, `FiftyOne`, `Label Studio`)
| Tool | Licence | Architecture & RAM Footprint | Evaluation & Integration Choice |
| :--- | :--- | :--- | :--- |
| **CVAT** | **MIT** (Core; Enterprise features proprietary) | Django + React + PostgreSQL + Redis + Kvrocks + ClickHouse + Docker Compose; **16 GB+ RAM recommended**, heavy browser DOM on complex masks | **REJECT as mandatory core runtime** (would consume nearly all 16 GB RAM alongside Postgres + Node + Vision Worker). Support as **optional offline COCO/CVAT XML import/export** (`P27`). |
| **FiftyOne** | **Apache 2.0** (Core SDK) | Python SDK + **MongoDB** database + React app; out-of-core dataset views | **REJECT as mandatory production DB** (introduces duplicate MongoDB daemon contradicting PostgreSQL-only policy). Allow **optional dev export** if a researcher launches it offline. |
| **Label Studio** | **Apache 2.0** (Core) | Django + React/MobX + SQLite/Postgres; **8–16 GB RAM** | **DEFER / Optional interchange.** Same multi-server duplication problem as CVAT. |
| **Native Canvas Annotation Studio + COCO/JSON Interchange** | In-house (**MIT** repo) | Integrated directly into P22/P27 UI writing directly into existing `asset_annotations` / `asset_annotation_versions` PostgreSQL tables | **SELECT (`ADR-006`)**: Zero extra daemons, enforces P17 training authorization & verification status natively, consumes `< 100 MB` browser RAM. |

### 4.2 Model Registry & Observability (`MLflow` vs PostgreSQL + `OpenTelemetry`)
- **Experiment Tracking / Registry (`ADR-007`):** **Retain PostgreSQL-native tables (`training_runs`, `model_evaluations`, `model_artifacts`, `model_deployments`, `model_deployment_events`).** Running a standalone MLflow Tracking Server (`mlflow server`) adds a second stateful UI, conflicts with P17/P19 Ed25519 + workspace RBAC governance, and consumes unnecessary RAM on 16 GB.
- **Observability (`ADR-008`):** Wire the **already-installed `opentelemetry-api` + `opentelemetry-sdk`** (`1.46.1` in `.venv`) + lightweight Node OTel context propagation using **Asynchronous `BatchSpanProcessor`** (never `SimpleSpanProcessor`, which blocks requests synchronously) writing local JSONL/PostgreSQL summary traces indexed by `correlation_id` — zero external Jaeger/MLflow/Prometheus server required by default, optional OTLP endpoint export when configured (`P30`).

### 4.3 Scientific Restoration & Leakage Guardrails
- **Restoration Boundaries:** Denoising (`fastNlMeansDenoisingColored`), flat-field background estimation, and CLAHE (`quality_restoration.py`) alter pixel intensity gradients and can erase sub-threshold particles or merge touching edges. Existing metrology guardrail (`allow_unvalidated_restoration_for_metrology = false` policy) must remain strictly enforced and visible in the UI before job submission.
- **Data Leakage:** Random image splits cause catastrophic optimistic bias on video frames or repeated shots of the same specimen. P17's `media_acquisition_groups` (`specimen_id`, `scene_id`, `session_id`, `device_id`) and SHA-256 + `dHash` near-duplicate gating remain mandatory and must gain visual side-by-side review in `P27`.

---

## 5. Summary of Primary Research Citations
1. **ONNX Runtime CoreML Execution Provider Docs:** https://onnxruntime.ai/docs/execution-providers/CoreML-ExecutionProvider.html (Operator constraints, silent CPU fallback, `MLProgram` vs `NeuralNetwork`, ANE flags).
2. **PyTorch MPS Backend & Memory API Docs:** https://pytorch.org/docs/stable/notes/mps.html (`PYTORCH_ENABLE_MPS_FALLBACK=1`, FP64 restriction, `PYTORCH_MPS_HIGH_WATERMARK_RATIO`, `torch.mps.set_per_process_memory_fraction`).
3. **RT-DETR (Baidu / Apache-2.0) & Ultralytics Licence Disclosures:** https://github.com/lyuwenyu/RT-DETR (Apache 2.0) vs https://github.com/ultralytics/ultralytics (AGPL-3.0 vs Enterprise Commercial Licence).
4. **Meta Segment Anything 2 (SAM 2):** https://github.com/facebookresearch/sam2 (Apache 2.0 checkpoints & inference code).
5. **Intel Anomalib (PatchCore & ONNX Export):** https://github.com/open-edge-platform/anomalib (Apache 2.0; ONNX-safe distance export for PatchCore memory banks).
6. **CVAT (MIT), FiftyOne (Apache 2.0), Label Studio (Apache 2.0):** Official repositories (`cvat-ai/cvat`, `voxel51/fiftyone`, `HumanSignal/label-studio`) for RAM & database footprint comparison.
7. **TanStack Router & TanStack Query:** https://tanstack.com/router & https://tanstack.com/query (MIT, React 19 + TS 5.8).
8. **OpenTelemetry Python & Node SDKs:** https://opentelemetry.io/docs/ (Apache 2.0, `BatchSpanProcessor` latency isolation).
