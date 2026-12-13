# P37 Research & Engineering Design — Anomaly Detection, Quality Inspection & Regression (`§6.7`)

## 1. Normal-Only Anomaly Detection Research (`§6.7.1`)

Evaluated unsupervised/normal-only visual anomaly algorithms for M5 (16 GB unified memory) and CPU-only CI runners:

| Candidate Method / Library | Licence | Input & Representation | Spatial Map + Image Score | Memory / Latency | Offline & Export Fit | Decision |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`normal_patch_memory_anomaly_onnx` (`64x64` -> `8x8` Spatial Patch Memory)** | Project-owned (NumPy + OpenCV + ONNX Runtime) | `(1, 3, 64, 64)` unit RGB pooled to `(8, 8)` patches compared against train-normal prototype mean & regularized variance | Outputs `(1, 1, 8, 8)` standardized Mahalanobis-diagonal L2 patch map + top-k/max image score & PNG overlay | `< 75 MB` RSS, `< 1 ms` CPU inference | Native opset-13 ONNX (`AveragePool -> Sub -> Mul -> Div -> ReduceSum`), zero external weights | **Selected (Default P37 Anomaly Baseline)** |
| **`anomalib` (PatchCore / PaDiM with `timm` WideResNet50)** | `Apache-2.0` | Deep ImageNet intermediate feature maps + FAISS/coreset memory bank | Pixel heatmap + image score | `~1.5–3 GB` RAM; heavy `torch`/`timm`/`lightning` deps + downloaded weights | Optional future `[train]` plugin only; violates zero-auto-download & slim CI footprint if mandatory | **Deferred / Optional only** |
| **Vanilla Reconstruction Autoencoder** | `MIT`/`BSD` | Dense encoder-decoder reconstructing normal images | L2 reconstruction residual (prone to reconstructing simple defects as well) | Higher training cost | Less predictable thresholding on tiny normal sets | **Not selected** |

- **Scientific Safeguards (`§6.7.4`–`§6.7.5`):**
  - Training split MUST contain normal samples only (`training_assumptions: "normal_only_train_split"`).
  - Decision threshold and uncertainty abstention band are calibrated strictly on `val` split (`val` quantile or `val` normal/anomalous optimal F1), never tuned on `test`.

## 2. Capture-Quality vs Product-Defect Separation (`§6.7.2`)

To guarantee blurred or poorly exposed frames are **never confused with product defects or anomalies**, anomaly, defect, and regression predictions evaluate [`evaluate_bgr_quality_gate`](../../services/vision_worker/quality_restoration.py) on every input:

| Condition | Quality Gate Category | Inference Behaviour |
| :--- | :--- | :--- |
| Severe blur (`BLUR_FAIL`), severe under/overexposure (`UNDEREXPOSED_FAIL` / `OVEREXPOSED_FAIL`), or low resolution | `capture_quality_failure_not_product_defect` | Refuses defect/anomaly claim (`status = "insufficient_evidence"`, explicit abstention reason distinguishing capture failure from product defect) |
| Minor blur/lighting warning (`verdict == "warn"`) | `capture_quality_caution` | Runs model with explicit `capture_quality_warn` quality flag and human-review warning |
| Clean capture (`verdict == "pass"`) | `capture_quality_ok` | Runs calibrated inference with range/confidence abstention checks |

## 3. Continuous Visual Regression (`§6.7.3`)

- **`compact_visual_regressor_onnx`:** `(1, 3, 64, 64)` `Conv2D(3 -> C, 3x3 stride 2, pad 1) -> ReLU -> GAP -> Linear(C -> 1)` trained with Huber/MSE loss on **independent numeric ground truth** (`target_value`, `target_variable`, `target_unit`).
- **Uncertainty & Abstention (`§6.7.4`):** Fits validation residual standard deviation (`val_residual_std`) strictly on `val`, reporting 95% prediction interval (`value ± 1.96 * val_residual_std`) and abstaining when inputs produce out-of-envelope predictions outside `[train_min - margin, train_max + margin]` or fail capture quality. Physical unit claims (`mm`) explicitly note physical calibration requirements.
