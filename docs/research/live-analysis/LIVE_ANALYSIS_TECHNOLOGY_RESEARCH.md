# Live Analysis Technology Research (Master Synthesis — Part 4.1–4.10)

**Research Date:** 2026-12-15  
**Target Hardware:** Apple Silicon `Apple M5` (`arm64`, 10 cores, `16 GiB` unified memory) + macOS/iOS/Android browsers  
**Budget Constraint:** `$0` mandatory software/infrastructure budget; offline-capable, local-first execution

This document synthesizes Part 4.1–4.10 decisions backed by `2026-12-15` primary specifications and isolated Apple M5 POCs (`POC-01` through `POC-05`). Companion deep-dives sit alongside this document in `docs/research/live-analysis/`.

---

## 1. Decision Summary Matrix

| Area | Selected Approach | Confidence | POC / Evidence Basis |
| :--- | :--- | :--- | :--- |
| **4.1 Camera Acquisition** | `getUserMedia()` + explicit **Start Camera** gesture + `HTMLVideoElement.requestVideoFrameCallback()` (with `requestAnimationFrame` fallback) + `createImageBitmap()` | High | `POC-01` (`435 ms` acquire, `20.0 FPS` track, `50.02 ms` p50 delta, clean track teardown); MDN iOS 15.4+ support |
| **4.2 Frame Scheduling & Backpressure** | **Latest-frame-wins bounded buffer** (`maxQueue = 1`, `maxInFlight = 1`) executed off the preview loop via Web Worker / worker ACK pacing | High | `POC-02` (under `350 ms` lag: preview locked at `20.29 FPS`, `10` processed, `59` superseded, `+0.04 MB` JS heap) |
| **4.3 Inference Placement** | **Option C (Pragmatic Hybrid):** Browser handles preview, frame scheduling, lightweight quality diagnostics & canvas overlay; **persistent local Python worker stream** is primary inference engine; browser WASM SIMD optional later for sub-10 MB portable ONNX models | High | `POC-03` + `POC-04` (`640x480` OpenCV baseline `1.26 ms` mean / `792 FPS`; Watershed `46.11 ms` / `21.68 FPS`; tiny ONNX CPU `1.39 ms` E2E; peak RSS `153.5 MB`) |
| **4.4 Mobile-to-Workstation Transport** | **Option A: Binary WebSocket over LAN TLS (`@fastify/websocket`) with ACK-paced JPEG/WebP frames** on Media Plane + JSON WS on Control/Event Planes (`devtok_` device auth) | High (sim) / Pending field phone test | `POC-05` (`480p` Wi-Fi sim `14.8 FPS`, `5.58 Mbps`, `14.16 ms` p50; congested `75 ms` RTT bounded at `14.4 FPS` w/ `39` clean drops; `4.07 ms` reconnect). Zero TURN/STUN cost |
| **4.5 Task Pack Live Contract** | Additive optional `live` block inside `TaskPackManifestSchema` reusing existing `preprocessing.py` and `pipeline.py` stages | High | Inspected `packages/api-contracts/src/task-packs.ts` (`additionalProperties: false`); prevents dual-pipeline drift |
| **4.6 Object Tracking** | **Pure Python/SciPy Kalman + Two-Stage IoU/Hungarian Association (ByteTrack-style MIT pattern)** using existing `scipy.optimize.linear_sum_assignment` + `numpy` (`0` new GPL/heavy deps) | Medium-High (awaiting `POC-07`) | ByteTrack/OC-SORT MIT licences verified; separates current-frame detections from active tracks & unique cumulative totals |
| **4.7 Telemetry & UI Cadence** | Independent throttled channels: preview native FPS, overlay updates per inference result (`5–15 Hz`), numeric summary aggregates `2–4 Hz`, explicit `stale` badge when result age > threshold | High | Enforces Master Directive Part 12 honesty rules |
| **4.8 Runtime Execution** | Python `onnxruntime` CPU default + parity-gated (`<= 1e-3`) `CoreMLExecutionProvider` + OpenCV; `ModelCache` kept resident in persistent worker stream | High | `POC-04` (`onnx_cpu` `0.030 ms` vs `onnx_coreml` `0.035 ms` inf; OpenCV `5.1.0` fast path); ORT-Web WebGPU unsupported on Safari/iOS |
| **4.9 Video Encode / Decode** | Live transport uses hardware-friendly browser `<canvas>`/`OffscreenCanvas` -> JPEG (`Q75–Q80`) for LAN stream; optional clip recording preserves `MediaRecorder` (`VP9`/`VP8`/`H.264` MP4) + existing `ffmpeg` probe | High | Chrome `158` & Safari support JPEG `toBlob`/`convertToBlob` and WebCodecs (`16.4+`), whereas Chromium vs Safari WebCodecs H.264/VP9 hardware profiles diverge |
| **4.10 Long-Running Stability** | Persistent worker enforces RSS ceiling, GC/pool reuse, single-slot waiting buffer, `visibilitychange` auto-pause option, `heavy_compute_slot_0` arbitration, and watchdog reconnect | Medium-High (awaiting `POC-08` soak) | `POC-02` heap delta `<= +0.07 MB`; `POC-04` peak worker RSS `153.52 MB` vs P40 batch `577.5 MB` |

---

## 2. Detailed Evaluation Records (Part 4 Mandatory Criteria)

