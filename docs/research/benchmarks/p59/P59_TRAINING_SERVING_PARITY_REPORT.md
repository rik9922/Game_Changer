# `P59` Training–Serving Parity & Execution Provider Report

- **Source Modules Audited:** [`training_engine.py`](../../../../services/vision_worker/training_engine.py), [`preprocessing.py`](../../../../services/vision_worker/preprocessing.py), [`runtime_providers.py`](../../../../services/vision_worker/runtime_providers.py), [`live_inference.py`](../../../../services/vision_worker/live_inference.py), [`particle_inspection.py`](../../../../services/vision_worker/particle_inspection.py), [`processors.py`](../../../../services/vision_worker/processors.py)
- **Raw Data:** [`p59_baseline_metrics.json`](../../../../implementation/evidence/phase-59/p59_baseline_metrics.json)

---

## 1. NumPy Training vs ONNXRuntime `CPUExecutionProvider` Numerical Parity

Every ONNX-exportable architecture in [`training_engine.py`](../../../../services/vision_worker/training_engine.py) shares deterministic preprocessing via [`preprocessing.py`](../../../../services/vision_worker/preprocessing.py) (`PREPROCESSING_CONTRACTS`) across both `train` (`run_training_pipeline`) and `serve` (`predict_with_weights`):

| Architecture | Input Contract | NumPy vs CPU ONNX `max_abs_diff` | Parity Status (`<= 1e-3`) | Selected Runtime Provider | CPU Direct Forward (ms) | Serving Wrapper `predict_with_weights` Cold / Warm p95 (ms) |
|---|---|---|---|---|---|---|
| `classical_logreg_onnx` | `p18.hsv_spatial_quality.v1` `[51]` | **`3.0e-8`** | `PASS` (`True`) | `CPUExecutionProvider` | `0.005` | `0.629 / 0.473` |
| `classical_multiscale_mlp_onnx` | `p28.multiscale_transfer_features.v1` `[115]` | **`5.0e-8`** | `PASS` (`True`) | `CPUExecutionProvider` | `0.006` | `0.729 / 0.580` |
| `compact_conv_image_onnx` | `p35.rgb_tensor_64x64_unit.v1` `[1,3,64,64]` | **`0.0`** | `PASS` (`True`) | `CPUExecutionProvider` | `0.040` | `0.720 / 0.567` |
| `compact_grid_detector_onnx` | `p36.rgb_tensor_128x128_unit.v1` `[1,3,128,128]` | **`4.8e-7`** | `PASS` (`True`) | `CPUExecutionProvider` | — | `3.988 / 3.829` |
| `compact_unet_instance_seg_onnx` | `p36.rgb_tensor_128x128_unit.v1` `[1,3,128,128]` | **`2.67e-5`** | `PASS` (`True`) | `CPUExecutionProvider` | — | `2.489 / 2.180` |
| `normal_patch_memory_anomaly_onnx` | `p37.patch_grid_64x64_unit.v1` `[1,3,64,64]` | **`1.201e-5`** | `PASS` (`True`) | `CPUExecutionProvider` | — | `1.802 / 1.625` |
| `compact_visual_regressor_onnx` | `p35.rgb_tensor_64x64_unit.v1` `[1,3,64,64]` | **`3.052e-5`** | `PASS` (`True`) | `CPUExecutionProvider` | `0.027` | `1.268 / 1.104` |

*(Non-ONNX JSON baselines `classical_logreg_features` and `classical_mlp_features` execute directly in `numpy_opencv_cpu` with zero serialization drift; `pretrained_mobilenet_v3_small_onnx` is `NOT_TESTED_NO_LOCAL_IMAGENET_WEIGHTS`.)*

---

## 2. Apple Silicon `CoreMLExecutionProvider` Parity & Fallback Behaviour

`onnxruntime 1.32.0` exposes `['CoreMLExecutionProvider', 'AzureExecutionProvider', 'CPUExecutionProvider']` on `macOS-27.2.1-arm64`, and direct session creation probes succeed for all 7 ONNX models. However, `benchmark_onnx_providers` safely refuses `CoreMLExecutionProvider` selection in two distinct failure modes:

| Architecture | CoreML Available & Loadable? | Observed CoreML `max_abs_diff` | CoreML vs CPU Latency (ms) | Fallback Decision |
|---|---|---|---|---|
| `classical_logreg_onnx` | Yes | `0.0` | `0.032` vs `0.005` CPU | **`cpu_faster_or_equal`** (6.4× dispatch overhead) |
| `classical_multiscale_mlp_onnx` | Yes | `2.0e-6` | `0.020` vs `0.006` CPU | **`cpu_faster_or_equal`** (3.3× dispatch overhead) |
| `compact_conv_image_onnx` | Yes | `1.0e-6` | `0.048` vs `0.040` CPU | **`cpu_faster_or_equal`** |
| `compact_visual_regressor_onnx` | Yes | — | `0.053` vs `0.027` CPU | **`cpu_faster_or_equal`** |
| `compact_grid_detector_onnx` | Yes | **`0.002388`** | — | **`parity_failed`** (exceeds numerical tolerance) |
| `compact_unet_instance_seg_onnx` | Yes | **`0.043999`** | — | **`parity_failed`** (4.4% spatial logit drift) |
| `normal_patch_memory_anomaly_onnx` | Yes | **`0.067397`** | — | **`parity_failed`** (high unscaled patch distance drift) |

**Assessment:** The automatic CoreML-to-CPU parity guard in [`runtime_providers.py`](../../../../services/vision_worker/runtime_providers.py) works **as designed** — preventing silent CoreML precision regressions from corrupting detections, masks, or anomaly scores, while keeping inference at `0.47–3.83 ms` on Apple Silicon CPU.

---

## 3. Live Stream (`LiveInferenceEngine`) vs Batch Processor Parity (`Track D`)

Tested across all `3` synthetic scenarios (`nominal_flow`, `crossing_occlusion`, `fast_pan_and_blur_burst`) at frames `t=5` and `t=20`:

- **`particle-inspection@0.1.0` (`LiveInferenceEngine` vs `analyze_particle_image`):**
  - Observed `live_batch_count_diff_max = 0` across **all 3 scenarios (`6/6` sampled frames)**.
  - Shared root call confirms [`live_inference.py`](../../../../services/vision_worker/live_inference.py) invokes [`analyze_particle_image`](../../../../services/vision_worker/particle_inspection.py) directly without duplicating segmentation logic.
  - Note: on scenes exceeding `200` instances (`Track A1`/`A2`), `live_inference.py` iterates `raw.get("instances", [])`, which inherits the `200`-instance cap relative to `visible_particle_count`.
- **`baseline-inspection@0.1.0` (`LiveInferenceEngine` vs `_analyze_single_image`):**
  - Observed `live_batch_count_diff_max = 0` across **all 3 scenarios (`6/6` sampled frames)**.
  - [`live_inference.py`](../../../../services/vision_worker/live_inference.py) invokes [`_analyze_single_image`](../../../../services/vision_worker/processors.py) directly and maps `detected_region_count` cleanly.
- **Coordinate Space Guardrail:** Both batch (`particle_inspection.py`, `processors.py`) and live (`live_inference.py`) paths independently run `validate_runtime_calibration_payload`, forcing `coordinate_space="pixel"` when `calibration=None` or unverified.
