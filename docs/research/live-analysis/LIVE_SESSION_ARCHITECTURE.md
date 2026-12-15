# Live Session Runtime Architecture (Part 5.1, 5.2 & 5.8)

**Phase:** `P43` (`Phase 2`)  
**Anchored ADRs:** `ADR-011` through `ADR-019` (`LIVE_ARCHITECTURE_DECISION_RECORDS.md`)

---

## 1. Logical Live Pipeline (`Part 5.1`)

```mermaid
flowchart TB
  CAM[Camera Source: Workstation UVC / Webcam / Mobile Rear] --> CM[Browser Camera Session Manager]
  CM -->|Native VideoTrack| PRE[Browser Preview Element playsinline]
  CM -->|rVFC / rAF fallback| SCH[Frame Scheduler + Min-Interval Gate]
  SCH -->|createImageBitmap + transfer| BUF[Bounded Latest-Frame Buffer maxQueue=1 maxInFlight=1]
  BUF --> QG_B[Browser Worker Quality Hint / Resize OffscreenCanvas]
  QG_B -->|Desktop Loopback or Mobile LAN TLS Binary WS| MEDIA_WS[Fastify Media Plane WS]
  MEDIA_WS --> PY_IPC[Persistent Python Live Worker IPC / LatestFrameBuffer]
  PY_IPC --> PP[Shared preprocessing.py & Quality Gate]
  PP --> INF[Runtime Adapter: OpenCV / ORT CPU or Parity CoreML]
  INF --> TP[Task Pack Domain Execution & Calibration Guard]
  TP --> TRK[Stateful Object Tracker & Temporal Aggregator]
  TRK --> AGG[Metric Window & Event Coalescer]
  AGG -->|Sequenced Events JSON WS| EV_WS[Fastify Event Plane WS]
  AGG -->|Structured Events & Summary| PG[(PostgreSQL live_sessions / events)]
  EV_WS --> UI[Live Studio Overlays + Stats + Timeline]
  UI -->|Explicit Snapshot Action| P15[P15 Upload -> Quarantine -> media_assets]
```

---

## 2. Deployment Boundaries & Transport Isolation

| Topology | Client Responsibility | Network Transport | Node / Worker Responsibility | Persistence Boundary |
| :--- | :--- | :--- | :--- | :--- |
| **A. Workstation Camera (`localhost`)** | `getUserMedia()`, `rVFC` sampler, `<= 1280x720` JPEG/WebP encode, `<canvas>` overlay & stats throttling (`2–4 Hz`), explicit Pause/Stop | Localhost HTTP Control + Loopback Binary WS (Media) + JSON WS (Events) | Fastify authenticates workspace/session & forwards latest binary frame into persistent Python Live Worker loop (`ModelCache` warm) | `live_sessions` + coalesced `live_session_events` in PG; raw frames discarded immediately |
| **B. Paired Mobile Companion -> Desktop Studio (`LAN TLS`)** | `/pair` mobile browser acquires rear camera, displays compact controls/stats, ACK-paced Binary WS upload | `mkcert` LAN HTTPS (`https://<mac-lan-ip>`) WSS Media Plane (`devtok_` Bearer auth) + Operator Studio subscribed to Event WS (`session cookie`) | Server enforces device session validity, payload bounds, and immediately tears down socket if `DELETE /devices/:id` fires | Mobile preview stays local; frames processed on M5 Python worker; device ID recorded in session provenance |
| **C. Future Opt-In Browser Edge WASM (Deferred Post-V1 Vertical Slice)** | Dedicated Web Worker running ORT-Web WASM SIMD for sub-10 MB pure-ONNX packs when workstation offline | None during active stream (local Worker IPC only) | Syncs `live_sessions` summary via IndexedDB outbox on reconnect (`Phase 10` / `P51`) | Requires explicit offline capability & Task Pack compatibility flag (`browser_wasm`) |

---

## 3. Separation of Live Execution from Durable Batch Jobs (`Part 5.2`) & M5 Resource Arbitration

| Concern | Durable Batch (`analysis_jobs` P07) | Continuous Live (`live_sessions` P43+) |
| :--- | :--- | :--- |
| **Granularity** | Discrete uploaded image(s) or clip (`1` job row = `1` execution) | Stateful time-bounded camera session (`1` session = many sampled frames) |
| **Storage** | Requires P15 `quarantined -> ready` `media_assets` on disk first | Ephemeral memory buffers only; zero per-frame disk/PG rows |
| **Queueing** | PostgreSQL `FOR UPDATE SKIP LOCKED` FIFO retry/backoff | **In-memory `latest-frame-wins` (`maxQueue=1`, `maxInFlight=1`)**; no stale frame retries |
| **16 GB M5 Slot Arbitration (`runtime_resource_slots`)** | Acquires `heavy_compute_slot_0` lease for duration of batch/training job | **Arbitration Policy (`ADR-018`):** Live session acquires **`live_stream_slot_0`** (or leases mutual-exclusion token when worker active). Starting a **Training Job (`P18`)** while a Live Session is `running` is blocked (`409 HEAVY_COMPUTE_BUSY`) unless operator explicitly stops/pauses the Live Session; conversely, starting a Live Session while `heavy_compute_slot_0` holds an active batch/training job discloses `409 WORKER_BUSY_WITH_BATCH_OR_TRAINING` transparently instead of silently CPU-thrashing 16 GB RAM. |

---

## 4. Resource Budgets (Apple M5 `16 GiB` Ceiling)

