# Live Accessibility, Truthfulness & UX Requirements (Part 12, Part 13 & NFRs)

**Phase:** `P43` (`Phase 2`)  
**Design Baseline Reference:** Dual-theme (`Light` default + `Dark`) system guided by reference board (`nav` deep navy/charcoal, emerald/teal primary actions, crisp icy-white/dark glass panels, tabular typography). Full token values & HTML specs will be finalized in Phase 3 (`P44`).

---

## 1. Mandatory `16` Distinct Live Status States (`Part 12`)

Every status below MUST pair a distinct **text label** + **icon/glyph** + semantic token (never colour alone):

| Code | User-Facing Badge Text | Semantic Tone | Meaning & Truthfulness Guard |
| :--- | :--- | :--- | :--- |
| `camera_ready` | `Camera Ready` | Success | Stream active & capabilities read; waiting for Start |
| `camera_permission_required` | `Camera Permission Required` | Neutral / Info | Shown before explicit `Start Camera` gesture or after denial |
| `camera_initialising` | `Initialising Camera...` | Info | `getUserMedia()` in flight |
| `preview_active` | `Preview Active` | Info | Local `<video>` rendering; inference not yet running |
| `inference_loading` | `Loading Model & Runtime...` | Info | Worker warming `ModelCache`; never show `"Live"` yet |
| `inference_active` | `Live Analysis Active` | Success | Both preview AND recent worker inference within freshness window |
| `processing_delayed` | `Processing Delayed` | Warning | `result_age_ms > preferred_interval * 2`; shows real lag in ms |
| `frame_queue_full` | `Queue Saturated (Latest Only)` | Warning | `inFlight == 1`; waiting slot actively overwriting older frames |
| `frames_dropped` | `Frames Skipped` | Neutral / Warning | Displays exact `dropped_superseded` count (`X skipped`) |
| `model_unavailable` | `Model Unavailable` | Danger | Model file/checksum missing or licence blocked |
| `worker_unavailable` | `Local Worker Offline` | Danger | Preview remains alive; inference explicitly halted |
| `session_paused` | `Session Paused` | Neutral | Scheduler stopped; timer & counts frozen cleanly |
| `session_reconnecting` | `Reconnecting...` | Warning | WS disconnected; overlays marked `STALE` with age timer |
| `session_degraded` | `Degraded Mode` | Warning | Low sharpness, camera disconnect, or sustained drop ratio >50% |
| `session_completed` | `Session Completed` | Success | Camera tracks released; immutable summary persisted |
| `session_failed` | `Session Failed` | Danger | Unrecoverable startup/runtime fault with retry action |

---

## 2. Live Metric Truthfulness & Scientific Integrity Rules (`Part 12 & 13`)

1. **Separate FPS Meters:** Always render **Preview FPS** (e.g., `20 FPS`) separately from **Inference FPS** (e.g., `6.5 FPS`) and **E2E Latency** (`174 ms p50`, explicitly stating `capture -> overlay`).
2. **Track vs. Detection Separation:** KPI tiles label `Current Frame Detections`, `Active Tracks`, and `Unique Session Count` (`stationary_bench` vs `flow_counting`) explicitly so stationary scenes never inflate counts across ticks.
3. **Physical Measurement Caveat:** Show `px` / `px²` grey chips whenever `calibration_profile_id === null` (`calibration_required_for_physical_units`). Show green `mm` / `mm²` badges **only** with server-verified active calibration + displayed `± uncertainty_mm` and co-planarity notice.
4. **Calibrated Confidence Disclaimer:** Label neural/classical scores cleanly (`Confidence Score (heuristic)` unless `P38` calibration curve qualified).
5. **Abstention Clarity:** An `abstained: true` frame or quality failure (`blur_warning`, `underexposed`, `overexposed`) renders an explicit **`Insufficient Evidence / Quality Gate`** badge without zeroing out hardware health or crying false defect alarms.
6. **Freshness / Stale Guard:** Any overlay older than `stale_after_ms` (`1500 ms` default) visibly dims and displays `Stale: 2.4s ago`.

---

## 3. Accessibility & Responsive Viewport Standards

- **Hardware Camera Indicator:** Persistent `aria-live="polite"` status pill disclosing Camera Hardware Active/Off, Processing Location (`Local Workstation Node` / `Browser`), and Recording/Retention state (`Frames Ephemeral` vs `Recording Clip`).
- **Colour-Blind Safety:** Bounding boxes/tracks pair distinct stroke patterns, class label pills, and persistent `#ID` tags rather than colour alone.
- **Keyboard & Focus Management:** Full Tab order (`Start/Pause/Stop`, `Save Snapshot`, `Focus Mode (F)`, camera selector, Task Pack drawer); ESC exits modals cleanly.
- **Reduced Motion:** `prefers-reduced-motion: reduce` disables transitions and numeric animations; **never** applies CSS transition delays/transforms onto the `<video>` or overlay alignment `<canvas>`.
- **11 Mandatory Screen States + Viewports:** Every screen handles Loading, Empty, Error, Partial, Offline, Permission Denied, Unsupported Capability, Processing, Cancelled, Insufficient Evidence, and Stale Data across Desktop (`1440x1000`, `1280x800`), Tablet (`1024x768`, `768x1024`), and Mobile (`390x844`, `360x800`) with zero horizontal overflow.
