# Frame Scheduling & Backpressure Research (Part 4.2)

**Research Date:** 2026-12-15  
**Primary Sources:**
- MDN `HTMLVideoElement.requestVideoFrameCallback()`: https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback
- Android CameraX Backpressure / `STRATEGY_KEEP_ONLY_LATEST`: https://developer.android.com/media/camera/camerax/analyze
- Local Evidence: `POC-02` (`scripts/poc/live-analysis/run_poc01_poc02_poc03.mjs`, `Chrome 158/159` on Apple M5) & `POC-04` Scenario E (`poc04_worker_stream_server.py`).

---

## 1. Scheduling & Queue Policy Comparison

| Strategy | Behaviour Under Slow Inference (`350 ms` per frame) | Memory Behaviour | Result Freshness | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **FIFO Unbounded Queue** | Accumulates `20 FPS - 2.8 FPS = 17+` frames/sec indefinitely | **OOM / Heap leak** | Severe stale backlog (seconds/minutes old) | **REJECTED** |
| **Fixed `setInterval` Polling** | Fires misaligned with video frame presentation (`mediaTime` drift, duplicate copies of identical decoded frame) | Bounded if gated | Suboptimal phase alignment | Replaced by `rVFC` + minimum interval gate |
| **`requestAnimationFrame()` Only** | Fires at `60–120 Hz` display refresh even when camera delivers `20–30 FPS` | Wasted frame reads without `video.currentTime` guard | Duplicated frames | **Fallback only** (when `rVFC` missing) |
| **Bounded `Latest-Frame-Wins` (`maxQueue=1`, `maxInFlight=1`) driven by `rVFC`** | Always runs inference on the newest presented camera frame; supersedes unstarted slot | **Constant `O(1)` memory** (`1` active + `<= 1` waiting `ImageBitmap`) | **Minimal possible result age** (`~infer_ms + transfer_ms`) | **SELECTED** |

---

## 2. Measured Proof (`POC-02` & `POC-04` Scenario E)

### Browser Scheduler Under Simulated Slow Worker (`POC-02`, Apple M5 Chrome)
| Scenario | Duration | Preview FPS | Preview Frame Delta `p50 / p95` | Scheduled & Processed | Inference FPS | Dropped (Superseded) | Max Queue / In-Flight | End-to-End Result Age `p50 / p95` | JS Heap Delta |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`150 ms` Worker Delay** | `3.5 s` | **`20.29 FPS`** (`71` frames) | `50.0 ms / 50.1 ms` | `23` | **`6.57 FPS`** | `46` | **`1 / 1`** | `174.1 ms / 197.9 ms` | **`+0.07 MB`** |
| **`350 ms` Worker Delay** | `3.5 s` | **`20.29 FPS`** (`71` frames) | `50.0 ms / 50.1 ms` | `10` | **`2.86 FPS`** | `59` | **`1 / 1`** | `372.8 ms / 390.7 ms` | **`+0.04 MB`** |

### Python Streaming Worker Burst Under 30 FPS Load (`POC-04` Scenario E)
- Pushed **`60` `640x480` frames at `30 FPS`** into slower `opencv_particle_watershed` (`mean 62.09 ms`, `p95 76.67 ms`):
  - **Processed:** `45` frames
  - **Dropped (Superseded in 1-slot buffer):** `15` frames (`45 + 15 = 60`, **`0` unaccounted frames**)
  - **Worker Peak RSS:** `153.52 MB` (`~0.9%` of 16 GB RAM).

---

## 3. Formal Backpressure Algorithm & Observability Counters

1. **`rVFC` Callback Arrival:** Increments `captureFrames` / `previewFps`, optionally checks minimum target interval (`1000 / taskPack.live.max_fps`), runs fast non-blocking capture check, creates resized `ImageBitmap` / `Blob`.
2. **Latest-Slot Enqueue:**
   - If `inFlight < maxInFlight` (`1`): dispatch immediately.
   - Else if `waitingSlot !== null`: close/free old `waitingSlot` resource, increment **`droppedSuperseded`**, store newer frame in `waitingSlot`.
   - Else: store frame in `waitingSlot`.
3. **Every Dropped Frame Must Have an Explicit Reason:** Track separate counters for `dropped_superseded` (backpressure), `dropped_quality_rejected` (extreme blur/darkness if gating active), `dropped_interval_throttled` (Task Pack cadence cap), and `dropped_transport_busy` (WS ACK pending).
