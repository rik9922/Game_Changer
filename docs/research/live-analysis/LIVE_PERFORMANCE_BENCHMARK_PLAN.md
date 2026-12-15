# Live Analysis Performance Benchmark Plan (Part 17)

**Research Date:** 2026-12-15  
**Target Baseline Machine:** Apple Silicon `Apple M5` (`arm64`, 10 cores, `16 GiB` unified memory, `512 GB` SSD).  
**Calibration Rule (Master Directive §17.1):** Targets are derived directly from measured `POC-01`–`POC-05` baselines—never invented upfront as universal claims across arbitrary hardware or Task Packs.

---

## 1. Mandatory Live Telemetry Metrics (All 13 Required Signals)

| # | Metric | Unit | Where Measured | Initial Measured Reference (`POC-01`–`POC-05` on M5) | Phase 16 Acceptance Method |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `camera_preview_fps` | FPS | Browser `<video>` (`rVFC` callback delta) | `17.0–20.29 FPS` (Chrome fake stream) | Synthetic fake-cam + physical Mac webcam |
| 2 | `inference_fps` | FPS | Completed results / elapsed active sec | `2.86–6.57 FPS` (`150–350 ms` sim); `21.68 FPS` Watershed; `721–792 FPS` baseline/tiny ONNX | Per-Task-Pack benchmark suite |
| 3 | `e2e_latency_ms` (`p50`/`p95`/`p99`) | ms | `frame_captured_ts` -> `overlay_rendered_ts` | `1.36 / 1.49 ms` tiny ONNX TCP; `45.68 / 46.16 ms` Watershed TCP; `14.16 / 17.27 ms` Wi-Fi sim RTT | Measured across live E2E pipeline |
| 4 | `frame_queue_depth` | count | Browser `waitingSlot` + worker `LatestFrameBuffer` | `0..1` strictly bounded (`POC-02`) | Verified `<= 1` under 30 FPS flood |
| 5 | `frame_drop_ratio` & counts | ratio / int | `dropped_superseded`, `dropped_quality`, `dropped_throttled`, `dropped_transport` | `POC-02` `59` dropped (`350 ms` lag); `POC-04` `15` dropped; `POC-05` `39` dropped | Verified zero silent drops (`sum accounted == 100%`) |
| 6 | `decode_ms` | ms | Worker `cv2.imdecode` duration | `1.24–1.26 ms` (`640x480` JPEG) | Per-resolution telemetry |
| 7 | `preprocess_ms` | ms | Browser quality / resize + worker tensor prep | `0.70 ms` p50 browser `640x480` quality/laplacian (`POC-03`) | Per-worker pipeline instrumentation |
| 8 | `inference_ms` | ms | Worker adapter / ORT `sess.run` | `0.025 ms` tiny ONNX; `1.13 ms` OpenCV baseline; `45.4 ms` Watershed (`640x480`) | Benchmark per Task Pack |
| 9 | `postprocess_ms` | ms | NMS / mask / tracker / event diff | Target `< 5 ms` (`POC-07` Phase 9) | Benchmark with 50+ tracked objects |
| 10 | `memory_usage_mb` | MiB | Browser JS Heap (`performance.memory` where supported) + Worker `ru_maxrss` + API RSS | Browser delta `<= +0.07 MB` (`POC-02`); Worker `94.8 -> 153.52 MB` (`POC-04`); P40 API `186 MB` | Worker must stay `<= 2048 MB` (aggregate Node + DB + Py well within 16 GB) |
| 11 | `cpu_usage_pct` | % | Worker/Browser process sampling | Tracked in Phase 8/16 | Keep total sustained CPU bounded without thermal stall |
| 12 | `thermal_state` | drift ratio | `p95_latency(t=30m) / p95_latency(t=1m)` | `NOT TESTED` (scheduled Phase 16) | `POC-08` 5 / 15 / 30 min soak |
| 13 | `reconnect_recovery_ms` | ms | Transport disconnect -> active stream resume | `4.07 ms` WS simulated reconnect (`POC-05`) | Tested under API/worker/WS faults |

---

## 2. Responsive Viewport & Browser/Device Validation Matrices

### Viewport Matrix (Zero Horizontal Overflow — Phase 4/6/15/16)
- Desktop: `1440 x 1000`, `1280 x 800`
- Tablet: `1024 x 768` (landscape), `768 x 1024` (portrait)
- Mobile: `390 x 844`, `360 x 800`

### Browser & Hardware Matrix
| Target | Verification Method | Current Status (`2026-12-15`) |
| :--- | :--- | :--- |
| **Chrome macOS (`158+`)** | Automated CDP/Playwright fake-cam (`POC-01`..`03` **Verified**) + manual physical webcam | Fake-cam `PASS`; Physical webcam `Pending Phase 7/16` |
| **Safari macOS (`27.2`)** | Manual Apple M5 FaceTime camera live session | `Pending Phase 7/16` |
| **Android Chrome (LAN HTTPS)** | Physical phone paired via `/pair` | `BLOCKED_BY_EXTERNAL_INPUT` |
| **iOS Safari (LAN HTTPS + `playsinline`)** | Physical iPhone paired via `/pair` | `BLOCKED_BY_EXTERNAL_INPUT` |

---

## 3. Long-Running Soak Protocol (`POC-08` — Phase 16)

1. Execute continuous live sessions of **`5 min`**, **`15 min`**, and **`30 min`** on Apple M5 running `baseline-inspection` and `particle-inspection` at `640x480` (`5–15 FPS`).
2. Record at 60-second buckets: worker RSS slope (flag if monotonic leak > `+5 MB/min` after warm-up), browser JS heap, `p50`/`p95` latency drift, cumulative dropped frames, `thermal` slowdown, WS heartbeat stability, and clean teardown.
