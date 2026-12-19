# P62 Normal-Sample False Positive & Visual Failure Analysis

All failure modes below were observed directly from the held-out VisA benchmark metrics in [`p62_visa_benchmark_results.json`](../../../../implementation/evidence/phase-62/p62_visa_benchmark_results.json) and visual inspection of the four comparison overlays in [`implementation/evidence/phase-62/overlays/`](../../../../implementation/evidence/phase-62/overlays/).

---

## 1. Visual Overlay Inspection Summary

| Overlay Panel | What Visual Inspection Observed | Root Cause |
|---|---|---|
| [`capsules_anomaly_comparison.png`](../../../../implementation/evidence/phase-62/overlays/capsules_anomaly_comparison.png) | GT mask (`mask > 0`, `26,786` px) highlights one amber/discolored bubble capsule in upper-mid left. M1 Classical Lab+Tex boxed 4 small specular glare/shadow regions on neighboring green capsules while largely missing the interior of the uniformly discolored orange capsule; M3 showed faint global heatmap activation around bright highlights. | Local `21×21` Gaussian subtraction suppresses uniform whole-capsule color shifts when interior gradients are low, whereas high-frequency white specular highlights on curved gel capsules dominate `z_lab` and `z_tex`. |
| [`candle_anomaly_comparison.png`](../../../../implementation/evidence/phase-62/overlays/candle_anomaly_comparison.png) | GT mask (`mask > 0`, `5,799` px) isolates an extra melted wax lobe on the bottom-right candle. M1 Classical boxed high-contrast circular candle rims and wicks across 3 normal candles; M3 localized stronger response near the upper-right/outer candle edge variation (`0.8580` overall category AUROC). | Without foreground object subtraction or normal-reference subtraction, strong geometric contours (candle rims, wicks) generate large local Laplacian and brightness gradients even on normal candles (`candle` M1 image AUROC = `0.4965`). |
| [`normal_false_positive_case.png`](../../../../implementation/evidence/phase-62/overlays/normal_false_positive_case.png) | Hard normal VisA capsule tray (`0` GT defect px, M1 score `91.31`). M1 emitted 4 bounding boxes tightly aligned with glossy specular reflection strips and touching capsule shadow boundaries. | Specular reflection (`L*` peak) vs dark textured matte cloth (`mad_lab`) produces extreme local `z`-scores on translucent shiny capsules. |
| [`quality_failure_abstention_case.png`](../../../../implementation/evidence/phase-62/overlays/quality_failure_abstention_case.png) | Synthetically blurred capsule tray cleanly labeled `ABSTAINED: fail (NOT defect)` (`0` defect candidates, `CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT`). | `classify_quality_vs_defect_separation` catches `SEVERE_BLUR` / `laplacian_var < 20.0` before anomaly scoring runs. |

---

## 2. Normal-Sample False Positive Rate (FPR) Calibration Sweep

Operating a defect detector without `val_normal`-calibrated thresholds causes unacceptable false alarm rates on clean product benches:

| Category & Method | `val_f1_threshold` Test FPR | `val_normal_q95` Test FPR (Precision / Recall) | `val_normal_q99` Test FPR (Precision / Recall) |
|---|---:|---:|---:|
| `capsules` — M1 Classical | `0.7934` (`96/121` normal FPs) | `0.0909` (`0.3125` / `0.2500`) | `0.0661` (`0.2000` / `0.1000`) |
| `capsules` — M2 ONNX (`8×8`) | `0.2397` (`29/121` normal FPs) | **`0.0496`** (`0.5000` / `0.3000`) | `0.0248` (`0.0000` / `0.0000`) |
| `candle` — M1 Classical | `0.6850` (`137/200` normal FPs) | `0.0150` (`0.2500` / `0.0500`) | `0.0050` (`0.0000` / `0.0000`) |
| `candle` — M2 ONNX (`8×8`) | `0.0250` (`5/200` normal FPs) | `0.0200` (`0.4286` / `0.1500`) | `0.0050` (`0.6667` / `0.1000`) |
| `candle` — M3 Multiscale (`16×16`) | **`0.0050`** (`1/200` normal FP, Prec `0.875`) | **`0.0100`** (`0.8000` / `0.4000`, **F1 `0.5333`**) | **`0.0050`** (`0.8571` / `0.3000`) |

### Engineering Conclusions & Next-Cycle Improvements (`P63+`)
1. **Default to Normal-Quantile Operating Points + Human Review:** Thresholds calibrated on held-out `val_normal` (`q95`/`q99`) keep false alarms bounded (`0.5%`–`5%` for M2/M3) compared to naive local F1 sweeps on imbalanced industrial data (`68%`–`79%` FPR on M1).
2. **Specular Glare Suppression & Normal Reference Matching:** Zero-training `manufacturing-surface-inspection@0.1.0` behaves best when a matte non-specular bench setup is paired with an optional part-specific normal memory (`M2` ONNX for repeatable geometries like `candle`). Future accuracy gains on unaligned parts (`capsules`) require translation-invariant patch coreset memory (PatchCore-style compact NN bank) rather than fixed spatial grid coordinates.
