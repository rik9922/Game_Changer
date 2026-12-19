# `P61` Live vs Batch Pipeline Parity Report (`§10.3`)

- **Metrics Source:** [`p61_qualification_metrics.json`](../../../../implementation/evidence/phase-61/p61_qualification_metrics.json) (`live_batch_parity`)
- **Visual Overlay:** [`p61_live_vs_batch_parity.png`](../../../../implementation/evidence/phase-61/overlays/p61_live_vs_batch_parity.png)

---

## 1. Exact Frame-Level Parity Across Decoded MP4 Frames

On identical PNG-encoded frames decoded from `4` synthetic H.264 `.mp4` videos at sampled indices `[2, 10, 15, 25]`, [`LiveInferenceEngine.process_frame()`](../../../../services/vision_worker/live_inference.py) invokes the exact same batch analysis functions ([`analyze_particle_image()`](../../../../services/vision_worker/particle_inspection.py) / [`_analyze_single_image()`](../../../../services/vision_worker/processors.py)) with zero code duplication:

| Video Scenario | Task Pack | Resolved Model Version | Decoded SHA-256 Equal | Coordinate Space Equal | Abstained Parity Exact | Timestamps Preserved | Count Diff Max | Min Matched BBox IoU | Max Norm BBox L1 Diff | Confidence Diff Max |
|---|---|---|---|---|---|---|---|---:|---:|---:|
| `stationary_bench` | `particle-inspection` | `opencv-particle-watershed-baseline@0.1.0` | `True` | `True` | `True` | `True` | `0` | `1.0000` | `0.000000` | `0.000000` |
| `stationary_bench` | `baseline-inspection` | `opencv-baseline-algorithm@0.1.0` | `True` | `True` | `True` | `True` | `0` | `1.0000` | `0.000000` | `0.000000` |
| `entry_exit_direction_change` | `particle-inspection` | `opencv-particle-watershed-baseline@0.1.0` | `True` | `True` | `True` | `True` | `0` | `1.0000` | `0.000000` | `0.000000` |
| `entry_exit_direction_change` | `baseline-inspection` | `opencv-baseline-algorithm@0.1.0` | `True` | `True` | `True` | `True` | `0` | `1.0000` | `0.000000` | `0.000000` |
| `similar_crossing_occlusion` | `particle-inspection` | `opencv-particle-watershed-baseline@0.1.0` | `True` | `True` | `True` | `True` | `0` | `1.0000` | `0.000000` | `0.000000` |
| `similar_crossing_occlusion` | `baseline-inspection` | `opencv-baseline-algorithm@0.1.0` | `True` | `True` | `True` | `True` | `0` | `1.0000` | `0.000000` | `0.000000` |
| `lighting_blur_noise_shift` | `particle-inspection` | `opencv-particle-watershed-baseline@0.1.0` | `True` | `True` | `True` (`t=15` blur abstained in both) | `True` | `0` | `1.0000` | `0.000000` | `0.000000` |
| `lighting_blur_noise_shift` | `baseline-inspection` | `opencv-baseline-algorithm@0.1.0` | `True` | `True` | `True` | `True` | `0` | `1.0000` | `0.000000` | `0.000000` |

---

## 2. Expected Online Sampling & Frame-Drop Divergence (`entry_exit_direction_change`, `particle-inspection`)

While per-frame single-image outputs are **bit-for-bit identical** (`count_diff_max = 0`, `IoU = 1.0`, `L1 = 0.0`), stateful live tracking deliberately depends on arrival cadence and online queue drops:

| Condition | Frames Processed | Frames Superseded | Confirmed Tracks (`GT=6`) | Kept-Frame `IDF1` | ID Switches | Observed Cause |
|---|---:|---:|---:|---:|---:|---|
| Full `10.0 FPS` stream | `46` | `0` | **`6`** | **`1.0000`** | **`0`** | Inter-frame step (`16.5 px` = `39%` box width) clears Stage-3 unconfirmed IoU gate (`0.20`) cleanly |
| `50%` dropped (`5.0 FPS` effective) | `23` | `23` | **`9`** *(split tracks)* | **`0.0556`** | `102` | `200 ms` gap doubles displacement (`33 px` = `79%` box width), causing zero-velocity tentative tracks (`vx=0` at frame 1) to miss Stage-3 IoU `0.20` and respawn IDs |

**Honest Interpretation:** Per-frame parity between batch analysis and live inference is exact (`0` skew). Differences in cumulative stream statistics reflect expected online temporal sampling, `maxQueue=1` drop semantics, and ByteTrack tentative confirmation dynamics under low frame rates.