### 2.1 Continuous Camera Acquisition & Frame Scheduling (4.1 & 4.2)
- **Problem:** Sample camera frames continuously without freezing preview or accumulating stale frames.
- **Candidates Evaluated:** `HTMLVideoElement.requestVideoFrameCallback()` (`rVFC`), `requestAnimationFrame()` (`rAF`), `setInterval`, `MediaStreamTrackProcessor` (`Insertable Streams`).
- **Official Sources (Accessed `2026-12-15`):**
  - MDN `HTMLVideoElement.requestVideoFrameCallback()`: https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback (Safari iOS `15.4+`, Safari macOS, Chrome, Firefox `132+`).
  - MDN `MediaStreamTrackProcessor`: https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrackProcessor (Chrome `94+`, Safari iOS `18+`, absent in Firefox without polyfill).
  - MDN WebCodecs API (`VideoFrame`): https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API (Safari iOS `16.4+`, Chrome `94+`).
- **Licence / Cost:** W3C/WHATWG browser built-ins, `$0`.
- **Measured Evidence (`POC-01`, `POC-02`):** Chrome `158/159` on Apple M5 exposed `rVFC`, `MediaStreamTrackProcessor`, `VideoFrame`, and `OffscreenCanvas` (`100%`). With `350 ms` worker lag, `rVFC` + `maxQueue=1` kept preview cadence flat at `20.29 FPS` (`mean 50.0 ms`, `p95 50.1 ms` delta) while dropping `59` superseded frames cleanly and growing heap by only `+0.04 MB`.
- **Failure & Exit Strategy:** If `rVFC` is absent on legacy webviews, fall back cleanly to `rAF` timestamped delta sampling; if `OffscreenCanvas` is absent inside worker, encode on hidden `<canvas>` / `createImageBitmap` on main thread.
- **Decision:** **`rVFC` primary + `rAF` fallback + `maxQueue=1` latest-frame-wins scheduler** (Confidence: **High**).

### 2.2 Inference Placement & Model Runtimes (4.3 & 4.8)
- **Problem:** Execute real Task Packs (`OpenCV`, `Particle Watershed`, `Compact ONNX`, `U-Net Segmentation`) continuously on a `16 GB` M5 without duplicating preprocessing or failing on Safari.
- **Candidates Evaluated:**
  1. **Option A — Browser-only ONNX Runtime Web (WebGPU / WASM SIMD):** Requires compiling/porting OpenCV morphological/watershed C++ pipelines to WASM (`opencv.js` adds several MB + single-threaded fragility), ORT-Web WebGPU is **officially unsupported on macOS Safari and iOS Safari** ([ORT Web Compatibility](https://onnxruntime.ai/docs/execution-providers/WebGPU-ExecutionProvider.html), accessed `2026-12-15`), and multi-threaded WASM requires strict `COOP`/`COEP` headers (`crossOriginIsolated: false` verified in `POC-03`).
  2. **Option B — Workstation-only Server Stream:** Forces desktop cameras with light browser quality checks to round-trip even trivial UI blur checks before gating frames.
  3. **Option C — Pragmatic Hybrid (Selected):** Browser runs native preview, scheduler, lightweight pixel quality metrics (`0.90 ms` mean for `640x480` in `POC-03` Worker!), and canvas overlays; **local persistent Python Vision Worker stream** runs OpenCV & ONNX Runtime (`CPUExecutionProvider` + parity-tested `CoreMLExecutionProvider`), sharing the exact `preprocessing.py` and `pipeline.py` code as batch jobs.
- **5-Scenario Strategy Matrix:** See [`LIVE_INFERENCE_PLACEMENT_COMPARISON.md`](./LIVE_INFERENCE_PLACEMENT_COMPARISON.md).
- **Exit Strategy:** Keeping a clean `LiveInferenceAdapter` interface allows adding optional ORT-Web WASM inference later for pure neural ONNX models if needed for offline disconnected mobile mode, without rewriting scheduling or UI.

### 2.3 Video Encoding / Decoding & Long-Running Reliability (4.9 & 4.10)
- **4.9 Encode/Decode:**
  - **Live Media Transport:** Encode sampled frames at `640x480` or `960x540` as `image/jpeg` (`quality 0.75–0.80`) via `OffscreenCanvas.convertToBlob` (or `canvas.toBlob`). Why? Individual JPEG keyframes require zero inter-frame GOP state, tolerate single-frame drops cleanly (essential for latest-frame-wins!), decode on Python `cv2.imdecode` in **`~1.24 ms`** (`POC-04` `D1`/`D2`), and consume `46–100 KB/frame` (`~5.6–12.1 Mbps` at `15 FPS`, well within `100+ Mbps` 5 GHz Wi-Fi). Inter-frame WebCodecs H.264/VP9 encoding adds GOP keyframe corruption risk whenever frames are skipped by backpressure.
  - **Explicit Clip Recording:** Retain existing `MediaRecorder` (`VP9 -> VP8 -> WebM -> MP4`) + server `ffmpeg`/`ffprobe` quarantine verification (`P15`).
- **4.10 Long-Running Stability Constraints:**
  - Every `ImageBitmap` / `VideoFrame` MUST call `.close()` immediately after draw/transfer (proven in `POC-02` with `<= +0.07 MB` heap drift).
  - Reuse Python `ModelCache(max_models=1)` for ONNX in persistent memory instead of spawning per-frame subprocesses (`_analyze_single_image` & cached session stayed `<= 153.52 MB` RSS across all `POC-04` scenarios).
  - Browser backgrounding (`document.visibilityState === 'hidden'`) stalls `rAF`/`rVFC`; UI must transition active session to `Paused` or disclose background capture reduction cleanly and enforce explicit max session duration / thermal guard rails in Phase 16 (`POC-08` 5/15/30 min tests).
