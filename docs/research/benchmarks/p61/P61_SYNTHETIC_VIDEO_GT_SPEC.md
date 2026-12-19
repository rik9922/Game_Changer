# `P61` Deterministic Synthetic Video & Frame-Level Ground-Truth Specification (`§10.1`)

- **Schema Version:** `p61.synthetic_video_gt.v1`
- **Generator Module:** [`services/vision_worker/synthetic_video_gt.py`](../../../../services/vision_worker/synthetic_video_gt.py)
- **Container & Codec:** H.264 (`libx264`, `yuv420p`, `-crf 18`, `640×480`, nominal `10.0 FPS`) verified structurally by [`media_probe.probe_video()`](../../../../services/vision_worker/media_probe.py).
- **Evidence Tier Disclosure:** **Tier 0 — Engineering Verification ONLY.** Tests tracking logic, count semantics, occlusion/re-entry lifecycle, quality abstention, frame scheduling, and live/batch parity. Must **NEVER** be cited as real-world detection accuracy.

---

## 1. Ground-Truth Sidecar Contract (`.gt.json`)

Each `.mp4` generated into git-ignored `data/synthetic/p61_videos/` is paired with a deterministic JSON sidecar containing:

- **Top-level metadata:** `schema_version`, `evidence_tier`, `disclosure`, `scenario_id`, `description`, `seed`, `width`, `height`, `nominal_fps`, `counting_semantics`, `counting_line_x_norm`, `total_frames`, `gt_unique_object_ids`, `gt_event_counts`, `video_sha256`, `gt_sha256`, and `media_probe`.
- **Per-frame record (`frames[]`):** `frame_index`, `timestamp_ms`, `dropped_before_frame`, `pan_dx_px`, `pan_dy_px`, `lighting_delta`, `blur_sigma`, `noise_sigma`, `expected_quality_degraded`, and `objects[]`.
- **Per-object record (`objects[]`):** `object_id` (stable cross-frame integer ID), `class_label`, `bbox_px`, `bbox_norm`, `centroid_px`, `area_px` (visible unoccluded pixels), `visibility_ratio`, `visibility_state` (`"visible"` / `"partial"` / `"occluded"`), and `event_labels[]` (`"entry"`, `"exit"`, `"re_entry"`, `"direction_change"`, `"crossing"`, `"occluded_by_barrier"`, `"frame_drop_gap"`, `"rapid_pan_step"`, `"zone_cross_lr"`, `"zone_cross_rl"`, `"stationary_decoy"`).

---

## 2. Generated Tier 0 Stress Scenarios (`8 / 8` Passing `probe_video`)

| Scenario ID | Frames / Duration | Semantics | GT Objects | Recorded GT Events & Stress Conditions | MP4 SHA-256 (prefix) | GT SHA-256 (prefix) |
|---|---|---|---:|---|---|---|
| `stationary_bench` | `30` (`3.0 s`) | `stationary_bench` | `6` | Static tray grains with deterministic `±1 px` jitter | `24df8092a714...` | `59df785244bb...` |
| `entry_exit_direction_change` | `46` (`4.6 s`) | `flow_counting` (`x=0.50`) | `6` | `entry: 6`, `direction_change: 6`, `zone_cross_lr: 6`, `exit: 6` | `5baf1e23487a...` | `a26a6b7374c9...` |
| `similar_crossing_occlusion` | `36` (`3.6 s`) | `flow_counting` (`x=0.50`) | `4` | Identical dark circles (`crossing: 12`, `occluded_by_barrier: 6`, `zone_cross_lr: 3`, `zone_cross_rl: 1`) | `a73526e3bc92...` | `5d5ef0b264a8...` |
| `reentry_after_exit` | `48` (`4.8 s`) | `flow_counting` | `3` | `entry: 3`, `exit: 3` (>1200 ms absence past `max_lost_ms=1000ms`), `re_entry: 2` | `bee48ebfbeb2...` | `527dc96944b9...` |
| `camera_pan_and_variable_fps` | `32` (`3.2 s`) | `flow_counting` | `5` | `frame_drop_gap: 20` (`dt = 100/200/300 ms`), `rapid_pan_step: 5` (`+88 px` jump) | `e08fa653c7bc...` | `1d94d755c045...` |
| `lighting_blur_noise_shift` | `36` (`3.6 s`) | `flow_counting` | `4` | Illumination shift (`t=4..9`), defocus blur burst (`sigma=5.0`, `t=14..18`), noise burst (`sigma=16`, `t=24..28`) | `482ec7214606...` | `43245afb2108...` |
| `controlled_density_crowded` | `30` (`3.0 s`) | `stationary_bench` | `18` | `6×3` dense slow-drifting field (`18` non-overlapping particles) | `7840b1f65a51...` | `2b799fb82fe8...` |
| `zone_counting_mixed_events` | `40` (`4.0 s`) | `flow_counting` (`x=0.50`) | `6` | `zone_cross_lr: 3`, `zone_cross_rl: 2`, `stationary_decoy: 40` near line | `58ca55307940...` | `d8bc5f4a65cb...` |

*(Exact SHA-256 digests for every generated `.mp4` and `.gt.json` manifest are persisted in [`p61_qualification_metrics.json`](../../../../implementation/evidence/phase-61/p61_qualification_metrics.json).)*

---

## 3. Pre-Phase Discovery Fixed During Qualification

While running sparse scenarios (`similar_crossing_occlusion` `1.7%` coverage, `reentry_after_exit` `1.4%` coverage), [`particle_inspection.py`](../../../../services/vision_worker/particle_inspection.py) previously suppressed all detections via `np.percentile(delta_e_map, 98.0) >= 10.0` whenever particles covered `< 2%` of the frame. Replacing that guard with `int(np.count_nonzero(delta_e_map >= 10.0)) >= min_area` restored full sparse-tray detection while preserving empty-tray noise rejection (`0` false positives on empty frames in `reentry_after_exit`).
