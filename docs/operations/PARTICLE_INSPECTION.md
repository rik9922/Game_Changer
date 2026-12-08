# Particle & Material Inspection (`P11`)

This document describes the first specialized visual-intelligence Task Pack (`particle-inspection@0.1.0`), its classical OpenCV baseline pipeline, scientific boundaries, stratified synthetic debugging evaluation, dataset/licence governance, and immutable human-correction model.

## 1. Narrow Intended Scope & Prohibited Claims

- **Intended use:** Counting visible dry granular particles on a contrasting matte surface, separating lightly touching grains via distance-transform watershed, estimating 2D size/shape distributions (`pixel` by default, or `planar_mm` when a valid calibration snapshot is supplied), and detecting one visually distinct foreign-object class.
- **Evidence category:** `detected_segmented` (algorithmic interpretation of visible 2D surface pixels).
- **Prohibited claims:**
  - Chemical, elemental, or mineral composition from ordinary RGB imagery.
  - Mass, weight, density, moisture content, or purity by mass.
  - Count of hidden or occluded particles underneath surface grains.

## 2. Classical OpenCV Watershed Pipeline (`opencv-particle-watershed-0.1`)

Implemented in `services/vision_worker/particle_inspection.py` and executed inside the constrained `OpenCvParticleWatershedAdapter` (`services/vision_worker/adapters.py`):
1. **Quality & Abstention Gate:** Checks resolution (`>= 320×240`), mean luminance (`35.0 <= L <= 235.0`), Laplacian sharpness variance (`>= min_sharpness_variance`, default `25.0`), foreground coverage (`<= max_foreground_fraction`, default `0.72`), and unseparated contiguous heap area (`<= 15%` of frame). Failing any gate returns `status = "insufficient_evidence"`, `abstained = true`, explicit `abstention_reasons`, and `visible_particle_count = 0`.
2. **Background Polarity Normalization:** Estimates border median CIE Lab color and thresholds per-pixel `Delta E` from background so both dark particles on light trays and bright particles on dark trays segment cleanly without hardcoded intensity polarity.
3. **Valley-Gated Watershed Separation:** Uses `cv2.distanceTransform` + smoothed non-maximum peaks validated by saddle/valley depth (`valley_min < 0.82 * min_peak`) so touching round particles split cleanly while elongated intact grains (e.g., rice grains) are not over-segmented.
4. **Distinguishable Foreign-Object Classifier:** Compares each instance's Lab color and elongated shape/area against robust population medians (`lab_delta_e >= 22.0` or `aspect_ratio >= 2.1` and `area_ratio >= 1.5`).
5. **Calibrated Planar Sizing:** Optionally calls `vision_worker.calibration.measure_planar_distance` when `parameters.calibration` supplies `pixels_per_mm` or `homography_px_to_mm`; otherwise remains strictly `coordinate_space = "pixel"`.

## 3. Immutable Human-in-the-Loop Corrections

Human adjustments are stored append-only in `result_corrections` (`POST /api/v1/analysis-results/:resultId/corrections`, `GET /api/v1/analysis-results/:resultId/corrections`):
- Allowed types: `add_particle`, `remove_particle`, `reclassify_foreign_object`, `adjust_count_note` (with mandatory `rationale`, `count_delta`, and `foreign_count_delta`).
- Original AI `analysis_results` records are never modified or overwritten; net human-adjusted counts are computed alongside the preserved AI output.

## 4. Synthetic Debugging Benchmark vs. Physical Holdout Status

Measured on leakage-free batch-stratified synthetic debugging scenes (`vision_worker.particle_eval`, seed batches `batch_01`..`batch_04`, `16` images across `640×480` frames):

| Metric | Measured Synthetic Result | Controlled Target Gate |
| :--- | :---: | :---: |
| Median absolute count error (%) | `0.0%` (`mean_abs_count_error = 0.167`) | `<= 5.0%` |
| Foreign-object recall | `100.0%` (`1.0`, `tp=12, fn=0`) | `>= 90.0%` |
| Foreign-object precision / F1 | `0.8571` precision / `0.9231` F1 (`fp=2`, `0.1667 fp/img`) | Disclosed |
| Mean bbox-approx instance IoU | `0.8107` | Baseline quality |
| Valid or explicitly abstained rate | `100.0%` (`1.0`) | `>= 95.0%` |
| Out-of-scope abstention (blur + dense pile) | `100.0%` (`4/4` abstained) | Explicit abstention |
| Mean CPU latency (`640×480`) | `23.01 ms` | Local 16 GB budget |

- **Batch breakdown:** `batch_01_clean` `0.0%`, `batch_02_touching` `0.0%`, `batch_03_lighting` `0.0%`, `batch_04_abstention` `4/4` abstained.
- **Physical real-world material samples & multi-device holdout batches:** `NOT TESTED` in this local automated environment (synthetic debugging data is strictly separate and never substituted for independent physical capture validation per `SCIENTIFIC_INTEGRITY.md` and `OPEN_SOURCE_AND_DATASET_LICENCE_REGISTER.md`).
- **Dataset & Licence Posture:** Zero external third-party training datasets or commercial/NC weights were downloaded; only MIT/Apache-2.0 local OpenCV (`5.1.0`) + NumPy (`2.5.5`) dependencies are used.