- **Browser:** `waitingSlot <= 1`, `inFlight <= 1`, explicit `bitmap.close()` / object-URL revocation on every cycle (`<= +2 MB` heap drift target over 30 min).
- **Media Plane Frame Limits:** max input dimension `1280x720` (`default 640x480`), max binary packet `2 MiB`, hard server disconnect on sustained decode failure burst.
- **Python Live Worker Process:** hard `max_memory_mb = 2048 MiB`, `ModelCache(max_models=1)` for active ONNX/OpenCV pipeline (`~150–600 MiB` observed baseline), `asyncio`/thread latest-frame overwrite on arrival.
- **Session Limits:** idle heartbeat expiry `30 s` without client/device ping (auto-transitions `running -> reconnecting -> stopping -> expired`), configurable max continuous session duration (default `60 min`, warning 5 min before limit).

---

## 5. Failure & Recovery Matrix (`Part 5.8` — All 16 Required Modes)

| # | Failure Condition | Detected By | Immediate Transition / Behaviour | UI Disclosure | Recovery & Resource Cleanup |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | **Camera permission denied** | Browser `NotAllowedError` | Stay `camera_permission_required`; keep worker idle | Clear browser instruction + retry + fallback upload link | Zero orphaned tracks; explicit retry button |
| 2 | **Camera disconnected / unplugged** | `MediaStreamTrack.onended` | Stop scheduler; transition `running -> degraded` or `paused`; notify server | `"Camera disconnected"` + reconnect button | All remaining tracks `.stop()`, buffers cleared |
| 3 | **Unsupported resolution** | `OverconstrainedError` or capabilities check | Fallback step (`1280x720 -> 640x480 -> video: true`) once, else `failed` | Shows actual negotiated `W x H` vs requested | Never fakes requested resolution in metrics |
| 4 | **Unsupported frame format / corrupt packet** | Server header validation / worker `cv2.imdecode is None` | Increment `rejected_frames`; drop frame; fail if >10 consecutive bad packets | `"Frame decode error"` warning counter | Close malformed socket after repeated violation (`1008`) |
| 5 | **Inference worker unavailable** | API IPC disconnect / worker heartbeat stale `> 10 s` | Pause inference; keep browser preview alive; server marks `degraded` | `"Worker unavailable — inference paused"` | Auto-reconnect backoff; preview tracks preserved until user stops or cancels |
| 6 | **Model load failure / checksum mismatch** | Worker startup warm-up error | Transition `starting -> failed`; abort session start | Error code + `"Model unavailable"` badge | Zero half-loaded cache entries retained |
| 7 | **Runtime memory pressure** | Worker RSS `> 85%` of `2048 MB` | Trigger `ModelCache.clear()` / `gc.collect()`; if still above cap -> `stopping/failed` | `"Memory limit reached — session stopped safely"` | Preserves summary up to last valid result |
| 8 | **Frame queue overload** | `inFlight == 1` when new frame arrives | Overwrite `waitingSlot`, increment `dropped_superseded` (`POC-02`, `POC-04`) | Shows real `Inference FPS` vs `Preview FPS` + drop counter | Automatic; triggers `degraded` warning if `result_age > stale_after_ms` |
| 9 | **Stream transport interrupted** | WS `onclose` / ping timeout | Transition `running -> reconnecting`; stop pushing frames | `"Reconnecting..."` + **STALE** badge on last overlay | Exponential backoff reconnect + `?after_seq=` event catch-up; `stopping -> expired` after `30 s` grace |
| 10 | **Network changed (Wi-Fi / IP shift)** | Mobile companion WS drop / fetch timeout | Companion enters `reconnecting` with backoff | `"Network changed — reconnecting to local node"` | Preserves `sessionId`; falls back to retry CTA if host unreachable |
| 11 | **Local node offline** | API `/health/live` timeout | Client pauses transmission; queues offline session metadata closure in IndexedDB | `"Local node offline"` banner (`DEV`/`Offline`) | Resyncs summary when node returns; stops camera if user exits |
| 12 | **Browser tab backgrounded** | `document.visibilityState === 'hidden'` | Pause scheduler (or emit background warning); send `pause` control event | When visible again: shows `"Paused while tab hidden"` | Prevents hung partial captures & misleading zero-FPS drops |
| 13 | **Mobile device revoked (`DELETE /devices/:id`)** | Server revocation hook | Server closes mobile Media & Control WS immediately (`4003 DEVICE_REVOKED`) | Desktop sees `"Paired device revoked"`; phone clears token | Mobile camera tracks `.stop()`ed immediately; session transitions `paused/cancelled` |
| 14 | **Session lease expired** | Server 30s missing heartbeat / max lifetime | Server transitions `-> expired`, closes WS (`4008`), finalizes summary | `"Session lease expired"` + view summary link | Client releases camera tracks & buffers cleanly |
| 15 | **User closes page (`pagehide` / tab crash)** | `pagehide` fires `navigator.sendBeacon` stop + WS disconnect | Client stops tracks; if beacon missed, server heartbeat timeout (`30 s`) finalizes `expired` | Next visit shows recoverable completed/expired session summary | Zero leaked browser camera hardware locks or dangling worker streams |
| 16 | **Max session duration exceeded** | Server session timer (e.g., 60 min) | Warning at `T-5 min`; at `T=0` server initiates `stopping -> completed` | `"Maximum duration reached — summary saved"` | Full resource release + summary persisted |
