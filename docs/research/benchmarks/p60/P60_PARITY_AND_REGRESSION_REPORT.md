# `P60` Training–Inference Parity & Zero-Regression Report

- **Parity Evidence (`EXP-P60-05`):** [`p60_experiment_register.json`](../../../../implementation/evidence/phase-60/p60_experiment_register.json)
- **Parity Audit Scope (`§9.4`):** Pre-processing tensor equivalence, ONNX export vs NumPy forward logits, `predict_with_weights` vs `execute_declarative_pipeline`, and `LiveInferenceEngine.process_frame()` vs batch `analyze_particle_image()`.

---

## 1. Training / Evaluation / Batch / Live Parity Verification (`EXP-P60-05`)

| Parity Dimension | Verification Check | Observed Result | Tolerance / Requirement | Status |
|---|---|---|---|---|
| **Preprocessing Tensor (`preprocess_bgr_by_contract`)** | Compared in-memory training raster tensor (`p36.rgb_tensor_128x128_unit.v1`) vs disk-decoded serving tensor | **`max_abs_diff = 0.0`** | Exact float32 match (`<= 1e-6`) | **`PASS`** |
| **NumPy Train vs ONNX CPU Runtime** | `forward_compact_grid_detector_numpy` vs `CPUExecutionProvider` (`ort_shape = [1, 7, 16, 16]`) on frozen probe | **`max_abs_diff = 1.43e-6`** | `<= 1e-3` (1,000× tighter) | **`PASS`** |
| **CoreML Guard (`runtime_providers.py`)** | Automatic CoreML parity check on updated `compact_grid_detector_onnx` weights | Detected `max_abs_diff = 0.002596` -> `coreml_fallback_used = True` (`CPUExecutionProvider` selected) | Reject numerical drift silently before deployment | **`PASS`** |
| **Serving vs Declarative Pipeline** | `predict_with_weights` vs `execute_declarative_pipeline` (`onnx_detector`, `conf=0.25`, `nms=0.45`) | **`declarative_pipeline_exact_match = True`** (identical `detections[]`) | `100%` dict equality | **`PASS`** |
| **Live Stream vs Batch (`particle-inspection`)** | Audited `LiveInferenceEngine.process_frame()` vs `analyze_particle_image()` at frames `t=5, 18` across `nominal_flow` & `crossing_occlusion` (`640×480`, `24` frames each) | **`live_batch_count_diff_max = 0`** (`nominal_flow`: `IDF1=1.0`, `MOTA=1.0`, `IDSW=0`; `crossing_occlusion`: `IDF1=0.9353`, `MOTA=0.9167`, `IDSW=1`) | `diff_max == 0` | **`PASS`** |
| **Coordinate-Space & Calibration Provenance** | Uncalibrated runs (`calibration=None`) vs calibrated `planar_mm` synthetic tray (`test_particle_inspection.py` + `test_p39_particle_product.py`) | Uncalibrated forces `coordinate_space="pixel"`; `downscaled_for_memory_budget` preserves `mm` median within `15%` | Zero unverified mm leakage | **`PASS`** |

---

## 2. Backward-Compatibility & Zero-Regression Protection (`P00`–`P59`)

- **Task Pack Schema Stability:** [`task-packs/particle-inspection/pack.json`](../../../../task-packs/particle-inspection/pack.json) (`additionalProperties: false`) was NOT altered; `algorithm_version` remains `"opencv-particle-watershed-0.1"`, with additive `segmentation_strategy` provenance emitted cleanly alongside `border_lab_v1` rollback support.
- **Checkpoint Determinism Preserved (`P36`):** `test_p36_compact_grid_detector_end_to_end_resume_and_pipeline` verified that 2-epoch checkpoint -> 4-epoch resumed ONNX `artifact_sha256` equals un-interrupted 4-epoch training bit-for-bit after adding Gaussian-relaxed focal loss and `3×3` local-peak NMS.
- **Synthetic Benchtop Envelope Preserved (`P11`/`P39`/`P49`/`P50`):** Because synthetic clean tray backgrounds satisfy `border_l_std < 12.0`, `adaptive_bimodal_v2` routes seamlessly through `border_lab_v1`, preserving `negative_abstention_rate == 1.0`, `foreign_object.recall >= 0.90`, `median_abs_count_error_pct <= 5.0`, and all live tracker tests (`test_p49_live_inference.py`, `test_p50_live_tracking.py`).
- **Full Regression Suite:** Every JS/TS (`api-contracts`, `web`, `api`), Python (`pytest` incl. `test_p60_accuracy_improvements.py`), Biome/Ruff/Pyright, and `just security-full` gate ran after all final edits with zero failures (detailed in [`PHASE_60_COMPLETION_REPORT.md`](../../../../implementation/evidence/phase-60/PHASE_60_COMPLETION_REPORT.md)).
