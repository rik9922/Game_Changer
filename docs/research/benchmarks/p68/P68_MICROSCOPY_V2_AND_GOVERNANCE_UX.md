# Phase 68 — Microscopy `v0.2.0` Shading-Resistant Morphology, Multi-Version Pinning & Live Stage-Micrometer Controls

**Status:** `READY_FOR_REVIEW`  
**Benchmark Driver:** [run_p68_microscopy_v2_benchmark.py](../../../../scripts/benchmarks/run_p68_microscopy_v2_benchmark.py)  
**Machine Evidence:** [p68_microscopy_v2_benchmark.json](../../../../implementation/evidence/phase-68/p68_microscopy_v2_benchmark.json)  
**Immutable Manifest:** [pack.json](../../../../task-packs/microscopy-materials-morphology/versions/0.2.0/pack.json) (`v0.1.0` preserved untouched for rollback)

---

## 1. Evidence & Honesty Classification

- **Tier 0 Engineering Verification:** Synthetic radial-vignetted brightfield (`245` center → `145` corners, `8` dark circles) with verified vs unverified `stage_micrometer_um_per_px` calibration gating, blur/dark quality-gate abstention (`100%`), and live/batch `v0.2.0` parity (`0` mismatches).
- **Tier 1 Public Benchmarks (`CC BY 4.0`):**
  - **Zenodo SEM `HC2` (`n=11`)** — irregular textured particles with dark background.
  - **Zenodo SEM `HC1` Holdout (`n=3`)** — densely packed smooth spheres (`HC1-02n`, `HC1-04n`, `HC1-05n`).
  - **Zenodo Optical MAHLI (`n=8`)** — natural multi-hue packed sand grains (out-of-envelope stress test).
- **Explicit Exclusions (`BLOCKED_BY_EXTERNAL_INPUT` / `DEFERRED` / `NOT TESTED`):** Tier 2 physical lab/factory specimens (`P63-B`) remain `BLOCKED_BY_EXTERNAL_INPUT`; `15`/`30`-minute extended continuous soaks remain `NOT TESTED`; Agriculture (`2.70`) and Civil Engineering (`2.49`) domains remain `DEFERRED`. Strictly non-clinical materials morphology only.

---

## 2. Algorithm Changes (`opencv-microscopy-morphology-0.2`)

Implemented in [microscopy_morphology_v2.py](../../../../services/vision_worker/microscopy_morphology_v2.py) (`SEGMENTATION_MODE = "shading_resistant_v2"`) without modifying [microscopy_morphology.py](../../../../services/vision_worker/microscopy_morphology.py) (`v0.1.0`):

1. **Background Illumination Flattening (`flatten_illumination`):** Subtracts morphological-opening background estimate (additive `illumination_flatten` parameter) to suppress radial brightfield vignetting and uneven illumination.
2. **Dynamic-Range-Aware CLAHE Gating:** Applies CLAHE only when image dynamic range is low (`dyn_range < 110.0`), preventing noise and micro-texture amplification on high-contrast micrographs.
3. **Enclosed Hole Filling (`_fill_enclosed_holes`):** Reconstructs solid particle silhouettes so textured SEM surfaces are bounded as whole grains rather than shattered fragments (additive `fill_internal_holes` parameter).
4. **Scale-Aware Minimum Area (`auto_min_area`):** Sets minimum region area proportionally to frame resolution (`max(20, min(600, round(W * H * 0.00008)))`).
5. **ROI-Sliced Watershed & Adaptive Peak Smoothing:** Preserves `P67`'s fast ROI-sliced marker indexing and adaptive peak smoothing (`smooth_scale=0.14`, `valley_ratio=0.72`, `min_sep_factor=0.80`).
6. **Strict Calibration Gating:** Retains `stage_micrometer_verified: true` enforcement (`calibrated_um` vs refused `pixel` with `calibration_refused:unverified_stage_micrometer`).

---

## 3. Quantitative `v0.1.0` vs `v0.2.0` Comparison

### 3.1 Summary Table

