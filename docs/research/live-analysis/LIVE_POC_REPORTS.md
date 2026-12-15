# Live Analysis Proof-of-Concept Reports (`POC-01` through `POC-05`)

**Execution Date:** 2026-12-15  
**Host Environment:** `darwin arm64 (Apple M5)`, `16.0 GiB` unified memory, Node `v26.7.0`, Python `3.12.14` (`.venv`, OpenCV `5.1.0`, ONNX Runtime `1.32.0`), Google Chrome `158.0.8127.108` (`HeadlessChrome/159.0.0.0`).  
**Honesty Rule (Part 6.2 & AGENTS.md):** Automated workstation harnesses use synthetic fake cameras / generated JPEG scenes and simulated network RTT where physical devices are unavailable. Every synthetic constraint and external physical-device blocker is stated explicitly.

---

## `POC-01` — Browser Live Camera Frame Acquisition

- **Objective:** Verify `getUserMedia()`, `enumerateDevices()`, `requestVideoFrameCallback()` cadence, camera switching/restart, and guaranteed `MediaStreamTrack` cleanup in Chromium on Apple M5.
- **Source Code:** [poc01_poc02_harness.html](../../../scripts/poc/live-analysis/poc01_poc02_harness.html), [run_poc01_poc02_poc03.mjs](../../../scripts/poc/live-analysis/run_poc01_poc02_poc03.mjs)
- **Command:** `node scripts/poc/live-analysis/run_poc01_poc02_poc03.mjs`
- **Test Input:** Headless Chrome `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`, `1280x720` @ `30 FPS` ideal -> switch to `640x480`.
- **Expected Behaviour:** `rVFC` fires continuously without blocking; switch cleanly ends first track (`readyState === 'ended'`) before opening second stream; final stop releases all tracks.
- **Actual Observations & Raw Measurements:**
  - `getUserMediaStartupMs`: **`435 ms`**
  - `videoInputCount`: `1`
  - APIs exposed: `requestVideoFrameCallback: true`, `MediaStreamTrackProcessor: true`, `VideoFrame: true`, `OffscreenCanvas: true`, `capabilitiesExposed: true`
  - Initial track settings: `1280 x 720 @ 20 FPS` -> switched settings: `640 x 480 @ 20 FPS`
  - Frames in 2s window: `34` (`measuredPreviewFps = 17.0 FPS`; `rvfcInterFrameDeltaMs`: `mean 56.07 ms`, `p50 50.02 ms`, `p95 50.8 ms`, `max 249.99 ms` including startup frame)
  - Camera stop + restart switch duration: **`56.1 ms`**
  - `cleanTeardownVerified`: **`true`**
- **Failure Conditions & Risks:** Fake camera outputs synthetic 20 FPS stream without OS hardware UVC contention or mobile iOS Safari WebKit constraints; physical webcam & Safari checks deferred to Phase 7/16.
- **Status / Decision:** **`PASS`** (Chrome fake-stream verification); `requestVideoFrameCallback()` + `rAF` fallback selected.

---

## `POC-02` — Bounded Frame Scheduling & Backpressure

- **Objective:** Prove bounded `latest-frame-wins` scheduling (`maxQueue = 1`, `maxInFlight = 1`) keeps camera preview smooth and JS heap flat when downstream inference lags (`150 ms` and `350 ms`).
- **Source Code:** [poc01_poc02_harness.html](../../../scripts/poc/live-analysis/poc01_poc02_harness.html), [run_poc01_poc02_poc03.mjs](../../../scripts/poc/live-analysis/run_poc01_poc02_poc03.mjs)
- **Command:** `node scripts/poc/live-analysis/run_poc01_poc02_poc03.mjs`
- **Test Input:** Live `640x480` fake stream (`3.5 s` per run) feeding inline Blob Web Worker with `ImageBitmap` ownership transfer (`bitmap.close()`).
- **Actual Observations & Raw Measurements:**

