# Live Analysis Architecture Decision Records (`ADR-011`–`ADR-020`)

**Phase:** `P43` (`Phase 2`)  
**Numbering Continuity:** Continues sequentially from `ADR-001`–`ADR-010` in [ARCHITECTURE_DECISION_REGISTER.md](../../p20-audit-and-roadmap/ARCHITECTURE_DECISION_REGISTER.md).  
**Constraint Alignment:** `$0` mandatory budget, Apple Silicon M5 (`16 GiB`), offline/local-first, `ADR-005` permissive-licence rule, Expand -> Migrate -> Contract.

---

### `ADR-011`: Separate Live-Session Execution Runtime from Durable PostgreSQL Batch Job Queue (`Part 5.2`)
- **Context:** `analysis_jobs` uses PostgreSQL `FOR UPDATE SKIP LOCKED`, `1.0 s` HTTP worker polling, disk quarantine (`P15`), and per-job cleanup — suitable for discrete batch uploads, completely unsuitable for continuous `5–30 FPS` live video.
- **Decision:** Keep `analysis_jobs` untouched for uploaded/batch workflows (`P07`–`P40`) and introduce a dedicated stateful `live_sessions` runtime with in-memory bounded frame streaming and coarse-grained milestone/summary persistence.
- **Consequences:** Zero regression on batch job guarantees; live sessions achieve `< 50 ms` worker turnaround without bloating PostgreSQL WAL or SSD writes.

### `ADR-012`: Browser Camera Acquisition via `requestVideoFrameCallback()` + `requestAnimationFrame()` Fallback (`Part 4.1`)
- **Context:** `POC-01` verified `rVFC` on macOS Chrome (`50.02 ms` p50 frame delta), and MDN confirms Safari iOS `15.4+` / macOS / Firefox support, whereas `MediaStreamTrackProcessor` still lacks cross-browser universality in Firefox.
- **Decision:** Standardize browser camera frame acquisition on `HTMLVideoElement.requestVideoFrameCallback()` with an automatic timestamp-guarded `requestAnimationFrame()` fallback, triggered strictly after explicit user click.

### `ADR-013`: Bounded `Latest-Frame-Wins` Backpressure Queue (`maxQueue=1`, `maxInFlight=1`) (`Part 4.2`)
- **Context:** `POC-02` (`150 ms`/`350 ms` lag) and `POC-04` Scenario E (`30 FPS` flood) proved that FIFO queues leak memory and serve seconds-old detections, whereas a 1-slot `latest-frame-wins` queue maintains `20.29 FPS` smooth preview, `<= +0.07 MB` heap delta, and explicit drop accounting (`59` and `15` clean drops).
- **Decision:** Enforce `maxQueue = 1` + `maxInFlight = 1` across both browser frame scheduler and Python streaming worker, explicitly closing `ImageBitmap` objects after draw/transfer and reporting `dropped_superseded`.

### `ADR-014`: Pragmatic Hybrid Inference Placement (Browser Preview/Quality + Persistent Python Worker Stream) (`Part 4.3` & `4.8`)
- **Context:** Pure browser inference (`ORT-Web`) lacks Safari/iOS WebGPU support (`WebGPU-ExecutionProvider`), needs `COOP`/`COEP` for multi-threaded WASM (`POC-03`), and forces porting Python OpenCV/watershed pipelines to JS. `POC-04` proved persistent local Python worker streaming executes `640x480` OpenCV baseline at `1.22 ms` p50 (`792 FPS`), `particle-inspection` at `45.68 ms` p50 (`21.68 FPS`), and warm ONNX CPU/CoreML at `1.36 ms` E2E (`153.5 MB` peak RSS).
- **Decision:** Execute live preview, scheduling, `< 1 ms` `OffscreenCanvas` quality metrics, and canvas overlays in the browser; run Task Pack computer vision & ONNX inference inside a persistent local Python worker stream sharing `preprocessing.py` and `pipeline.py`. Keep a clean `LiveInferenceAdapter` boundary so optional WASM browser execution can be added later without UI/scheduler churn.