| Track (`n`) | Metric | `v0.1.0` | `v0.2.0` | Delta / Reading |
| --- | --- | ---: | ---: | --- |
| **SEM `HC2` (`n=11`)** | Count MAE (Signed Bias) | `614.0` (`+614.0`) | **`20.0`** (`+19.455`) | **30.7× reduction** |
| SEM `HC2` (`n=11`) | Count Mean Rel. Error | `6.2321` | **`0.1943`** | 32.1× lower |
| SEM `HC2` (`n=11`) | Det Precision / Recall (`IoU≥0.5`) | `0.0424` / `0.2924` | **`0.4647` / `0.555`** | Both strongly higher |
| SEM `HC2` (`n=11`) | **Det F1 (`IoU≥0.5`)** [95% CI] | `0.0738` [`0.0563`, `0.0887`] | **`0.5047`** [`0.4181`, `0.5612`] | **6.8× gain** |
| SEM `HC2` (`n=11`) | Mean FP / Missed per image | `685.64` / `71.64` | **`62.91` / `43.45`** | 10.9× fewer FPs |
| SEM `HC2` (`n=11`) | Union IoU / Dice | `0.3065` / `0.4596` | **`0.5179` / `0.6595`** | `+0.2114` IoU |
| SEM `HC2` (`n=11`) | Cold / Warm `p50` / `p95` (ms) | `114.4` / `112.206` / `153.171` | `115.02` / **`106.46`** / **`120.007`** | Faster warm tail |
| SEM `HC2` (`n=11`) | Median Pred `D50` (px) | `11.56` | `30.41` | Whole-grain scale |
| **SEM `HC1` Holdout (`n=3`)** | Count MAE (Signed Bias) | **`56.333`** (`-33.0`) | `249.333` (`-249.333`) | Trade-off on dense `HC1-02n` |
| SEM `HC1` Holdout (`n=3`) | Det Precision / Recall (`IoU≥0.5`) | `0.2425` / **`0.1721`** | **`0.3384`** / `0.1129` | Higher precision, lower recall |
| SEM `HC1` Holdout (`n=3`) | **Det F1 (`IoU≥0.5`)** [95% CI] | **`0.1979`** [`0.0792`, `0.3797`] | `0.1534` [`0.0507`, `0.2575`] | **-0.0445 trade-off** |
| SEM `HC1` Holdout (`n=3`) | Mean FP / Missed per image | `237.33` / **`270.33`** | **`45.67`** / `295.0` | 5.2× fewer FPs |
| SEM `HC1` Holdout (`n=3`) | Union IoU / Dice | `0.1947` / `0.3052` | **`0.2188` / `0.3459`** | Higher union overlap |
| SEM `HC1` Holdout (`n=3`) | Cold / Warm `p50` / `p95` (ms) | `717.56` / `150.495` / `198.955` | **`146.47`** / **`103.103`** / **`105.996`** | **4.9× faster cold** |
| **Optical MAHLI (`n=8`)** | Count MAE (Signed Bias) | `549.125` (`+549.125`) | **`174.375`** (`-174.375`) | 3.1× lower MAE |
| Optical MAHLI (`n=8`) | Det Precision / Recall / F1 | `0.0052` / `0.0132` / `0.0074` | **`0.0129`** / `0.0072` / **`0.0088`** | Still out-of-envelope |
| Optical MAHLI (`n=8`) | Mean FP / Missed per image | `874.25` / `325.12` | **`152.62`** / `327.0` | 5.7× fewer FPs |
| Optical MAHLI (`n=8`) | Cold / Warm `p50` / `p95` (ms) | `161.39` / `167.134` / `323.662` | **`130.58`** / **`124.909`** / **`146.312`** | 2.2× lower `p95` |
| **Vignetted Brightfield (Tier 0)** | Pred Count / `TP` / `FP` / `FN` | `9` / `5` / `4` / `3` | **`8` / `8` / `0` / `0`** | Vignette FPs eliminated |
| Vignetted Brightfield (Tier 0) | **Det F1 (`IoU≥0.5`)** | `0.5882` | **`1.0`** | Exact recovery (`d50_um: 19.447`) |

### 3.2 Per-Image SEM `HC1` Holdout Breakdown (Honest Trade-Off)

