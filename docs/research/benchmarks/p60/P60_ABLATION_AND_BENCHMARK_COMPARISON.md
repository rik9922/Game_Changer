# `P60` Ablation & Before/After Benchmark Comparison

- **Raw Metrics:** [`p60_experiment_register.json`](../../../../implementation/evidence/phase-60/p60_experiment_register.json) & [`p60_ablation_comparison.csv`](../../../../implementation/evidence/phase-60/p60_ablation_comparison.csv)
- **Baseline Reference:** [`p59_baseline_metrics.json`](../../../../implementation/evidence/phase-59/p59_baseline_metrics.json)
- **Scientific Integrity Guard:** Tier 0 synthetic verification, Tier 1 public validation (`HC2`), Tier 1 untouched public holdout (`HC1`), and Tier 2 physical qualification (`BLOCKED_BY_EXTERNAL_INPUT`) are reported strictly separately.

---

## 1. Tier 1 Public Benchmark — `EXP-P60-01` & `EXP-P60-04` (`zenodo_sem_particles_23498332`)

### 1A. `HC2` Validation Stub (`n = 11` SEM micrographs, `44..142` particles)

| Variant | Evidence Tier / Split | Abstention Rate | Count MAE | Count RMSE | Count Signed Bias | Det Precision@0.5 `[95% CI]` | Det Recall@0.5 `[95% CI]` | Det F1@0.5 `[95% CI]` | Union Mask IoU `[95% CI]` | Union Dice | Warm p95 (ms) | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `v1_border_lab_baseline` *(P59 code)* | Tier 1 (`HC2` Val) | `0.0%` (`0/11`) | `690.273` | `722.380` | `+690.273` | `0.0209` `[0.0136, 0.0286]` | `0.0428` `[0.0289, 0.0573]` | **`0.0279`** `[0.0184, 0.0380]` | `0.0900` `[0.0681, 0.1104]` | `0.1629` | `167.73` *(P59: `11,856.5`)* | Baseline |
| `v2_adaptive_bimodal_default` (`min_area=25`) | Tier 1 (`HC2` Val) | `0.0%` (`0/11`) | `394.364` | `411.569` | `+394.364` | `0.0727` `[0.0536, 0.0868]` | `0.1384` `[0.1003, 0.1690]` | **`0.0949`** (`3.4×`) | `0.2027` `[0.1526, 0.2416]` | `0.3302` | **`124.80`** | Candidate |
| **`v2_adaptive_bimodal_minarea150`** | Tier 1 (`HC2` Val) | `0.0%` (`0/11`) | **`216.636`** | **`229.437`** | **`+216.636`** | `0.1323` `[0.1000, 0.1546]` | `0.2512` `[0.1886, 0.3021]` | **`0.1725`** (**`6.2×`**) | **`0.2938`** (`3.3×`) | **`0.4425`** | **`129.20`** | **`ACCEPTED_CANDIDATE`** |

### 1B. Untouched `HC1` Holdout Stub (`n = 3` SEM micrographs, `149..630` particles — Zero Threshold Tuning)

| Variant | Evidence Tier / Split | Abstention Rate | Count MAE | Count Signed Bias | Det F1@0.5 `[95% CI]` | Union Mask IoU `[95% CI]` | Union Dice | `HC1-05n` Single-Image F1 / Union IoU | Warm p95 (ms) | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| `v1_border_lab_baseline` *(P59 code)* | Tier 1 (`HC1` Holdout) | `66.7%` (`2/3`) | `270.000` | `-264.667` | **`0.0523`** `[0.0000, 0.1569]` | `0.0863` `[0.0000, 0.2590]` | `0.1372` | `0.1569` / `0.2590` | `165.46` | Baseline |
| `v2_adaptive_bimodal_default` (`min_area=25`) | Tier 1 (`HC1` Holdout) | `33.3%` (`1/3`) | **`250.667`** | `-250.667` | `0.1581` (**`3.0×`**) | **`0.2006`** | **`0.2959`** | `0.4329` / `0.4432` | **`132.02`** | **`ACCEPTED_CANDIDATE`** |
| `v2_adaptive_bimodal_minarea150` | Tier 1 (`HC1` Holdout) | `33.3%` (`1/3`) | `253.667` | `-253.667` | **`0.1598`** (**`3.1×`**) | `0.2005` | `0.2959` | **`0.4367` / `0.4431`** (`Dice 0.6141`) | `134.00` | **`ACCEPTED_CANDIDATE`** |
| `compact_unet_instance_seg_onnx` (`EXP-P60-04`, 128×128) | Tier 1 (`HC1` Holdout) | `0.0%` (`0/3`) | `231.000` | `-231.000` | **`0.0170`** (`Pix F1=0.1619`) | `0.0000` (inst `@0.5`) | — | `0.0076` | `2,621.23` | **`REJECTED_CANDIDATE`** |

### 1C. `Track A2` MAHLI Outcrop Runtime & Guardrail Check (`n = 8` images, `1584×1184`)