| Run | Duration | Preview FPS (`p50`/`p95` delta) | Frames Processed | Inference FPS | Dropped (Superseded) | Max Queue / In-Flight | E2E Age `p50 / p95` | Heap Delta |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`150 ms` lag** | `3.5 s` | **`20.29 FPS`** (`50.0 / 50.1 ms`) | `23` | **`6.57 FPS`** | `46` | **`1 / 1`** | `174.1 / 197.9 ms` | **`+0.07 MB`** (`0.86->0.93`) |
| **`350 ms` lag** | `3.5 s` | **`20.29 FPS`** (`50.0 / 50.1 ms`) | `10` | **`2.86 FPS`** | `59` | **`1 / 1`** | `372.8 / 390.7 ms` | **`+0.04 MB`** (`0.97->1.01`) |

- **Failure Conditions & Risks:** Missing `.close()` on `ImageBitmap` leaks GPU/browser backing textures rapidly; strict ownership handoff must be enforced in TypeScript runtime (`Phase 7`).
- **Status / Decision:** **`PASS`** — `latest-frame-wins` (`maxQueue=1`, `maxInFlight=1`) adopted.

---

## `POC-03` — Browser-Side Inference & Preprocess Capability Probe

- **Objective:** Inspect actual WebGPU, WASM SIMD128, `SharedArrayBuffer`, and `OffscreenCanvas` Web Worker preprocessing latency on Apple M5 Chrome, and reconcile against official ORT-Web Safari compatibility.
- **Source Code:** [poc01_poc02_harness.html](../../../scripts/poc/live-analysis/poc01_poc02_harness.html), [run_poc01_poc02_poc03.mjs](../../../scripts/poc/live-analysis/run_poc01_poc02_poc03.mjs)
- **Command:** `node scripts/poc/live-analysis/run_poc01_poc02_poc03.mjs`
- **Actual Observations & Raw Measurements:**
  - `hardwareConcurrency`: `10`
  - `webGpuApiPresent`: `true`; `webGpuAdapter`: `{ available: true, isFallbackAdapter: false, featuresCount: 25 }`
  - `wasmSupported`: `true`; `wasmSimdSupported`: **`true`**
  - `crossOriginIsolated`: **`false`**; `sharedArrayBufferAvailable`: **`false`** (confirms multi-threaded ORT-Web WASM requires COOP/COEP headers)
  - `workerOffscreenCanvasSupported`: **`true`**
  - `640x480` Web Worker RGBA -> Luminance + strided Laplacian sharpness (`30` frames): **`mean 0.90 ms`, `p50 0.70 ms`, `p95 1.80 ms`, `max 2.80 ms`**
- **Official Browser Compatibility Reconciliation (Accessed `2026-12-15`):** ONNX Runtime Web `WebGPU` EP is **officially unsupported on macOS Safari & iOS Safari**; `opencv.js` cannot cleanly share our existing Python `particle_inspection.py`/`preprocessing.py` logic.
- **Status / Decision:** **`PASS`** — **Option C (Hybrid)** selected: use browser Worker `< 1 ms` `OffscreenCanvas` for live quality/preview telemetry, and keep **persistent Python Worker stream** as primary inference backend so all 4 browsers (including Safari/iOS) stay parity-identical with batch Task Packs.

---

## `POC-04` — Local Python Worker Streaming Inference & Backpressure

- **Objective:** Measure end-to-end streaming latency, JPEG decode cost, Task Pack inference FPS, ONNX CPU vs CoreML latency, worker RSS, and 30 FPS overload backpressure inside the real Python vision environment (`services/vision_worker/`).
- **Source Code:** [poc04_worker_stream_server.py](../../../scripts/poc/live-analysis/poc04_worker_stream_server.py), [run_poc04_benchmark.mjs](../../../scripts/poc/live-analysis/run_poc04_benchmark.mjs)
- **Command:** `node scripts/poc/live-analysis/run_poc04_benchmark.mjs`
- **Test Input:** Synthetic granular-tray JPEG frames (`640x480` Q80 = `18,332 B`, `1280x720` Q80 = `28,902 B`) over loopback TCP binary framing; ONNX providers `['CoreMLExecutionProvider', 'CPUExecutionProvider']`; start RSS **`94.80 MB`**.
- **Actual Observations & Raw Measurements:**