| Image | `GT` | `v0.1.0` Pred / FP / FN / F1 / IoU | `v0.2.0` Pred / FP / FN / F1 / IoU |
| --- | ---: | --- | --- |
| `HC1-02n` | `630` | `557` / `477` / `550` / `0.1348` / `0.0639` | `41` / `24` / `613` / `0.0507` / `0.0723` |
| `HC1-04n` | `172` | `207` / `192` / `157` / `0.0792` / `0.1378` | `78` / `59` / `153` / **`0.152`** / **`0.2655`** |
| `HC1-05n` | `149` | `88` / `43` / `104` / **`0.3797`** / **`0.3824`** | `84` / `54` / `119` / `0.2575` / `0.3187` |

**Interpretation & Rollback Guidance:**
- On **sparse/moderate textured micrographs (`HC2`)** and **uneven/vignetted brightfield** images, `v0.2.0` is substantially stronger (`HC2` `Det F1` `0.0738 → 0.5047`, Count MAE `614.0 → 20.0`, vignetted brightfield `0.5882 → 1.0`). It also cuts `HC1-04n` false positives by `3.3×` (`192 → 59`) while nearly doubling both `F1` and `Union IoU` on `HC1-04n`.
- On **ultra-dense touching spheres (`HC1-02n`, `630` packed domes with minimal dark background)**, morphological background opening plus resolution-scaled `auto_min_area` under-segments packed foreground (`41` vs `630`), reducing `HC1` mean `Det F1` from `0.1979` to `0.1534`.
- On **natural multi-hue optical sand (`MAHLI`)**, both classical intensity-polarity versions remain out-of-envelope (`F1 < 0.01`); `v0.2.0` cuts over-segmentation FPs `5.7×` (`874.25 → 152.62`) and `p95` latency `2.2×`, but dedicated color/texture segmentation is required for packed optical grains.
- Because `microscopy-materials-morphology@0.1.0` remains immutable and selectable via the new PWA version-pinning dropdowns, operators inspecting ultra-dense touching spheres (`HC1-02n`-like scenes) can pin `@0.1.0` directly from the Batch Queue or Live Studio UI without backend changes.

---

## 4. Visually Inspected Overlays

1. **SEM `HC2-57n`** ([sem_hc2_v1_vs_v2_morphology.png](../../../../implementation/evidence/phase-68/overlays/sem_hc2_v1_vs_v2_morphology.png)): `v0.1.0` shatters textured grains into `928` micro-boxes (`GT=142`, `F1=0.051`, `IoU=0.297`); `v0.2.0` produces `164` cohesive whole-particle boxes (`GT=142`, `F1=0.569`, `IoU=0.646`).
2. **SEM `HC1-05n` Holdout** ([sem_hc1_holdout_v1_vs_v2_morphology.png](../../../../implementation/evidence/phase-68/overlays/sem_hc1_holdout_v1_vs_v2_morphology.png)): `v0.1.0` (`P=88`, `GT=149`, `F1=0.380`, `IoU=0.382`) slightly outperforms `v0.2.0` (`P=84`, `GT=149`, `F1=0.258`, `IoU=0.319`) on tightly touching smooth domes, where illumination flattening introduces minor internal box splits.
3. **Vignetted Brightfield (Tier 0)** ([vignetted_brightfield_v1_vs_v2.png](../../../../implementation/evidence/phase-68/overlays/vignetted_brightfield_v1_vs_v2.png)): `v0.1.0` emits large false-positive boxes over the dark vignette corners (`Pred=9/8`, `F1=0.588`); `v0.2.0` removes all corner artifacts and accurately localizes `8/8` circles (`F1=1.000`, `calibrated_um`).

---

## 5. Verification Gates & Process Footprint

- `blur_abstained`: `true` · `dark_abstained`: `true` · `abstention_rate`: `1.0`
- `live_batch_parity_v2`: `true` · `live_batch_mismatch_count`: `0`
- Unverified micrometer refusal: `coordinate_space = "pixel"`, `quality_flags = ["calibration_refused:unverified_stage_micrometer"]`
- Benchmark driver process peak RSS (includes Matplotlib overlay rendering and full-resolution MAHLI decoding in a single process): `2721.27 MiB` (as reported by `get_process_rss_mb()`).

Full implementation inventory, Part A review/export fixes, and test results are recorded in [PHASE_68_COMPLETION_REPORT.md](../../../../implementation/evidence/phase-68/PHASE_68_COMPLETION_REPORT.md).