| Variant | Abstained (`8` dense rock faces) | Mean Pred Count | Warm p95 (ms) vs P59 (`30,227.86 ms`) |
|---|---|---|---|
| `v1_border_lab_baseline` *(w/ P60 vectorization)* | `2/8` | `2,038.1` | `340.72` (**`88.7×` faster**) |
| `v2_adaptive_bimodal_default` | `7/8` | `116.6` | **`166.48`** (**`181.6×` faster**) |
| `v2_adaptive_bimodal_minarea150` | `7/8` | `76.9` | **`165.26`** (**`182.9×` faster**) |

**Visual Overlays:**
- [`exp01_hc2_val_before_after.png`](../../../../implementation/evidence/phase-60/overlays/exp01_hc2_val_before_after.png) — `HC2-57n`: `v1 Baseline` (`F1=0.006, IoU=0.045, Pred=1,375`) vs `v2+Area150` (`F1=0.129, IoU=0.213, Pred=559`).
- [`exp01_hc1_holdout_before_after.png`](../../../../implementation/evidence/phase-60/overlays/exp01_hc1_holdout_before_after.png) — Untouched `HC1-05n`: `v1 Baseline` (`F1=0.157, IoU=0.259, Pred=157`) vs `v2+Area150` (`F1=0.437, IoU=0.443, Pred=80`).
- [`exp04_hc1_unet_vs_classical.png`](../../../../implementation/evidence/phase-60/overlays/exp04_hc1_unet_vs_classical.png) — Side-by-side justification for rejecting `EXP-P60-04` (`128×128` U-Net `F1=0.008` vs `v2` `F1=0.437`).

---

## 2. Tier 0 Engineering Verification — `EXP-P60-02` (`compact_grid_detector_onnx`)

| Model Version | Epochs / LR | Precision | Recall | Test F1@0.5 | AP50 | mAP@50:95 | TP / FP / FN | Count MAE | Warm p95 (ms) | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| `P59 Baseline` | `6` / `0.08` | `0.0345` | `0.50` | `0.0645` | `0.0179` | `0.0081` | `2 / 56 / 2` | `27.0` | `3.0812` | Baseline |
| `P60 Focal+Peak (6 ep)` | `6` / `0.02` | `0.5000` | `0.50` | `0.5000` (`7.8×`) | `0.2500` (`14×`) | `0.0875` | `2 / 2 / 2` | **`0.0`** | `0.2985` | Candidate |
| **`P60 Focal+Peak (12 ep)`** | `12` / `0.02` | **`0.7500`** | **`0.75`** | **`0.7500`** (**`11.6×`**) | **`0.7500`** (**`42×`**) | **`0.2750`** (**`34×`**) | **`3 / 1 / 1`** | **`0.0`** | **`0.2911`** | **`ACCEPTED_CANDIDATE`** |

*(Visual evidence: [`exp02_detector_tier0_after.png`](../../../../implementation/evidence/phase-60/overlays/exp02_detector_tier0_after.png). Zero CoreML fallback regressions: `CPUExecutionProvider` selected deterministically after `coreml_parity_failed=0.002596`.)*

---

## 3. Tier 1 Public Benchmark — `EXP-P60-03` (`Quality Gate Sharpness` on `40` Real Public Images)

| Condition (`n = 40` real public images) | Median Raw `laplacian_var` | Median `denoised_laplacian_var` | Median `sharpness_to_noise_ratio` | Noise Inflation Ratio (`camera_noise / clean`) |
|---|---|---|---|---|
| `clean` | `952.60` | `130.47` | `15.8122` | `1.000×` |
| `camera_noise` (Gaussian $\sigma=18$) | `2,180.21` | `151.57` | `2.1543` | **Raw `2.289×` -> Denoised `1.162×`** (`-87.4%` noise excess) |
| `defocus_blur` (`5×5`, $\sigma=1.2$) | `42.88` | `25.10` | `25.0967` | Defocus stays cleanly below clean (`25.10` vs `130.47`) |
| `distance_scale` (`0.5×`) | `76.93` | `37.77` | `37.7735` | Cleanly preserves downscale softness signal |

---

## 4. Honest Summary of Outcomes

- **`particle-inspection` (`adaptive_bimodal_v2` + vectorization):** `3.1×` better `Det F1` and `2.3×` better `Union IoU` on untouched `HC1`, `6.2×` `Det F1` with `min_particle_area_px=150` on `HC2`, and `~70×–180×` speedup (`<170 ms` p95).
- **`compact_grid_detector_onnx` (CenterNet Gaussian-relaxed focal loss + 3×3 peak filter):** `42×` higher `AP50` (`0.0179 -> 0.7500`) and `56×` fewer FPs (`56 -> 1`) on Tier 0 synthetic verification.
- **`quality_restoration`:** Cuts Gaussian noise sharpness inflation from `2.289×` to `1.162×`.
- **`compact_unet_instance_seg_onnx` on `2048×1536` SEM (`EXP-P60-04`):** Honestly **`REJECTED_CANDIDATE`** (`F1=0.017`, `2.62 s` vs classical `F1=0.1598`, `134 ms`).
- **Tier 2 Physical Qualification:** Still `BLOCKED_BY_EXTERNAL_INPUT` (no physical samples).
