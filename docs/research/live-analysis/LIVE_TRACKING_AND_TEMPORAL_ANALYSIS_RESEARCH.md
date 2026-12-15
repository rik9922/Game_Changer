# Object Tracking, Temporal Aggregation & Live Metrics Research (Part 4.6 & 4.7)

**Research Date:** 2026-12-15  
**Repo Context Verified:** `services/vision_worker/` (`27` Python modules) currently has **`0` object trackers** (`scipy>=1.14` and `numpy>=2.0` are already present in `.venv`).

---

## 1. Multi-Object Tracker Comparison & Licence Screening (`ADR-005`)

| Algorithm / Candidate | Tracking Principle | Licence / Policy Fit | CPU Cost on Apple M5 | Occlusion / Frame-Skip Behavior | Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Raw Per-Frame Detection Only** | None | N/A | `0 ms` | **Severe defect:** Every stationary object is counted repeatedly (`20 frames x 10 objects = 200` fake objects). | **FORBIDDEN** for unique session counts |
| **SORT (IoU + Kalman + Hungarian)** | Linear constant-velocity Kalman + single-stage IoU `linear_sum_assignment` | Permissive academic | `< 0.5 ms` / frame | Drops low-confidence blurred boxes during brief occlusions or motion bursts. | Baseline fallback only |
| **ByteTrack (Two-Stage Kalman + IoU)** | Associates high-score detections first (`score >= high_thresh`), then rescues occluded/blurred low-score detections (`low_thresh <= score < high_thresh`) | **MIT License** (safe under `ADR-005`; implement cleanly using NumPy + `scipy.optimize.linear_sum_assignment` with zero AGPL/Ultralytics deps) | **`< 1 ms` / frame** (`0` ReID CNN pass) | Good bridge across brief partial occlusions and `5–15 FPS` sampling gaps if track TTL scales in *wall time* (`max_lost_ms`), not raw frames. | **SELECTED** (pure SciPy/NumPy MIT implementation, validated in Phase 9 / `POC-07`) |
| **OC-SORT** | Observation-centric momentum & re-update fixes Kalman drift during longer nonlinear occlusions | **MIT License** | Low-Moderate | Better than ByteTrack on non-linear/crossed conveyor paths, higher state tuning complexity. | Optional upgrade if `POC-07` shows Kalman drift |
| **BoT-SORT / DeepSORT (ReID)** | Adds deep crop ReID CNN + optical-flow camera motion compensation | DeepSORT (GPL-3.0 upstream repos exist—careful); ReID adds CNN weight load | **High** (per-crop CNN feature extraction hurts CPU M5 latency) | Overkill for overhead/bench trays; unnecessary memory overhead on 16 GB node. | **REJECTED** for Phase 1–9 baseline |

---

## 2. Counting Semantics, Track Lifecycle & Honesty Rules

To prevent count inflation and misleading telemetry (Master Directive Part 4.6, Part 12, Part 13):

1. **Track Lifecycle State Machine (`tentative -> active -> lost -> expired`):**
   - `tentative`: requires `N_confirm >= 2` matched observations (or high-confidence single stationary mode) before contributing to unique session count, suppressing single-frame false positives.
   - `active`: updated by matched detection bbox/centroid; maintains stable `track_id`, age, confidence EMA, and smoothed velocity.
   - `lost`: retained up to Task-Pack `max_lost_ms` (wall-clock aware so slow `3 FPS` inference does not expire tracks faster than `15 FPS`).
   - `expired`: permanently closed; removed from `active_tracks`.
2. **Mandatory Distinct Counters (Never Conflated):**
   - `current_frame_detections`: raw detections returned by the *latest* inference pass only.
   - `active_tracks`: confirmed tracks currently alive (`tentative`/`lost` excluded or separately badged).
   - `unique_session_count`: monotonically distinct confirmed `track_id`s seen across the session (with explicit caveat when camera pans across untracked out-of-view scenes or stationary trays!).
   - `repeated_observations` / `lost_tracks`: disclosed transparently in diagnostics.
3. **Stationary Tray vs. Moving Conveyor Mode (`TaskPack.live.tracking_mode`):**
   - **Stationary/Bench Mode (`particle-inspection`, `baseline-inspection`):** Track stabilisation smooths jitter & reports instantaneous scene count without spuriously summing new IDs every time a tray shifts slightly; reset on explicit "Next Sample / Reset Count".
   - **Flow/Passage Mode (future counting-line/region packs):** Increments `unique_session_count` on confirmed ID creation or line crossing.
4. **Honest Tracking Caveats:** When `drop_ratio > 0.5`, extreme blur (`blur_warning`), or rapid global camera pan occurs, emit `tracking_degraded` warning rather than pretending tracking IDs are exact.

---

## 3. Dual-Cadence Live Telemetry & UI Refresh Strategy (Part 4.7)

| Surface / Metric | Update Cadence | Source | Truthfulness Rule |
| :--- | :--- | :--- | :--- |
| **Camera Preview Video** | Native camera rate (`15–30 FPS`) | `<video>` `MediaStream` directly | Preview never waits on inference. |
| **Canvas Detection / Track Overlays** | On each arrived inference event (`2–15 Hz`) | Event WS / Worker ACK (`capture_ts`, `seq`) | Rendered with result coordinates; **dimmed/badged `STALE`** if `now - last_result_ts > task.live.stale_after_ms`. |
| **Numeric KPI Tiles & Charts** | Throttled UI commit (`2–4 Hz` / `250–500 ms`) | Rolling aggregator | Exact numeric value preserved for screen readers & exports; zero high-frequency layout thrash. |
| **Timeline Milestones** | Event-driven (start, threshold alert, track count spike, quality fail, degraded, snapshot, stop) | Event Plane | Debounced by cooldown (`alert_cooldown_ms`) so alerts never flood. |
| **Distinct Speed Gauges** | Independent fields (`preview_fps`, `capture_fps`, `inference_fps`, `e2e_latency_ms`, `queue_depth`, `dropped_frames`, `result_age_ms`, `decode_ms`, `preprocess_ms`, `inference_ms`, `postprocess_ms`) | Real clocks (`performance.now()`, worker `perf_counter()`) | Never label `preview_fps` as `inference_fps`. |
