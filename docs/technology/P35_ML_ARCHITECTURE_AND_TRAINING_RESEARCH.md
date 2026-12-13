# P35 Research & Engineering Design — Modern ML Training Foundation (`§6.5`)

**Phase:** `P35` — Modern ML Training Foundation and Classification Pipeline  
**Target Hardware:** Apple Silicon MacBook Air M5 (16 GB unified memory, 512 GB SSD) + offline/CPU Linux CI fallback  
**Financial Constraint:** `$0` mandatory software/dataset/compute budget

---

## 1. Open-Source Runtime & Training Stack Evaluation (`§6.5.1`)

| Candidate | Licence | Footprint & Offline Posture | M5 CPU & MPS Performance | Export & Deployment Parity | Decision |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **ONNX Runtime (`onnxruntime>=1.20`)** | MIT | Already locked in `uv.lock` (~35 MB wheel); works offline on macOS arm64 & Linux x86_64 | Fast CPU + optional CoreMLExecutionProvider with `<= 1e-3` parity guard | Single runtime for `classifier`, `detector`, `segmenter`, and `trained_model` | **Retain as primary deployment/inference engine** |
| **NumPy + OpenCV + SciPy (`numpy`, `opencv-python-headless`, `scipy`)** | BSD / Apache-2.0 | Already installed (~95 MB total); zero external weights required | Deterministic < 200 ms CPU training on compact feature/CNN baselines | Exports pure ONNX opset-13 graphs verified directly by ONNX Runtime | **Retain as default zero-extra CPU training backend** |
| **PyTorch + Torchvision (`torch`, `torchvision`, optional `[train]` extra)** | BSD-3-Clause | ~1.5–2.2 GB with torchvision/MPS; excluded from mandatory base CI lockfile | Supports Apple `mps` (`set_per_process_memory_fraction(0.5)`) with `PYTORCH_ENABLE_MPS_FALLBACK=1` | Exports `(1,3,H,W)` ONNX graphs & supports MobileNetV3-Small head fine-tuning | **Keep optional `[train]` backend; never auto-download weights** |
| **CoreML (`coremltools`)** | BSD-3-Clause | Apple-only converter (~60 MB + protobuf pin conflicts with `protobuf 7.x`) | Fast ANE/GPU via ONNX Runtime's built-in `CoreMLExecutionProvider` already tested | `CoreMLExecutionProvider` already handles Apple acceleration from `.onnx` directly | **Defer standalone `.mlpackage` conversion; use ONNX + `CoreMLExecutionProvider`** |
| **scikit-learn** | BSD-3-Clause | Adds ~40 MB compiled wheels redundant with existing NumPy/SciPy optimizers | Minimal speed advantage for small/medium matrices; no native ONNX export without `skl2onnx` | Adds `skl2onnx` dependency surface | **Do not add; NumPy mini-batch SGD+momentum & PyTorch cover all models** |
| **Albumentations** | MIT | Already installed in base runtime | Rich train-only geometric/photometric transforms | Separated cleanly into train-only augmentation helper (`preprocessing.py`) | **Use strictly on train split only** |

---

## 2. Truthful Architecture Catalogue (`§6.5.2`)

Every `TrainingArchitecture` identifier reflects its actual computation, preprocessing, weight format, and provenance:

| Architecture ID | Model Family | Input Representation / Preprocessing | Optimizer & Weights | Format | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `classical_logreg_features` | Classical linear model | 51-D HSV + 4x4 luma + sharpness (`p18.hsv_spatial_quality.v1`) | Mini-batch SGD+momentum + L2 | JSON | Baseline interpretable classical classifier |
| `classical_mlp_features` | Classical engineered-feature neural net | 51-D HSV + 4x4 luma + sharpness (`p18.hsv_spatial_quality.v1`) | 2-layer ReLU MLP (mini-batch SGD+momentum) | JSON | Non-linear classical tabular baseline |
| `classical_logreg_onnx` | Classical linear model | 51-D HSV + 4x4 luma + sharpness (`p18.hsv_spatial_quality.v1`) | Mini-batch SGD+momentum -> `Sub->Div->MatMul->Add` | ONNX | ONNX-exportable linear baseline |
| `classical_multiscale_mlp_onnx` | Classical engineered-feature neural net | 115-D multiscale HSV + 4x4 BGR + Sobel gradients (`p28.multiscale_transfer_features.v1`) | 2-layer ReLU MLP (PyTorch MPS/CPU or NumPy) -> ONNX | ONNX | **Truthful replacement** for legacy misnamed `transfer_mobilenet_onnx` |
| `compact_conv_image_onnx` | End-to-end visual CNN classifier | `(1, 3, 64, 64)` NCHW RGB unit tensor (`p35.rgb_tensor_64x64_unit.v1`) + train-only RGB channel norm | 3x3 stride-2 Conv2D + ReLU + GlobalAveragePool + Linear head (PyTorch MPS/CPU or NumPy backprop) | ONNX | **Genuine pixel-tensor CNN** with shared train/eval/inference preprocessing (`preprocessing.py`) |
| `pretrained_mobilenet_v3_small_onnx` | Pretrained visual backbone + transfer head | `(1, 3, 224, 224)` RGB ImageNet-normalized (`p35.rgb_tensor_224x224_imagenet.v1`) | Frozen/fine-tuned `torchvision.models.mobilenet_v3_small` + linear head; requires local verified weights + SHA-256 (`no_auto_download=true`) | ONNX | Licence: `BSD-3-Clause`; fails cleanly with `PRETRAINED_WEIGHTS_REQUIRED` if offline weights are absent |
| `transfer_mobilenet_onnx` | **Deprecated alias** | 115-D engineered features (`p28.multiscale_transfer_features.v1`) | Executes `classical_multiscale_mlp_onnx` computation | ONNX | Preserved strictly for historical P28 artifact compatibility (`deprecated_alias: true`) |

---

## 3. Resumable Checkpoints, Bounded Budgets & Preprocessing Parity (`§6.5.3`–`§6.5.6`)

- **Shared Preprocessing Parity (`services/vision_worker/preprocessing.py`):**
  - Training (`training_engine.py`), offline prediction (`predict_with_weights`), and deployed task-pack ONNX pipelines (`pipeline.py`) invoke identical preprocessing helpers (`preprocess_image_tensor`, `PREPROCESSING_CONTRACTS`).
  - Feature/channel mean & std normalization are fitted **strictly on `train`**, never `val` or `test`, and embedded directly inside exported ONNX graphs (`Sub -> Div`).
  - Train-only augmentation (`augment_bgr_sample_train_only`) is isolated from `val`, `test`, and runtime inference.
- **Resumable Optimizer Checkpoints (`p35.training_checkpoint.v1`):**
  - Stores `completed_epoch`, `target_epochs`, full parameter tensors (`weights`), optimizer `velocities` & `t`, train-fitted `scaler_mean`/`scaler_std`, `aug_rng` bit-generator state, `epoch_metrics`, and `checkpoint_sha256`.
  - Enforces `max_runtime_seconds` and live RSS memory checks at every batch/epoch boundary: if runtime budget expires mid-run, the worker flushes an atomic checkpoint to `checkpoint_path` BEFORE returning `TRAINING_RUNTIME_BUDGET_EXCEEDED`, and `PythonTrainingEngineRunner` honours `(max_runtime_seconds + 15) * 1000` ms subprocess deadline + clean `SIGTERM`->`SIGKILL` escalation and temp cleanup.
  - `POST /api/v1/training-jobs/:jobId/resume` queues/resumes cleanly from verified `checkpoint_storage_key`.
