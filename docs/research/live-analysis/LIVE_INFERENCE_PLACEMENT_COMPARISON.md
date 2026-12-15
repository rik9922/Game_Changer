# Live Inference Placement & Runtime Comparison (Part 4.3 & 4.8)

**Research Date:** 2026-12-15  
**Primary Sources:**
- ONNX Runtime Execution Providers & WebGPU EP: https://onnxruntime.ai/docs/execution-providers/ & https://onnxruntime.ai/docs/execution-providers/WebGPU-ExecutionProvider.html
- ONNX Runtime Web in WebGPU tutorial: https://onnxruntime.ai/docs/tutorials/web/ep-webgpu.html
- Measured Evidence: `POC-03` (Browser WebGPU/WASM SIMD/OffscreenCanvas Worker) & `POC-04` (Persistent Python Worker Stream on Apple M5).

---

## 1. Option Comparison (Browser vs. Local Worker vs. Hybrid)

| Criterion | Option A — Pure In-Browser (`ORT-Web` + `opencv.js`) | Option B — Pure Local Python Worker | Option C — Pragmatic Hybrid (**SELECTED**) |
| :--- | :--- | :--- | :--- |
| **Task Pack Reuse (`OpenCV`, `Watershed`, `Py Preprocessing`)** | Low — requires porting Python `preprocessing.py`, `particle_inspection.py`, & watershed to `opencv.js`/TS, risking silent numeric divergence. | **100%** — runs exact same `pipeline.py`, `preprocessing.py`, `calibration.py`, & `ModelCache` as batch jobs. | **100% inference parity** in Python worker + browser handles fast `0.90 ms` preview quality/telemetry & optional future browser ONNX tier. |
| **Apple M5 & Safari Compatibility** | WebGPU EP **unsupported on macOS Safari & iOS Safari**; multi-thread WASM needs `COOP/COEP` (`crossOriginIsolated: false` in `POC-03`). | Chrome, Safari, Android Chrome, iOS Safari **all supported identically** over local HTTP/WS because heavy CV stays on the local M5 Python worker. | Browser UI works across all 4 browsers; M5 Python worker executes heavy vision pipelines cleanly. |
| **Latency & Throughput (`POC-03` / `POC-04`)** | Chrome M5 has WebGPU (25 features) + WASM SIMD (`0.90 ms` worker pixel quality loop), but large WASM bundle + compilation warm-up. | `640x480` OpenCV baseline **`1.26 ms` E2E (`792 FPS`)**, `720p` **`3.10 ms` (`322 FPS`)**, Particle Watershed **`46.11 ms` (`21.68 FPS`)**, ONNX tiny CPU **`1.39 ms` (`721 FPS`)**. | Preview & blur/lum warnings stay instant on client (`< 2 ms`); heavy inference runs `1–46 ms` in persistent Python worker (`<= 153.5 MB` RSS). |
| **Bundle Size & RAM Footprint** | Heavy client WASM downloads (`10–30 MB+` ORT + OpenCV.js) inside mobile browser tabs. | Zero extra WASM bundle bloat on mobile client. | Minimal JS bundle; `ModelCache` keeps warm session inside single M5 Python process. |
| **Offline Mobile Without Workstation** | Can run portable ONNX locally if cached. | Blocked if workstation unreachable. | Supports optional later Phase 8+ pluggable browser `LiveInferenceAdapter` for pure-ONNX portable packs when explicitly offline. |

---

## 2. Default Strategy for All 5 Part 4.3 Operating Scenarios

| # | Operating Scenario | Default Execution Strategy | Disclosure / Fallback |
| :--- | :--- | :--- | :--- |
| **1** | **Desktop webcam attached to M5 workstation** | **Browser capture/schedule (`rVFC`) -> loopback WS -> Fastify/Persistent Local Python Worker** (`Processing Location: Local Workstation Node`). Browser computes non-blocking quality hint (`POC-03`). | If worker offline: preview continues with explicit `Worker Disconnected — Inference Paused` banner (never silent fallback or fake counts). |
| **2** | **Mobile camera directly in mobile browser (connected to local M5 LAN)** | Mobile browser previews locally & sends sampled frames over LAN TLS WS (`POC-05`) to **M5 Local Workstation Worker**; overlays render on phone UI via Event WS. | If Task Pack declares optional browser-compatible ONNX profile, phone may run edge preview in future opt-in release; otherwise discloses `Processing Location: Local Workstation (LAN)`. |
| **3** | **Mobile camera streamed as remote source to desktop operator Studio** | Phone acts as thin camera publisher (`/pair` live mode -> LAN TLS Binary WS -> Workstation Worker -> Desktop Studio & Mobile Telemetry). | Revocation (`DELETE /devices/:id`) immediately kills media WebSocket and releases camera. |
| **4** | **Browser running offline without local workstation access** | Queue/pause live workstation sessions honestly with explicit `Offline — Local Node Unreachable` status; allow still capture to IndexedDB outbox (`pending-upload-store.ts`). | Never claim offline continuous live inference unless Task Pack explicitly ships a validated in-browser WASM profile. |
| **5** | **Low-performance / unsupported browser or heavy model conflict** | Bounded `latest-frame-wins` automatically drops inference rate from `15 FPS` down to `2–5 FPS` cleanly (`POC-02`) or degrades explicitly with Result Age > 2s warning; `heavy_compute_slot_0` coordinates batch/training arbitration. | Explicit **Degraded** banner (`Queue/Hardware Limited — Inference 2.8 FPS, Preview 20 FPS`). |

---

## 3. Runtime & Provider Parity Evidence (`POC-04`, `Part 4.8`)

Measured directly on Apple M5 (`Python 3.12.14`, `OpenCV 5.1.0`, `ONNX Runtime 1.32.0`, `640x480` JPEG decode + `(1,3,64,64)` classifier graph):
- **`CPUExecutionProvider`:** decode `1.258 ms`, inference **`0.030 ms` mean** (`0.025 ms` p50), total E2E `1.386 ms` (`721.17 FPS`).
- **`CoreMLExecutionProvider`:** decode `1.240 ms`, inference **`0.035 ms` mean** (`0.028 ms` p50), total E2E `1.368 ms` (`730.74 FPS`).
- **Key Takeaway (matching Master Directive §4.8 warning):** For compact `64x64` ONNX graphs, `CPUExecutionProvider` slightly outperforms CoreML on per-frame invoke (`0.030 ms` vs `0.035 ms`) while avoiding CoreML graph compilation startup latency (`68.52 ms` recorded in P40 vs `1.63 ms` CPU). **Never force CoreML blindly; use `benchmark_onnx_providers()` + numerical parity gate (`max_abs_diff <= 1e-3`) per model version!**
- **Batch/Worker Refactor Opportunity:** Because live streaming keeps the ONNX session warm in `ModelCache(max_models=1)`, per-frame inference avoids the `TemporaryDirectory` disk reload overhead still present in batch `worker.py:_run_deployed_model()`.
