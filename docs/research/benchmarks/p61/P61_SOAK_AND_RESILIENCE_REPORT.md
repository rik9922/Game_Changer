# `P61` Sustained Soak & Session Resilience Report (`§10.6`)

- **Harness:** [`poc08_soak_benchmark.py`](../../../../scripts/poc/live-analysis/poc08_soak_benchmark.py) (`poc08.soak_report.v1` with `decode_p50_ms`, `preprocess_p50_ms`, `frames_abstained`, `result_age_p50/p95_ms`, `max_queue_depth = 1`)
- **Raw 5-Minute Evidence:** [`p61_soak_5min.json`](../../../../implementation/evidence/phase-61/p61_soak_5min.json) (`2026-12-18T04:13:20Z`)
- **Governance Rule (`§10.7`):** Longer soak durations are **never inferred** from shorter runs and are reported strictly as observed (`PASS` / `FAIL` / `NOT TESTED`).

---

## 1. Sustained Live Soak Matrix (`§10.6` / `§10.7`)

| Duration Target | Status | Observed Summary |
|---|---|---|
| **5-Minute Regression Baseline (`300.0 s`, `10 FPS`)** | **`PASS`** | `300.01 s` actual, `3,000` submitted, `2,997` processed, `3` dropped (`drop_ratio = 0.001`), `0` errors, `0` abstained, `frame_accounting_exact = True`, `peak_rss_mb = 162.47 MiB` (`0.0 MB/min` post-warmup slope), `particle_e2e_p95_drift_ratio = 1.030`, `clean_shutdown = True` (`SIGTERM -> 0`) |
| **15-Minute Sustained Soak (`900 s`)** | **`NOT TESTED`** | Not executed in this turn. Run via: `uv run python scripts/poc/live-analysis/poc08_soak_benchmark.py --duration-minutes 15 --output implementation/evidence/phase-61/p61_soak_15min.json` |
| **30-Minute Sustained Soak (`1800 s`)** | **`NOT TESTED`** | Not executed in this turn. Run via: `uv run python scripts/poc/live-analysis/poc08_soak_benchmark.py --duration-minutes 30 --output implementation/evidence/phase-61/p61_soak_30min.json` |

### Per-Bucket Breakdown (`5`-Minute Soak, `60 s` Buckets)

| Bucket (`elapsed_s`) | Task Pack | Submitted / Processed / Dropped | Errors | E2E `p50 / p95` (ms) | Result Age `p50 / p95` (ms) | Decode `p50` (ms) | Preprocess `p50` (ms) | Inference `p50` (ms) | Postprocess `p50` (ms) | Server RSS (MiB) | CPU % |
|---|---|---|---:|---|---|---|---|---|---|---:|---:|
| `0` (`60 s`) | `baseline-inspection` | `600 / 600 / 0` | `0` | `6.903 / 8.566` | `6.19 / 7.88` | `1.451` | `2.397` | `0.845` | `0.874` | `162.47` | `9.6%` |
| `1` (`120 s`) | `baseline-inspection` | `600 / 600 / 0` | `0` | `6.881 / 8.624` | `6.16 / 7.89` | `1.444` | `2.392` | `0.835` | `0.890` | `162.47` | `7.0%` |
| `2` (`180 s`) | `baseline-inspection` | `600 / 600 / 0` | `0` | `8.486 / 22.400` | `8.12 / 21.83` | `1.043` | `2.271` | `6.667` | `0.669` | `162.47` | `22.1%` |
| `3` (`240 s`) | `particle-inspection` | `600 / 600 / 0` | `0` | `20.861 / 23.513` | `20.35 / 22.95` | `1.410` | `2.315` | `15.745` | `0.562` | `162.47` | `23.6%` |
| `4` (`300 s`) | `particle-inspection` | `600 / 597 / 3` | `0` | `21.010 / 24.215` | `20.49 / 23.68` | `1.414` | `2.303` | `15.780` | `0.545` | `162.47` | `22.5%` |

*(Bucket 2 spans the midpoint transition at `150 s` from `baseline-inspection` to `particle-inspection`, explaining its split `p95` jump between fast Otsu and watershed inference while RSS held completely flat at `162.47 MiB`.)*

---

## 2. Cancellation, Failure Recovery & Resource Cleanup Matrix (`§10.6`)

| Resilience Scenario | Verification Source | Observed Behaviour & Outcome | Status |
|---|---|---|---|
| **Session Cancel / Stop / Cleanup** | [`test_p61_video_tracking_live_qualification.py`](../../../../tests/python/test_p61_video_tracking_live_qualification.py) (`close_session` + `SIGTERM`) | `close_session()` removes tracker/aggregator session state (`get_session_summary` returns `None`); `SIGTERM` exits worker socket server with status `0` and releases sockets cleanly | **`PASS`** |
| **Worker Subprocess Crash (`SIGKILL`) & Restart** | [`test_p61_video_tracking_live_qualification.py`](../../../../tests/python/test_p61_video_tracking_live_qualification.py) | Sending `SIGKILL` terminates worker cleanly (`poll() is not None`); spawning a fresh worker accepts new packets and detects `2/2` particles immediately with zero orphan processes | **`PASS`** |
| **Network Interruption Mid-Packet** | [`test_p61_video_tracking_live_qualification.py`](../../../../tests/python/test_p61_video_tracking_live_qualification.py), [`test_p50_live_tracking.py`](../../../../tests/python/test_p50_live_tracking.py) | Abrupt TCP socket close after partial header is isolated; persistent `LiveInferenceSocketServer` remains responsive for subsequent clients | **`PASS`** |
| **Browser Backgrounding / Pause (`5 s` gap) & Visibility Pause** | [`test_p61_video_tracking_live_qualification.py`](../../../../tests/python/test_p61_video_tracking_live_qualification.py), [`phase7-frame-scheduler.test.ts`](../../../../apps/web/test/phase7-frame-scheduler.test.ts) | `resume_session(timestamp_ms)` shifts track timestamps cleanly (`active_tracks = 2`, `expired_tracks = 0`); scheduler pauses on `visibilitychange` and cleans up on `pagehide` | **`PASS`** |
| **Control Plane Slot Release & Device Revocation (`4003`)** | [`p51-live-control-plane.integration.test.ts`](../../../../apps/api/test/p51-live-control-plane.integration.test.ts) | PostgreSQL `heavy_compute_slot_0` mutex enforces mutual exclusion, expires stale heartbeat sessions cleanly, and terminates revoked device sockets with close code `4003` | **`PASS`** |
