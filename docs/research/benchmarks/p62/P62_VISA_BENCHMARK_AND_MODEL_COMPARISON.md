# P62 Amazon VisA Benchmark & 4-Method Model Comparison

- **Benchmark Script:** [`scripts/benchmarks/run_p62_visa_manufacturing_benchmark.py`](../../../../scripts/benchmarks/run_p62_visa_manufacturing_benchmark.py)
- **Raw Metrics JSON:** [`p62_visa_benchmark_results.json`](../../../../implementation/evidence/phase-62/p62_visa_benchmark_results.json)
- **Dataset Card:** [`VISA_20220922.md`](../../datasets/DATASET_CARDS/VISA_20220922.md)
- **Subset Manifest:** [`amazon_visa_20220922_subset.sha256.json`](../../../../data/manifests/datasets/amazon_visa_20220922_subset.sha256.json)
- **Evidence Tier:** **Tier 1 (Public Benchmark)** — `Amazon Visual Anomaly (VisA)` (`CC BY 4.0`) complete extracted subset (`capsules` & `candle` only; `cashew` truncated inside cached `.tar.part` and excluded).

---

## 1. Dataset Protocol & Disjoint Splits (`seed=42`)

1. **Ground-Truth Mask Binarization Rule:** VisA PNG masks encode integer object/defect IDs (`candle`: `0..8`, `capsules`: `0..5`), **not** `0/255`. Every loader in `run_p62_visa_manufacturing_benchmark.py` and `training_det_seg.py` binarizes strictly with `(mask_gray > 0)` and asserts `sum(binary) > 0` for every anomaly sample (`0` empty masks).
2. **Disjoint Deterministic Splits (`60% / 20% / 20%` Normal & `60 / 20 / 20` Anomaly):**
   - **`capsules` (`602` Normal / `100` Anomaly):** `train_normal=361`, `val_normal=120`, `test_normal=121`; `train_anomaly=60` (supervised M4 train only), `val_anomaly=20`, `test_anomaly=20`.
   - **`candle` (`1,000` Normal / `100` Anomaly):** `train_normal=600`, `val_normal=200`, `test_normal=200`; `train_anomaly=60` (supervised M4 train only), `val_anomaly=20`, `test_anomaly=20`.
3. **Held-out Test Integrity:** All image-level, pixel-level, and normal-FPR metrics are evaluated exclusively on untouched `(test_normal + test_anomaly)`. M2/M3 see only `train_normal` during fit; M4 (`compact_unet_instance_seg_onnx`) trains only on disjoint `train_normal[:90] + train_anomaly`.

---

## 2. Four-Method Progression on Held-Out Test Splits

| Category | Method | Image AUROC | Image AUPRC | FPR@95%TPR | Test F1 (`val_f1`) | Test F1 (`val_q95`) | Test FPR (`val_q95`) | Pixel AUROC | Pixel AUPRC | Pixel Dice | CPU `ms/img` |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **`capsules`** | **M1** `classical_surface_anomaly_cv` | `0.7124` | **`0.3108`** | **`0.6942`** | `0.2941` | `0.2778` | `0.0909` | `0.6094` | `0.0089` | `0.0264` | `118.15` |
| **`capsules`** | **M2** `normal_patch_memory_anomaly_onnx` | **`0.7281`** | `0.3103` | `0.7438` | **`0.3667`** | **`0.3750`** | `0.0496` | `0.7177` | `0.0096` | `0.0202` | **`0.15`** |
| **`capsules`** | **M3** `multiscale_patch_memory_anomaly` | `0.5917` | `0.2232` | `0.8430` | `0.2278` | `0.1481` | `0.0413` | **`0.7660`** | `0.0187` | `0.0310` | `30.22` |
| **`capsules`** | **M4** `compact_unet_instance_seg_onnx` | `0.2975` | `0.1221` | `0.9917` | `0.1987` | `0.0800` | **`0.0331`** | `0.7406` | **`0.0422`** | **`0.0945`** | `2.13` |
| **`candle`** | **M1** `classical_surface_anomaly_cv` | `0.4965` | `0.1464` | `0.9500` | `0.1310` | `0.0833` | `0.0150` | `0.5465` | `0.0037` | `0.0116` | `99.39` |
| **`candle`** | **M2** `normal_patch_memory_anomaly_onnx` | `0.8422` | `0.4178` | `0.5700` | `0.4375` | `0.2222` | `0.0200` | `0.7282` | `0.0088` | `0.0085` | **`0.25`** |
| **`candle`** | **M3** `multiscale_patch_memory_anomaly` | **`0.8580`** | **`0.5867`** | **`0.4000`** | **`0.5000`** | **`0.5333`** | **`0.0100`** | `0.7464` | **`0.0159`** | `0.0210` | `53.37` |
| **`candle`** | **M4** `compact_unet_instance_seg_onnx` | `0.6082` | `0.1789` | `0.8600` | `0.1926` | `0.1500` | `0.0850` | **`0.8644`** | `0.0118` | **`0.0298`** | `4.50` |

### Key Empirical Findings
1. **Aligned vs Unaligned Layout Sensitivity:** On `candle` (fixed `2×2` object layout across frames), normal-only spatial patch memory excels (`M3` `0.8580` AUROC, `0.5867` AUPRC, `0.5333` F1 at `1.0%` normal FPR; `M2` ONNX `0.8422` AUROC in `0.25 ms/img`). On `capsules` (randomly scattered translucent green capsules), spatially fixed patch grids (`M3` `16×16`) degrade (`0.5917` AUROC) because capsule placement changes every shot, leaving coarse `M2` (`8×8`, `0.7281` AUROC) and local M1 (`0.7124` AUROC) stronger for global detection without a translation-invariant patch nearest-neighbor bank.
2. **Localization vs Image Detection Trade-off:** `M4` (`compact_unet_instance_seg_onnx`) achieved the highest test **Pixel AUROC** (`0.8644` on `candle`) and highest **Pixel Dice** (`0.0945` on `capsules`, `0.0298` on `candle`), yet poor image-level `max` probability ranking because background noise spikes push uncalibrated per-pixel logits up on normal frames.
3. **ONNX Runtime Parity:** Verified exact CPU ORT inference match on `M2` (`relative diff < 1e-4`, accounting for `float32` ULP on large `z^2` maps) and `M4` (`< 1e-3`).

---

## 3. Capture-Quality Separation & Live/Batch Parity

| Check | `capsules` Result | `candle` Result | Evidence |
|---|---|---|---|
| **Quality Failure Abstention** (severe blur + underexposure derived from real VisA normal frames) | `10 / 10` (`100%`) `CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT`, `0` defect candidates | `10 / 10` (`100%`) `CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT`, `0` defect candidates | [`quality_failure_abstention_case.png`](../../../../implementation/evidence/phase-62/overlays/quality_failure_abstention_case.png) |
| **Live (`LiveInferenceEngine`) vs Batch (`OpenCvSurfaceAnomalyAdapter`) Parity** | `10 / 10` (`0` mismatches in score, candidate count, or quality verdict) | `10 / 10` (`0` mismatches in score, candidate count, or quality verdict) | `p62_visa_benchmark_results.json` |
