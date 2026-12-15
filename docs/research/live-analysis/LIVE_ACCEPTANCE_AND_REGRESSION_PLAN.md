# Live Analysis Acceptance & Regression Protection Plan (Part 16 & Part 17)

**Phase:** `P43` (`Phase 2`)  
**Regression Guard Scope:** Protects all 214 baseline tests (`166` JS/TS + `48` pytest), `21` migrations (`59` DB tables), `33` existing routes, and `REG-01`–`REG-10`.

---

## 1. Live Analysis Definition of Done (`Part 16`)

Live Analysis is **not** marked complete upon camera preview or single-frame detection. Every subsection below must have automated or measured physical evidence before `P57` qualification:

- **`16.1` Camera:** Explicit permission click, live preview `>= 15 FPS`, device selection & switch, persistent `aria-live` hardware indicator, clean `.stop()` teardown on stop/navigation/`pagehide`, no fake hardware sliders when `getCapabilities()` omits them.
- **`16.2` Processing:** Bounded `maxQueue=1` + `maxInFlight=1` scheduler, non-blocking UI preview under lagged worker, explicit `dropped_superseded` counts, independent `preview_fps` vs `inference_fps` meters, worker/runtime error & reconnect recovery tested.
- **`16.3` Results:** Normalized bbox/mask alignment across zoom/aspect changes, stateful `track_id` separation from frame detections & unique session counts, live quality warnings (`blur`, `underexposed`, `overexposed`), valid calibration gating for `mm`, `STALE` overlay badge on lag.
- **`16.4` Session:** Create, Start, Pause, Resume, Stop, Save Snapshot (`P15` quarantine), optional Clip (`MediaRecorder`), `live_sessions` + `live_session_events` persistence, `?after_seq` WS catch-up, zero leaked tracks/bitmaps.
- **`16.5` Privacy:** Local-first execution disclosure, zero cloud calls required, raw live frames excluded from disk/DB/training by default, instant kill on `DELETE /devices/:deviceId`.
- **`16.6` Task Pack Compatibility:** Strict `TaskPackManifestSchema.live.supports_live_input` gating (batch-only packs blocked cleanly from live setup), schema-validated parameters, pinned pack & model hashes, parity with batch `pipeline.py`.

---

## 2. Fault-Injection & Multi-Layer Test Strategy (`Part 17`)

| Test Layer | Mandatory Automated & Physical Scenarios |
| :--- | :--- |
| **Camera & Scheduler (Vitest / Chromium Fake-Cam + Manual Webcam)** | Permission prompt/deny/revoke, no-camera/busy-camera fallback, switch front/rear or USB cam mid-preview, `visibilityState=hidden` pause, track `.onended` unplug handling, `350 ms` worker lag keeping preview `>= 15 FPS` with `maxQueue <= 1`, clean `.close()` / zero heap leak. |
| **Live Worker & Tracker (Pytest)** | Decode corrupt/oversized payload (`> 2 MiB` or > 1280x720), `ModelCache` memory bound, MIT ByteTrack-style tracker synthetic ground-truth sequences (stationary jitter stability, crossing tracks, `1.0 s` brief occlusion reacquisition, wall-clock expiry on `3 FPS` vs `15 FPS`, panning degraded warning), parity check against batch `run_baseline_inspection` / `analyze_particle_image`. |
| **API Control, WS & DB (`Vitest` Postgres 17 Integration)** | `live_sessions` CAS state machine transitions (`created->ready->starting->running->paused->resuming->stopping->completed`), idempotency key replay, `heavy_compute_slot_0` conflict (`409`) with training/batch jobs, cross-workspace `403`, CSWSH invalid Origin `403`, `?after_seq` reconnect catch-up, `30 s` missing-heartbeat expiry, `DELETE /devices/:id` `4003` close, explicit snapshot promotion hitting P15 quarantine + 6-blocker deletion protection. |
| **Long-Running Stability (`POC-08`, Phase 16)** | Continuous M5 `5 min`, `15 min`, and `30 min` runs logging latency drift, worker RSS slope (`<= +5 MB/min`), browser heap delta, drop ratio, thermal stability, and clean teardown. |
| **Responsive & Cross-Browser Matrix (`Phase 15–16`)** | Zero horizontal overflow & Light/Dark parity at `1440x1000`, `1280x800`, `1024x768`, `768x1024`, `390x844`, `360x800`; tested on macOS Chrome, macOS Safari (hardware FaceTime cam), Android Chrome & iOS Safari (explicitly labelled `BLOCKED_BY_EXTERNAL_INPUT` unless physical phones are run). |

---

## 3. Baseline Regression Suite (`REG-01`–`REG-10` Protection Gate)

Every phase from `P44` through `P57` MUST pass the entire existing gate unchanged:
1. `just check` (`biome check .`, `pnpm build`, `pnpm typecheck`, `pnpm test` across `api-contracts`, `web`, `api`, plus `ruff`, `pyright`, `pytest`).
2. `just security-full` (`gitleaks`, `osv-scanner`, `pnpm audit --prod`, `bandit`, `pip-audit`).
3. On phases adding SQL migrations (`0022+` in `P51`+), run `./scripts/db/backup.sh` + `./scripts/db/restore-verify.sh` confirming clean full-schema restore.
4. Preserve all 33 existing route URLs, `data-testid` test contracts, `P32` frozen training snapshots, `P38` `blocked_synthetic_only` gate, `ADR-005` AGPL rejection, and `P39` particle metrology taxonomy.
