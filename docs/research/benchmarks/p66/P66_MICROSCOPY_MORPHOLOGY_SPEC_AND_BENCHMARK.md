# Phase 66 — Microscopy & Materials Lab Morphology Specification & Benchmark (`microscopy-materials-morphology@0.1.0`)

**Status:** `READY_FOR_REVIEW` (Tier 0 Engineering Verification + Tier 1 Public Zenodo Benchmark; **Tier 2 Lab Qualification `BLOCKED_BY_EXTERNAL_INPUT`**)  
**Task Pack ID & Version:** `microscopy-materials-morphology@0.1.0` (`opencv_microscopy_morphology`)  
**Engine Implementation:** [microscopy_morphology.py](../../../../services/vision_worker/microscopy_morphology.py) (`ALGORITHM_VERSION = "opencv-microscopy-morphology-0.1"`)  
**Manifest:** [pack.json](../../../../task-packs/microscopy-materials-morphology/pack.json)

---

## 1. Scientific Scope & Non-Clinical Boundary

Recommended by the P64 multi-domain decision matrix (`4.38 / 5.00`), `microscopy-materials-morphology@0.1.0` extends the platform into non-clinical microscopy and materials morphology workflows while preserving strict scientific honesty:

- **Intended Use:** Classical 2D morphological segmentation and size/shape feature extraction (`equivalent_diameter_px`, `major_axis_px`, `minor_axis_px`, `orientation_deg`, `aspect_ratio`, `circularity`, `solidity`, `D10`/`D50`/`D90`) on SEM and optical brightfield/darkfield lab specimens.
- **Strictly Non-Clinical Non-Goals:** Explicitly excludes clinical pathology, hematology, blood smears, tissue biopsy grading, or medical/diagnostic claims across both the manifest and runtime limitations. Does not infer elemental, mineral, or chemical phase composition from RGB/grayscale micrographs.
- **Evidence Category Separation:**
  - *Observed:* `original_dimensions_px`, `mean_luminance`, `sharpness_score`, `polarity_used`.
  - *Model/Algorithm-Derived:* `features[]` (`morphology_feature`), `morphology_summary`, `equivalent_diameter_px`, `circularity`, `solidity`, `aspect_ratio`.
  - *Calibrated Physical (`calibrated_um`):* Unlocked **only** when `stage_micrometer_verified: true` accompanies a positive `stage_micrometer_um_per_px` (with a `>= 2.0%` uncertainty floor), or a server-verified co-planar calibration profile passes `validate_runtime_calibration_payload`. Unverified scale payloads are explicitly refused (`calibration_refused:unverified_stage_micrometer`) and all measurements remain in `pixel` coordinates.

---

## 2. Algorithm Architecture & Live-Batch Parity

1. **Auto Polarity Resolution (`_resolve_polarity`):** Inspects a border strip (`4..20 px`) relative to frame luminance quantiles (`p10`, `p90`) when `background_polarity="auto"` (default) to select `bright_on_dark` (SEM/darkfield) vs `dark_on_bright` (brightfield), or honors explicit overrides.
2. **Capture-Quality Abstention Gates:** Rejects underexposed dark frames (`mean_luminance < 8.0`), sensor-saturated whiteout (`mean_luminance >= 248.0` and `sharpness_score < 12.0`, preventing false blowout warnings on valid white brightfield backgrounds), and blurry frames (`sharpness_score < 8.0`), emitting `CAPTURE_QUALITY_FAIL_NOT_MORPHOLOGY_SAMPLE`.
3. **Segmentation & Feature Extraction:** Applies optional CLAHE (`use_clahe=True`), Gaussian smoothing, Otsu thresholding (plus border Lab contrast guard when foreground fraction exceeds `0.65`), morphological open/close, distance-transform watershed (`_merge_watershed_peaks_adaptive`), and `scipy.ndimage.find_objects` bounded slicing (`MAX_MORPHOLOGY_INSTANCES = 1200`).
4. **Zero-Duplication Live Execution:** [live_inference.py](../../../../services/vision_worker/live_inference.py) calls `analyze_microscopy_image()` directly per frame (`stationary_bench` ByteTrack semantics) and honors `calibrated_um` / `um2` contracts without diverging from batch output.

---

## 3. Tier 0 & Tier 1 Benchmark Evidence

Measured via `scripts/benchmarks/run_p66_microscopy_benchmark.py` and persisted in [p66_microscopy_benchmark.json](../../../../implementation/evidence/phase-66/p66_microscopy_benchmark.json) (benchmark runner peak RSS `2046.5 MiB`):

### 3.1 Tier 1 Public Benchmarks (`CC BY 4.0`)

