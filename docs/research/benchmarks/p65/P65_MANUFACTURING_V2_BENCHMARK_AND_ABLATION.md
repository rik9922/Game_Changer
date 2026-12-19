# P65 Manufacturing Surface Inspection `v0.2.0` Benchmark & Ablation Report

- **Task Pack Upgrade:** [`manufacturing-surface-inspection@0.2.0`](../../../../task-packs/manufacturing-surface-inspection/versions/0.2.0/pack.json) (`opencv_surface_coreset_v2`, [`manufacturing_inspection_v2.py`](../../../../services/vision_worker/manufacturing_inspection_v2.py))
- **Immutable Rollback Preserved:** [`manufacturing-surface-inspection@0.1.0`](../../../../task-packs/manufacturing-surface-inspection/pack.json) (`opencv_surface_anomaly`) remains byte-for-byte unchanged and selectable on demand
- **Benchmark Script & Raw Metrics:** [`run_p65_manufacturing_v2_benchmark.py`](../../../../scripts/benchmarks/run_p65_manufacturing_v2_benchmark.py) -> [`p65_visa_v2_comparison.json`](../../../../implementation/evidence/phase-65/p65_visa_v2_comparison.json) (`163.36 s`, `seed=42`, exact `P62` held-out splits, strict `(mask_gray > 0)` binarization)
- **Evidence Tier:** **Tier 1 (Public Benchmark)** on `Amazon VisA` (`CC BY 4.0` `capsules` & `candle` only; **NOT factory-qualified**)

---

## 1. Apples-to-Apples VisA Held-Out Test Comparison (`v0.1.0` vs `v0.2.0`)

| Category | Version / Variant | Image AUROC | Image AUPRC | Test F1 (`val_f1`) | Test F1 (`val_q95`) | Test FPR (`val_q95`) | Test FPR (`val_q99`) | Pixel AUROC | Pixel AUPRC | Pixel Dice | CPU `ms/img` |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **`capsules`** | `v0.1.0` `classical_surface_cv` | `0.7124` | `0.3108` | `0.2941` | `0.2778` | `0.0909` | `0.0661` | `0.6094` | `0.0089` | `0.0264` | `107.74` |
| **`capsules`** | `v0.2.0` `glare_suppressed_chroma_cv` | `0.7207` | `0.3476` | **`0.4286`** | `0.3529` | `0.0661` | `0.0083` | `0.7779` | `0.0169` | `0.0400` | `77.60` |
| **`capsules`** | `v0.2.0` `patch_coreset_ti` (`K=256`) | `0.6946` | `0.3206` | `0.2353` | `0.2667` | `0.0496` | **`0.0000`** | **`0.8272`** | **`0.0786`** | **`0.1375`** | **`16.38`** |
| **`capsules`** | `v0.2.0` `hybrid_coreset_chroma` | **`0.7492`** | **`0.4309`** | `0.3704` | **`0.4000`** | **`0.0331`** | `0.0165` | `0.8246` | `0.0272` | `0.0535` | `93.98` |
| **`candle`** | `v0.1.0` `classical_surface_cv` | `0.4965` | **`0.1464`** | `0.1310` | **`0.0833`** | **`0.0150`** | **`0.0050`** | `0.5465` | `0.0037` | `0.0116` | `95.02` |
| **`candle`** | `v0.2.0` `glare_suppressed_chroma_cv` | `0.1953` | `0.0559` | `0.1193` | `0.0000` | `0.0400` | `0.0150` | `0.5539` | `0.0032` | `0.0094` | `80.37` |
| **`candle`** | `v0.2_0` `patch_coreset_ti` (`K=256`) | **`0.5640`** | `0.1041` | **`0.1880`** | `0.0000` | `0.0700` | `0.0350` | **`0.7449`** | **`0.0150`** | **`0.0580`** | **`11.13`** |
| **`candle`** | `v0.2.0` `hybrid_coreset_chroma` | `0.3260` | `0.0678` | `0.0465` | `0.0000` | `0.0600` | `0.0350` | `0.7029` | `0.0062` | `0.0196` | `91.50` |

---

## 2. Visual Overlay Inspection & Honest Ablation Conclusions

All four comparison overlays under `implementation/evidence/phase-65/overlays/` were inspected directly:
1. **[`glare_suppression_comparison.png`](../../../../implementation/evidence/phase-65/overlays/glare_suppression_comparison.png):** Cyan `compute_specular_glare_mask()` isolates compact bright reflection spots on curved glossy capsules cleanly without masking diffuse part surfaces, cutting zero-ref `capsules` `q99` normal FPR **`8×` (`0.0661 -> 0.0083`)** and improving `val_f1` F1 **`0.2941 -> 0.4286`**.
2. **[`capsules_v1_vs_v2_anomaly.png`](../../../../implementation/evidence/phase-65/overlays/capsules_v1_vs_v2_anomaly.png) & [`capsules_v1_vs_v2_hard_normal.png`](../../../../implementation/evidence/phase-65/overlays/capsules_v1_vs_v2_hard_normal.png):** Translation-invariant `16×16` coreset highlights the amber discolored capsule (`26,786` GT px) cleanly (**Pixel Dice `0.0264 -> 0.1375` (`5.2×`)**, **Pixel AUPRC `0.0089 -> 0.0786` (`8.8×`)**, **Pixel AUROC `0.6094 -> 0.8272`**), and `hybrid_coreset_chroma` reaches **`0.7492` AUROC / `0.4309` AUPRC / `0.0331` FPR @ `q95`** (best overall on unaligned glossy `capsules` across `P62`+`P65`).
3. **[`candle_v1_vs_v2_anomaly.png`](../../../../implementation/evidence/phase-65/overlays/candle_v1_vs_v2_anomaly.png) — Honest Trade-off Disclosure:** While `v0_2_0_patch_coreset_ti` lifted `candle` **Pixel AUROC `0.5465 -> 0.7449`** and **Pixel Dice `0.0116 -> 0.0580` (`5.0×`)**, chromaticity outlier weighting (`0.1953` AUROC) and location-invariant matching (`0.5640`) underperform `P62`'s spatially anchored `M3` (`0.8580` AUROC) on repeatable fixed `2×2` monochrome wax layouts. Retaining both `0.1.0` and spatially anchored normal memory alongside `0.2.0` gives practitioners the right inductive bias per layout.

---

## 3. Capture-Quality Abstention & Live/Batch Parity

- **Quality Separation (`blur` & `dark` derived from real VisA normal frames):** `10 / 10` (`100%`) `capsules` and `10 / 10` (`100%`) `candle` abstained cleanly as `CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT` with `0` defect candidates emitted.
- **Live (`LiveInferenceEngine`, `0.2.0`) vs Batch (`OpenCvSurfaceCoresetV2Adapter`, `0.2.0`):** `10 / 10` (`capsules`) and `10 / 10` (`candle`) exact parity (`0` mismatches across `anomaly_score`, `defect_candidate_count`, and `capture_quality_verdict`).
