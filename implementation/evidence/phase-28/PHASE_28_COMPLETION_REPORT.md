# Phase 28 Completion Report — Model Studio, Training Orchestration & Experiment Comparison (`M28`)

**Phase:** `P28` (`M28`) — Model Studio, Training Orchestration & Experiment Comparison  
**Baseline Starting Commit:** `5f21fc4` (`main`)  
**Status:** `READY_FOR_REVIEW` (awaiting human owner review; `P29`–`P30` remain `NOT_STARTED (LOCKED)`)

---

## 1. Scope Delivered

Upgraded Model Studio and the Python training engine into a reproducible experiment, ONNX export, calibration, and comparison workbench integrated cleanly with PostgreSQL `heavy_compute_slot_0`, `P18` training tables, and `P19` Ed25519 signing/deployment contracts without introducing a standalone MLflow server (`ADR-007`):

1. **Migration `0017` & Contracts Extension:**
   - [0017_p28_training_onnx_architectures.sql](file:///Users/ritik/Documents/AI_Detection/database/migrations/0017_p28_training_onnx_architectures.sql): Additive Expand migration widening `training_jobs.architecture` `CHECK` constraint to allow `classical_logreg_onnx` and `transfer_mobilenet_onnx` alongside existing `classical_logreg_features` and `classical_mlp_features`.
   - [packages/api-contracts/src/training.ts](file:///Users/ritik/Documents/AI_Detection/packages/api-contracts/src/training.ts) & [packages/api-contracts/test/contracts.test.ts](file:///Users/ritik/Documents/AI_Detection/packages/api-contracts/test/contracts.test.ts): Extended `TrainingArchitectureSchema` and added contract validation coverage.
   - [apps/api/src/modules/training/training.service.ts](file:///Users/ritik/Documents/AI_Detection/apps/api/src/modules/training/training.service.ts): Updated local runner & weight promotion to store `.onnx` binaries as `artifactKind: 'ml_weight_model'` when ONNX architectures run, while preserving `classical_trained_model` `.json` and `P19` SHA-256 + Ed25519 verification compatibility.

2. **ONNX Export, CPU/CoreML Numerical Parity Gate & Expected Calibration Error (`ECE`):**
   - [services/vision_worker/training_engine.py](file:///Users/ritik/Documents/AI_Detection/services/vision_worker/training_engine.py):
     - Added `_compute_calibration_ece` (10 confidence reliability bins + scalar `ece`) and `val_loss` tracking into epoch and evaluation metrics.
     - Added deterministic `.onnx` `ModelProto` (`ir_version=7`, `opset=13`) export (`_build_feature_classifier_onnx_bytes`) embedding normalization, weights, and `camera_intel_meta` inside `metadata_props` for `classical_logreg_onnx` (51-dim features) and `transfer_mobilenet_onnx` (115-dim multi-scale visual + spatial gradient features; uses optional PyTorch MPS/CPU when `torch` is installed with `PYTORCH_ENABLE_MPS_FALLBACK=1`, `float32`, `0.5` MPS memory cap, and `torch.mps.empty_cache()`, and deterministic NumPy/OpenCV fallback when `torch` is absent).
     - Enforced post-export reference-vs-ONNX forward parity (`<= 1e-3`), recorded `benchmark_onnx_providers` parity telemetry inside `validation_metrics.onnx_export_parity`, evaluated independent frozen ONNX artifacts on `val`/`test` splits via `_OnnxModelHandle`, and unified `predict_with_weights` across both JSON and ONNX weight files.
   - [tests/python/test_training_engine.py](file:///Users/ritik/Documents/AI_Detection/tests/python/test_training_engine.py) & [apps/api/test/training-evaluation.integration.test.ts](file:///Users/ritik/Documents/AI_Detection/apps/api/test/training-evaluation.integration.test.ts): Added unit and PostgreSQL integration tests covering ONNX export, parity `<= 1e-3`, `ece` / 10 `calibration_bins`, `.onnx` storage as `ml_weight_model`, and peak RSS `<= 8192` MB.

3. **Model Studio SVG Diagnostics & Side-by-Side 2-Model Comparison UI:**
   - [apps/web/src/training/ModelStudioCharts.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/training/ModelStudioCharts.tsx), [apps/web/src/training/ModelStudioPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/training/ModelStudioPanel.tsx), [apps/web/src/styles.css](file:///Users/ritik/Documents/AI_Detection/apps/web/src/styles.css), and [apps/web/test/model-studio-charts.test.ts](file:///Users/ritik/Documents/AI_Detection/apps/web/test/model-studio-charts.test.ts):
     - Added ONNX architecture selectors (`classical_logreg_onnx`, `transfer_mobilenet_onnx`).
     - Added SVG **Epoch Loss & Accuracy Curves** (`[data-testid="svg-training-curves"]`), **Confidence Calibration (`ECE`) Reliability Chart** (`[data-testid="svg-calibration-chart"]`), **Confusion Matrix Heatmap** (`[data-testid="confusion-matrix-view"]`), and **Per-Class Precision/Recall/F1 Table** (`[data-testid="per-class-metrics-table"]`).
     - Added **Side-by-Side 2-Model Evaluation Comparison Console** (`[data-testid="model-comparison-console"]` / `[data-testid="model-comparison-table"]`) computing deltas (`B - A`) across validation/test accuracy, Macro-F1, `ECE`, `p50_ms` latency, peak RSS, and ONNX parity.

---

## 2. Verification Summary (Section 10 Evidence)

| Check / Requirement | Command / Evidence | Outcome |
| :--- | :--- | :--- |
| Format, Lint, Build, Typecheck & JS/TS Suite | `just check` (`biome check .` on 175 files, 3-workspace `tsc`/`vite`, `20` contracts + `24` web + `73` API = `117` JS/TS tests across `41` files) | **PASS** (0 errors) |
| Python Lint, Format, Typecheck & `pytest` | `just test-py` (`ruff check`, `ruff format --check` on 31 files, `pyright` 0 errors, `.venv/bin/pytest` 29/29 passed) | **PASS** (0 errors, 29/29 passed) |
| Security & Vulnerability Audit | `just security-full` (`gitleaks` 0 leaks across 40 commits, `osv-scanner` 0 issues, `pnpm audit --prod` 0 CVEs, `bandit -ll`, `pip-audit`) | **PASS** (0 leaks, 0 CVEs) |
| Migration Status (`0001`–`0017`) | `pnpm db:status` | **PASS** (17 applied / 0 pending) |
| Live Playwright `P28` E2E | `p28_e2e.py`: uploaded & verified 8 distinct specimens -> approved labels with per-specimen acquisition groups -> published immutable snapshot -> trained `classical_logreg_features`, `classical_logreg_onnx`, and `transfer_mobilenet_onnx` -> verified `ml_weight_model` `.onnx` artifacts, SVG loss/accuracy curves, `ECE` calibration chart with 10 bins, confusion matrix, per-class metrics, 2-model comparison deltas, `0` console/page/500 errors, and `0 px` horizontal overflow on desktop & `390x844` mobile | **PASS** (`ALL_P28_E2E_CHECKS_PASSED`) |

---

## 3. Known Limitations & Notes

- PyTorch is not installed in the baseline zero-budget `.venv`, so `transfer_mobilenet_onnx` ran on the deterministic NumPy/OpenCV multi-scale transfer-feature path (with ONNX export & `onnxruntime` CPU/CoreML parity verification). Optional PyTorch MPS/CPU execution (`[train]`) is wired cleanly whenever `torch` is present.

---

## 4. Readiness Determination

All `P28` acceptance criteria and regression suites pass after the final edit with zero errors. `P28` is set to `READY_FOR_REVIEW` awaiting human owner acceptance before unlocking `P29`.