| Dataset & Split | `N` Images | Auto Polarity | Abstentions | Count MAE | Det Precision @ IoU 0.5 | Det Recall @ IoU 0.5 | Det F1 @ IoU 0.5 | Union IoU | Union Dice | Median GT `D50` (px) | Median Pred `D50` (px) | Warm `p50` / `p95` (ms) |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Zenodo SEM (`10.5281/zenodo.23498332`) — `HC2` | `11` | `11/11` `bright_on_dark` | `0` | `614.00` | `0.0424` | `0.2924` | `0.0738` | `0.3065` | `0.4596` | `51.77` | `11.56` | `116.90` / `148.67` |
| Zenodo SEM (`10.5281/zenodo.23498332`) — `HC1` Holdout | `3` | `3/3` `bright_on_dark` | `0` | `56.33` | `0.2425` | `0.1721` | `0.1979` | `0.1947` | `0.3052` | `169.05` | `46.66` | `161.14` / `214.48` |
| Zenodo Optical MAHLI (`10.5281/zenodo.12572878`) | `8` | `7` `bright_on_dark`, `1` `dark_on_bright` | `0` | `549.13` | `0.0052` | `0.0132` | `0.0074` | `—` | `—` | `—` | `9.73` | `164.56` / `331.58` |

*Per-image SEM `HC1` Holdout highlight & speedup:* Enabling adaptive peak smoothing (`smooth_scale=0.14`, `valley_ratio=0.72`, `min_sep_factor=0.80`) plus ROI-scoped marker slicing (`HC1-02n` `10.18 s -> 0.71 s`) cut cold `HC1` latency from `10,668.87 ms` down to `712.07 ms` (`15x` speedup) and reduced `HC1` Count MAE from `259.33` down to `56.33` (`HC1-05n`: `Det F1@0.5 = 0.3797`, `P = 0.5114`, `R = 0.3020`, `Union IoU = 0.3824`, `GT = 149`, `Pred = 88`, `D50 = 108.76 px`). On denser multi-scale fields (`HC1-02n`, `HC2-*`), classical Otsu + CLAHE still over-segments bright highlight caps and intra-sphere shading gradients. On Optical MAHLI (`2,643` ROI rows across `8` images, `7` outer-border rows filtered), dense rock-matrix grain boundaries cannot be cleanly separated by unsupervised Otsu thresholding alone (`F1 = 0.0074`), documenting a clear boundary for future supervised/SAM segmentation upgrades (`v0.2.0`).

### 3.2 Tier 0 Engineering & Safety Gates

| Check | Outcome | Observed Result |
| --- | --- | --- |
| Synthetic brightfield (`dark_on_bright`) | **PASS** | `polarity_used = "dark_on_bright"`, `GT = 8`, `Pred = 8`, `TP = 8, FP = 0, FN = 0` (`F1 = 1.000`), `D50 = 42.82 px`, `mean_circularity = 0.953`, `mean_solidity = 1.0` |
| Verified stage micrometer (`0.5 um/px`, `verified=true`, unc `2.5%`) | **PASS** | `coordinate_space = "calibrated_um"`, `D50 = 21.41 um`, `sample_feature_diam_um = 27.92`, `uncertainty_um = 0.698` |
| Unverified stage micrometer (`0.5 um/px`, `verified=false`) | **PASS** | Refused -> `coordinate_space = "pixel"`, `quality_flags = ["calibration_refused:unverified_stage_micrometer"]` |
| Negative quality gates (blur `sigma=15`, dark `val=3`) | **PASS** | `100%` abstention (`1.0`), `blur sharpness = 0.9 < 8.0`, `dark luminance = 3.0 < 8.0` -> `CAPTURE_QUALITY_FAIL_NOT_MORPHOLOGY_SAMPLE` |
| Live vs. batch parity (`synthetic_brightfield` + `sem_hc1_holdout`) | **PASS** | `mismatch_count = 0` (`8 == 8` calibrated `calibrated_um`, `557 == 557` `pixel`, exact `D50 px` `42.82 == 42.82` and `15.05 == 15.05`) |

### 3.3 Visual Overlay Inspection

1. [sem_hc1_holdout_morphology.png](../../../../implementation/evidence/phase-66/overlays/sem_hc1_holdout_morphology.png) (`HC1-05n`, `GT=149`, `Pred=88`, `F1@0.5=0.380`, `UnionIoU=0.382`): Confirms clean bounding of discrete bright SEM spheres while visibly showing CLAHE/Otsu internal splitting of shadowed spheres into crescent + specular sub-regions.
2. [optical_mahli_grains_morphology.png](../../../../implementation/evidence/phase-66/overlays/optical_mahli_grains_morphology.png) (`1091_Devon`, `GT_ROIs=367`, `Pred=878`, `F1@0.5=0.024` best): Confirms unsupervised Otsu fires heavily on rock-matrix micro-shadows rather than human-traced mineral grain perimeters.
3. [brightfield_dark_on_light_synthetic.png](../../../../implementation/evidence/phase-66/overlays/brightfield_dark_on_light_synthetic.png) (`GT=8`, `Pred=8`, `dark_on_bright`, `calibrated_um`, `D50=21.4um`): Confirms tight pixel-accurate orange bounding boxes aligned with all 8 green synthetic dark-on-light features.

Full operational context is summarized in [PHASE_66_COMPLETION_REPORT.md](../../../../implementation/evidence/phase-66/PHASE_66_COMPLETION_REPORT.md).
