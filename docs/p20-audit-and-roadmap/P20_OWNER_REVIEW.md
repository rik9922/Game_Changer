# P20 Owner Review — Executive Summary & Decisions Required

**Audit Commit:** `63f8be7d1f6f8c127ccc46000148be4e99760edb` (`main`)  
**Current Phase Status:** `P00`–`P18` `ACCEPTED`; `P19` `READY_FOR_REVIEW`; `P20` `READY_FOR_REVIEW`; `P21`–`P30` `NOT_STARTED (LOCKED)`

---

## 1. What Actually Works Right Now
The **backend engineering foundation is genuine, well-tested, and durable**:
- `14` PostgreSQL migrations across `57` tables with RBAC, CSRF, Ed25519 model signing, SHA-256 quarantine probing, safe deletion blocker enforcement (all 6 classes), group-aware dataset splitting (`snapshot_sha256`), immutable `model_deployments` triggers, and `57`-table backup/restore (`upgrade.sh --cleanup-backup`).
- `just check` passes cleanly (`101` JS/TS tests + `22` Python tests, `0` lint/type/security errors).
- `vision_worker` runs real OpenCV `5.1.0` pipelines cleanly inside `< 170 MB` peak RSS on Apple Silicon (`110 FPS` @ `1080p` baseline).

## 2. Why It Does Not Yet Feel or Operate Like a Complete Product
1. **Worker vs Deployed-Model Split-Brain (`DEF-01`):** Approving and deploying a trained model in `P19` does **not** execute that model when users queue standard jobs in `Analysis Job Queue` (`worker.py` still runs hardcoded `OpenCvBaselineAdapter` and never checks `model_deployments`).
2. **Broken Custom Task Pack Execution (`DEF-02`):** Custom Task Packs can be registered in the database, but fail execution with `UNSUPPORTED_TASK_PACK` because `adapters.py` hardcodes 4 IDs.
3. **18-Panel Vertical Page & Broken Mobile Layout (`DEF-03`, `DEF-05`):** The frontend stacks every `M00`–`M19` panel on `/` (`13,562 px` tall, `0` `<nav>` links, `993 px` horizontal width on a `390 px` phone, missing `.secondary`/`.table-wrap` CSS styles).
4. **Missing Visual Canvas & Parameter Controls (`DEF-04`):** Zero `<canvas>` or `<svg>` elements exist anywhere in the UI: calibration requires typing raw `"100,100; 350,100"` strings, datasets only allow text `classification` labels (no bbox/polygon drawing despite backend support), analysis queue sends hardcoded `parameters: {}` with no calibration/derivative picker, and review exports lack PDF/overlay images.
5. **No Deep-Learning Models or Real Domain Validation (`DEF-07`):** Only classical OpenCV thresholding + 51-feature NumPy linear/MLP whole-image classifiers exist today; `onnxruntime` (`CoreMLExecutionProvider`) is installed but unused by real packs; accuracy has only been checked on synthetic fixtures.
6. **Fragile Startup & Dependency Manifest (`DEF-06`, `DEF-08`):** `pyproject.toml` has `dependencies = []`, and manual separate startup scripts caused `"Node offline"` when `:4000` stopped while `:5173` remained alive.

---

## 3. Recommended Action Plan (`P21` -> `P30`)
Do **not** stack deep learning onto a broken worker/UI foundation. Execute in three clean waves:
- **Wave 1 — Repair Foundation & Studio Shell (`P21` -> `P23`):** Fix worker deployment dispatch, `pyproject.toml`, unified `just dev` supervisor & CSS (`P21`) -> build route-based responsive TanStack Studio Shell (`P22`) -> build shared HTML5 Canvas Viewer, dynamic parameter/calibration/derivative job UI, and PDF/overlay export (`P23`).
- **Wave 2 — Complete Field & ML Studio (`P24` -> `P28`):** Physical mobile LAN HTTPS testing (`P24`) -> unified Media & Quality compare studio (`P25`) -> declarative Apache-2.0 ONNX / CoreML deep-learning runtime & Task Pack SDK (`P26`) -> interactive Canvas bbox/polygon Annotation Studio + COCO interchange (`P27`) -> Model evaluation charts & optional bounded MPS/ONNX transfer learning (`P28`).
- **Wave 3 — Real-World Proof & Release (`P29` -> `P30`):** Calibrated pilot validation on your chosen real domain (`P29`) -> OpenTelemetry local trace diagnostics, chaos/sleep-wake/clean-install tests & `v1.0` local release (`P30`).

---

## 4. Decisions Needed From You Before Authorizing `P21`
1. **Mark `P19` Accepted?** Confirm whether `P19` (`63f8be7`) is accepted or whether `DEF-01`/`DEF-05` fixes should happen first inside **`P21`** (note `P21` explicitly resolves `DEF-01`, `DEF-05`, `DEF-06`, `DEF-08`, `DEF-10`).
2. **Authorize `P21` Implementation?** Approve starting `P21 — Runtime Reliability, Worker/Deployment Unification & Packaging Repair`.
3. **Approve Technology Policies (`ADR-001`–`ADR-010`):**
   - `TanStack Router + Query` (MIT) & HTML5 `<canvas>` Studio Engine (`P22`–`P23`).
   - Strict **Apache-2.0 / MIT** model policy rejecting `AGPL-3.0` Ultralytics (`P26`).
   - Native Canvas Annotation + COCO JSON over heavy Docker CVAT/MongoDB FiftyOne servers (`P27`).
4. **Select First Real-World Domain (`P29` planning):** Which real inspection problem should `P29` validate first (e.g., particle/material inspection, surface defect anomaly detection, agricultural leaf/grain QC, or microscopy)?
