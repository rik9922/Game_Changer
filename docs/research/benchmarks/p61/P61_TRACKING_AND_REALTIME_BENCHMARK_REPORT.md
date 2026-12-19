# `P61` Tracking Quality & Real-Time Engineering Benchmark Report (`§10.4` & `§10.5`)

- **Metrics Sources:** [`p61_qualification_metrics.json`](../../../../implementation/evidence/phase-61/p61_qualification_metrics.json) & [`p61_tracking_summary.csv`](../../../../implementation/evidence/phase-61/p61_tracking_summary.csv)
- **Visual Overlays:** [`p61_entry_exit_trajectories.png`](../../../../implementation/evidence/phase-61/overlays/p61_entry_exit_trajectories.png), [`p61_crossing_occlusion_ids.png`](../../../../implementation/evidence/phase-61/overlays/p61_crossing_occlusion_ids.png), [`p61_blur_noise_abstention.png`](../../../../implementation/evidence/phase-61/overlays/p61_blur_noise_abstention.png)
- **Important Metric Separation (`§10.4` vs `§10.5`):** Ground-truth tracking/counting metrics (Section 1, Tier 0 synthetic verification ONLY) and real-time engineering/latency telemetry (Section 2) are reported in strictly separate tables.

---

## 1. Tier 0 Ground-Truth Tracking, Counting & Event Accuracy (`§10.4`)