| Scenario | Frames | Achieved FPS | Decode `p50` | Infer `mean / p50` | E2E `p50 / p95 / p99` | Peak RSS |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`A: 640x480` `opencv_baseline`** | `60` | **`792.26 FPS`** | `—` (in-fn) | `1.161 / 1.127 ms` | **`1.216 / 1.364 / 2.922 ms`** | `106.05 MB` |
| **`B: 1280x720` `opencv_baseline`** | `60` | **`322.52 FPS`** | `—` (in-fn) | `2.993 / 2.887 ms` | **`2.989 / 3.347 / 5.008 ms`** | `130.31 MB` |
| **`C: 640x480` `opencv_particle_watershed`** | `40` | **`21.68 FPS`** | `—` (in-fn) | `45.866 / 45.418 ms` | **`45.676 / 46.164 / 62.344 ms`** | `144.34 MB` |
| **`D1: 640x480` `onnx_cpu` (`64x64` net)** | `60` | **`721.17 FPS`** | `1.236 ms` | `0.030 / 0.025 ms` | **`1.361 / 1.488 / 1.705 ms`** | `144.34 MB` |
| **`D2: 640x480` `onnx_coreml` (`64x64` net)** | `60` | **`730.74 FPS`** | `1.230 ms` | `0.035 / 0.028 ms` | **`1.352 / 1.460 / 1.688 ms`** | `144.34 MB` |
| **`E: 30 FPS burst` -> `watershed` (`max_q=1`)** | `60` pushed | **`45` processed (`61.99 ms` p50)** | `—` | `—` | **`15` dropped superseded (`0` lost)** | **`153.52 MB`** |

- **Status / Decision:** **`PASS`** — Persistent Python streaming eliminates the `1.0 s` batch poll + HTTP asset download + temp-dir reload overhead (`1–46 ms` live inference at `153.5 MB` peak RSS, `0.9%` of 16 GB RAM). Note: heavy U-Net segmentation models (`~100–200 ms`) must still be benchmarked individually under `5–10 FPS` capped cadence in Phase 8.

---

## `POC-05` — Mobile-to-Workstation Live Transport

- **Objective:** Benchmark ACK-paced binary WebSocket (`Fastify 5.3.2` + `@fastify/websocket 11.3.8`) frame delivery, simulated LAN Wi-Fi latency, congestion backpressure, and disconnect reconnect time.
- **Source Code:** [run_poc05_transport_benchmark.mjs](../../../scripts/poc/live-analysis/run_poc05_transport_benchmark.mjs)
- **Command:** `node scripts/poc/live-analysis/run_poc05_transport_benchmark.mjs`
- **Actual Observations & Raw Measurements:**

| Scenario | Payload | Target FPS | Sim RTT ± Jitter | Achieved FPS | Est. Mbps | ACK RTT `p50 / p95` | Dropped (Latest-Wins) | Reconnect |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`loopback_480p_15fps`** | `46 KB` | `15 FPS` | `0 ms` | `14.80 FPS` (`37/37`) | `5.58 Mbps` | `2.40 / 2.94 ms` | `0` | — |
| **`simulated_wifi_lan_480p_15fps`** | `46 KB` | `15 FPS` | `12 ± 4 ms` | `14.80 FPS` (`37/37`) | `5.58 Mbps` | `14.16 / 17.27 ms` | `0` | — |
| **`simulated_degraded_wifi_540p_reconnect`** | `100 KB` | `15 FPS` | `55 ± 15 ms` + hard drop | `14.80 FPS` (`37/37`) | `12.12 Mbps` | `62.24 / 69.90 ms` | `0` | **`4.07 ms`** |
| **`simulated_congested_wifi_540p_30fps`** | `100 KB` | `30 FPS` | `75 ± 15 ms` | **`14.40 FPS`** (`36/75`) | `11.80 Mbps` | `86.95 / 125.28 ms` | **`39` dropped cleanly** | — |

- **Honest External Blocker:** Workstation loopback/simulated tests **`PASS (simulation)`**, whereas **physical iPhone Safari & Android Chrome over real Wi-Fi LAN (`mkcert` TLS + cellular/Wi-Fi handoff)** remain **`BLOCKED_BY_EXTERNAL_INPUT`** until owner mobile hardware is tested in Phase 11 (`P52`).
- **Decision:** Binary WebSocket (Media Plane) + JSON Control/Event WebSocket selected over WebRTC (`$0` no-TURN simplicity & exact single-frame keyframe backpressure compatibility).