### `ADR-015`: Three-Plane Protocol Using ACK-Paced Binary WebSocket Over WebRTC/WebTransport (`Part 4.4`)
- **Context:** WebRTC adds NAT/TURN `$0` constraints on restricted Wi-Fi, H.264/VP9 inter-frame dependencies incompatible with per-frame `latest-frame-wins` dropping, and heavy `aiortc` worker complexity; WebTransport lacks native Fastify 5 HTTP/3 support. `POC-05` proved existing `@fastify/websocket` (`11.3.8`) delivers `46 KB` `480p` frames at `14.8 FPS` (`14.16 ms` Wi-Fi sim p50, `4.07 ms` reconnect, `39` clean backpressure drops under congestion).
- **Decision:** Separate **Control Plane** (`/api/v1/live-sessions/*` REST), **Media Plane** (`/media/ws` ACK-paced binary JPEG/WebP frames), and **Event Plane** (`/events/ws?after_seq=` JSON events). Defer WebRTC unless real-world multi-client 30+ FPS continuous remote video viewing becomes justified.

### `ADR-016`: Additive Optional `TaskPackManifestSchema.live` Contract & Zero Pipeline Duplication (`Part 4.5`)
- **Context:** `TaskPackManifestSchema` currently enforces `additionalProperties: false` with still-image MIME types (`0` live fields), breaking naive additions (`REG-02`).
- **Decision:** Add an optional `live` schema block (defaulting existing packs to `supports_live_input: false`), enable `baseline-inspection`, `particle-inspection`, and `sample-color-stats` cleanly after Phase 8/9 validation, keep `calibration-check` batch/guided-only, and enforce single-source-of-truth execution through shared `pipeline.py` / `preprocessing.py`.

### `ADR-017`: Pure NumPy/SciPy MIT ByteTrack-Style Tracker & Explicit Counting Semantics (`Part 4.6`)
- **Context:** `services/vision_worker/` has `0` object trackers; naive frame counting multiplies stationary objects endlessly. `ADR-005` prohibits GPL/AGPL trackers (`ultralytics`), while `numpy` and `scipy.optimize.linear_sum_assignment` are already in `.venv`.
- **Decision:** Implement an in-repo MIT-clean Kalman + two-stage IoU/Hungarian (ByteTrack-style) tracker with wall-clock track expiry (`max_lost_ms`), plus configurable `stationary_bench` vs `pass_counting` Task Pack aggregation rules distinguishing `current_frame_detections`, `active_tracks`, and `unique_session_count`.

### `ADR-018`: Mutual Coordination Between Live Streaming and `heavy_compute_slot_0` on 16 GB M5 (`Part 5.2` & `14`)
- **Context:** `ResourceSlotsService` enforces `1` heavy compute slot (`heavy_compute_slot_0`) for batch analysis and training. Uncoordinated live ONNX/watershed streaming + PyTorch/ONNX training risks >16 GB unified-memory swap thrashing (`REG-01`).
- **Decision:** Add explicit coordination via `runtime_resource_slots` (`live_stream_slot_0` vs `heavy_compute_slot_0` conflict check): starting heavy batch/training prompts or blocks with `409 WORKER_BUSY_WITH_LIVE_SESSION` (or offers pause), and starting live while training/heavy batch runs returns `409 WORKER_BUSY_WITH_BATCH_OR_TRAINING` transparently.

### `ADR-019`: Ephemeral-By-Default Live Frames With Explicit `P15` Snapshot/Clip Promotion (`Part 5.7`)
- **Context:** Sending every live frame through P15 disk quarantine would saturate I/O; bypassing P15 when saving stills would weaken SHA-256 structural verification (`REG-03`).
- **Decision:** Live frames live solely in bounded memory (`maxQueue=1`) and are discarded automatically unless the operator explicitly selects `Save Snapshot` or toggles `Record Clip`, which routes saved media through the full P15 quarantine (`quarantined -> verified -> ready`) and P17 opt-in authorization model.

### `ADR-020`: Dual-Theme Visual Cutover (`Light` + `Dark`) & RBAC-Scoped Admin Console (`Part 7–11`)
- **Context:** Shipped UI (`apps/web/`) uses Forest/Sage (`#21483C`) light-only tokens and aliases `/admin` to `LocalNodeOpsPage`, while the approved concept board defines an icy-blue/emerald light + dark system prioritizing **Live Analysis** and a governed multi-section Admin Console.
- **Decision:** Define complete semantic CSS variables supporting both Light and Dark themes in Phase 3 (`P44`) + Phase 4 (`P45`), preserve all 33 existing route URLs while elevating `/live` to Primary nav, and build the dedicated `/admin/*` console strictly on verified RBAC (`owner`/`admin`) and real backend APIs (marking unbuilt multi-tenant features clearly `Proposed` until implemented).