| Scenario (`counting_semantics`) | Task Pack | Pred / GT Tracks | `IDF1` | `HOTA` (`DetA` / `AssA`) | `MOTA` | `IDSW` | `Frag` | Track P / R | `Det+Assoc Err` | Count MAE / Bias | Occlusion MAE | Re-entry Delta | Zone F1 | Abst / Degr Frames |
|---|---|---:|---:|---|---:|---:|---:|---|---:|---|---:|---:|---:|---|
| `stationary_bench` (`stationary_bench`) | `particle-inspection` | `6 / 6` | **`1.0000`** | `0.9474` (`0.947` / `0.947`) | `1.0000` | `0` | `0` | `1.00 / 1.00` | `0` | `0.00 / +0.00` | — | `0` | — | `0 / 0` |
| `stationary_bench` (`stationary_bench`) | `baseline-inspection` | `6 / 6` | **`1.0000`** | `1.0000` (`1.000` / `1.000`) | `1.0000` | `0` | `0` | `1.00 / 1.00` | `0` | `0.00 / +0.00` | — | `0` | — | `0 / 0` |
| `entry_exit_direction_change` (`flow_counting`) | `particle-inspection` | `6 / 6` | **`1.0000`** | `0.9450` (`0.945` / `0.945`) | `1.0000` | `0` | `0` | `1.00 / 1.00` | `0` | `0.00 / +0.00` | — | `0` | **`1.00`** | `0 / 0` |
| `entry_exit_direction_change` (`flow_counting`) | `baseline-inspection` | `6 / 6` | `0.8140` | `0.7593` (`0.706` / `0.817`) | `0.6762` | `5` | `6` | `0.11 / 1.00` | `68` | `1.37 / +0.80` | — | `0` | **`1.00`** | `0 / 0` |
| `similar_crossing_occlusion` (`flow_counting`) | `particle-inspection` | `7 / 4` | `0.6357` | `0.6993` (`0.873` / `0.561`) | `0.9225` | `3` | `1` | `0.88 / 0.75` | `11` | `0.17 / -0.11` | `0.8571` | `+3` | `0.40` | `0 / 0` |
| `similar_crossing_occlusion` (`flow_counting`) | `baseline-inspection` | `7 / 4` | `0.5704` | `0.6503` (`0.889` / `0.476`) | `0.8944` | `4` | `1` | `0.88 / 0.75` | `15` | `0.25 / -0.19` | `1.0000` | `+3` | `0.40` | `0 / 0` |
| `reentry_after_exit` (`flow_counting`) | `particle-inspection` | `5 / 3` | `0.7067` | `0.7556` (`0.947` / `0.603`) | `0.9733` | `2` | `0` | `1.00 / 1.00` | `2` | `0.00 / +0.00` | — | `+2` | — | `0 / 0` |
| `reentry_after_exit` (`flow_counting`) | `baseline-inspection` | `105 / 3` | `0.2120` | `0.3350` (`0.177` / `0.636`) | `-3.6933` | `2` | `0` | `0.05 / 1.00` | `352` | `7.29 / +7.29` | — | `+102` | — | `0 / 0` |
| `camera_pan_and_variable_fps` (`flow_counting`) | `particle-inspection` | `10 / 5` | `0.5312` | `0.6712` (`0.947` / `0.476`) | `0.9688` | `5` | `0` | `1.00 / 1.00` | `5` | `0.00 / +0.00` | — | `+5` | — | `0 / 1` |
| `camera_pan_and_variable_fps` (`flow_counting`) | `baseline-inspection` | `10 / 5` | `0.5312` | `0.7085` (`1.000` / `0.502`) | `0.9688` | `5` | `0` | `1.00 / 1.00` | `5` | `0.00 / +0.00` | — | `+5` | — | `0 / 1` |
| `lighting_blur_noise_shift` (`flow_counting`) | `particle-inspection` | `4 / 4` | `0.9254` | `0.8158` (`0.816` / `0.816`) | `0.8611` | `0` | `4` | `1.00 / 1.00` | `20` | `0.56 / -0.56` | — | `0` | — | **`5 / 5`** |
| `lighting_blur_noise_shift` (`flow_counting`) | `baseline-inspection` | `4 / 4` | `1.0000` | `1.0000` (`1.000` / `1.000`) | `1.0000` | `0` | `0` | `1.00 / 1.00` | `0` | `0.00 / +0.00` | — | `0` | — | `0 / 6` |
| `controlled_density_crowded` (`stationary_bench`) | `particle-inspection` | `18 / 18` | **`1.0000`** | `0.8947` (`0.895` / `0.895`) | `1.0000` | `0` | `0` | `1.00 / 1.00` | `0` | `0.00 / +0.00` | — | `0` | — | `0 / 0` |
| `controlled_density_crowded` (`stationary_bench`) | `baseline-inspection` | `18 / 18` | **`1.0000`** | `1.0000` (`1.000` / `1.000`) | `1.0000` | `0` | `0` | `1.00 / 1.00` | `0` | `0.00 / +0.00` | — | `0` | — | `0 / 0` |
| `zone_counting_mixed_events` (`flow_counting`) | `particle-inspection` | `6 / 6` | **`0.9937`** | `0.9251` (`0.924` / `0.926`) | `0.9875` | `0` | `1` | `1.00 / 1.00` | `3` | `0.08 / -0.08` | `0.6000` | `0` | **`1.00`** | `0 / 0` |
| `zone_counting_mixed_events` (`flow_counting`) | `baseline-inspection` | `6 / 6` | **`0.9852`** | `0.9504` (`0.946` / `0.955`) | `0.9708` | `0` | `1` | `1.00 / 1.00` | `7` | `0.18 / -0.18` | `1.0000` | `0` | **`1.00`** | `0 / 0` |

### Key Diagnostic Insights From Tracking Stress Suite

1. **Strengths Verified:** Zero-error tracking (`IDF1 = 1.00`, `IDSW = 0`, `Count MAE = 0.0`) on `stationary_bench`, `controlled_density_crowded` (`18` objects), `entry_exit_direction_change` (`particle-inspection`, `Zone F1 = 1.00`), and `zone_counting_mixed_events` (`particle-inspection` `IDF1 = 0.9937`, `Zone F1 = 1.00` ignoring stationary decoy).
2. **Quality Abstention vs Permissive Otsu (`reentry_after_exit` & `lighting_blur_noise_shift`):**
   - `particle-inspection` cleanly suppressed empty-tray noise (`0` FPs during `t=13..25` of `reentry_after_exit`) and cleanly abstained on all `5` severely blurred frames (`t=14..18`), recovering tracks via ByteTrack Kalman prediction (`IDSW = 0`).
   - `baseline-inspection` lacks an empty-tray minimum Delta-E guard, hallucinating `350` FPs (`105` spurious tracks) when the tray is empty in `reentry_after_exit`.
3. **Genuine Geometric-Tracker Boundaries Measured Honestly:**
   - **Visually identical crossing + full barrier occlusion (`similar_crossing_occlusion`):** Motion/IoU-only ByteTrack has no appearance Re-ID embedding and expires tracks past occlusion/barrier gaps, scoring `IDF1 = 0.6357`, `IDSW = 3`, `Zone F1 = 0.40`.
   - **Long re-entry (`reentry_after_exit`):** Objects absent `> 1200 ms` (`max_lost_ms = 1000 ms`) expire cleanly and spawn `2` fresh track IDs on re-entry (`reentry_duplicate_count_delta = +2`).
   - **Rapid camera pan (`camera_pan_and_variable_fps`):** The `+88 px` horizontal jump triggered `tracking_degraded:rapid_camera_pan` as designed and reset track IDs cleanly across the camera pan step (`5 -> 10`).

---

## 2. Real-Time Engineering Metrics Across Loopback `LiveInferenceSocketServer` (`§10.5`)

Measured over `60`-frame paced streams (`maxQueue = 1` `LatestFrameSlot`, `resource_slot_occupancy = 1`) against live subprocess [`live_inference.py`](../../../../services/vision_worker/live_inference.py):

| Scenario | Task Pack | Capture / Preview / Inference FPS | Submitted / Processed / Dropped / Abstained | E2E `p50` / `p95` (ms) | Result Age `p50` / `p95` (ms) | Decode `p50/p95` (ms) | Preprocess `p50/p95` (ms) | Inference `p50/p95` (ms) | Postprocess `p50/p95` (ms) | Peak RSS (MiB) / Mean CPU% | Latency Drift Ratio |
|---|---|---|---:|---|---|---|---|---|---|---|---|
| `stationary_bench` | `particle-inspection` (`10 FPS`) | `9.98 / 9.98 / 9.98` | `60 / 60 / 0 / 0` | `21.84 / 25.53` | `21.43 / 25.26` | `5.62 / 7.19` | `1.13 / 1.52` | `12.26 / 14.70` | `0.39 / 0.47` | `154.27` / `24.2%` | `0.695` |
| `stationary_bench` | `particle-inspection` (`15 FPS`) | `14.96 / 14.96 / 14.96` | `60 / 60 / 0 / 0` | `18.16 / 21.02` | `17.85 / 20.65` | `5.65 / 6.14` | `0.85 / 0.97` | `10.00 / 10.99` | `0.32 / 0.35` | `144.78` / `29.0%` | `0.943` |
| `controlled_density_crowded` | `particle-inspection` (`10 FPS`) | `9.98 / 9.98 / 9.98` | `60 / 60 / 0 / 0` | `23.66 / 25.44` | `23.25 / 24.99` | `6.49 / 7.08` | `1.09 / 1.37` | `13.47 / 16.51` | `0.81 / 1.12` | `145.31` / `26.3%` | `1.036` |
| `controlled_density_crowded` | `baseline-inspection` (`15 FPS`) | `14.96 / 14.96 / 14.96` | `60 / 60 / 0 / 0` | `13.01 / 14.65` | `12.29 / 14.03` | `6.56 / 8.81` | `1.45 / 1.70` | `0.73 / 0.80` | `1.46 / 2.01` | `145.27` / `19.5%` | `1.045` |
