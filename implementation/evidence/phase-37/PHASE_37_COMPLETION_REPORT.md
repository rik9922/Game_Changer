# Phase 37 Completion Report — Anomaly Detection, Capture-Quality Separation & Continuous Regression (`P37`)

**Phase:** `P37` — Anomaly Detection, Quality Inspection and Regression Models (`§6.7`)  
**Starting Baseline:** [`d32f707`](https://github.com/rik9922/Game_Changer/commit/d32f707) (`P35`/`P36` deep verification hardening commit)  
**Status:** `READY_FOR_REVIEW`

---

## 1. Requirements Addressed & Classification (`Section 7.6`)

| Requirement (`§6.7`) | Classification | Evidence / Notes |
| :--- | :--- | :--- |
| Anomaly, quality & regression architecture research (`§6.7.1`) | `IMPLEMENTED_AND_VERIFIED` | Documented `8x8` normal-only spatial patch-memory L2 model (`normal_patch_memory_anomaly_onnx`), `64x64` Conv2D-GAP continuous regressor (`compact_visual_regressor_onnx`), capture-quality vs defect abstention criteria, and `§6.7.4` specification requirements in [`P37_ANOMALY_QUALITY_REGRESSION_RESEARCH.md`](../../../docs/technology/P37_ANOMALY_QUALITY_REGRESSION_RESEARCH.md). |
| Normal-only anomaly training & leakage/contamination guard (`§6.7.1`) | `IMPLEMENTED_AND_VERIFIED` | Expanded dataset curation ([`datasets.service.ts`](../../../apps/api/src/modules/datasets/datasets.service.ts), [`annotation-validation.ts`](../../../apps/api/src/modules/datasets/annotation-validation.ts)) and frozen snapshot validation ([`snapshot-loader.ts`](../../../apps/api/src/modules/training/snapshot-loader.ts), [`training_engine.py`](../../../services/vision_worker/training_engine.py)) to route anomalous groups into `val`/`test` and reject `ANOMALY_TRAIN_SPLIT_CONTAMINATION` whenever any anomalous sample enters `train`; implemented opset-13 ONNX export (`build_normal_patch_anomaly_onnx_bytes`), validation F1/normal-quantile threshold calibration, and heatmap overlay rendering in [`training_p37.py`](../../../services/vision_worker/training_p37.py). |
| Explicit capture-quality vs product-defect separation (`§6.7.2`) | `IMPLEMENTED_AND_VERIFIED` | Implemented `classify_quality_vs_defect_separation` and `decode_anomaly_outputs` across [`training_p37.py`](../../../services/vision_worker/training_p37.py), [`training_engine.py`](../../../services/vision_worker/training_engine.py), [`pipeline.py`](../../../services/vision_worker/pipeline.py), [`worker.py`](../../../services/vision_worker/worker.py), and [`deployments.service.ts`](../../../apps/api/src/modules/deployments/deployments.service.ts) so blurry, underexposed, overexposed, or low-resolution captures abstain cleanly with `insufficient_evidence` (`capture_quality_failure_not_product_defect`) instead of being reported as product defects or anomalies. |
| Continuous visual regression workflow & uncertainty (`§6.7.3`) | `IMPLEMENTED_AND_VERIFIED` | Added `regression_target` annotations with strict finite numeric `target_value`, `target_variable`, and `target_unit` validation; implemented `compact_visual_regressor_onnx` SGD+momentum Conv2D-GAP training with resumable optimizer checkpoints, opset-13 ONNX export, MAE/RMSE/`R²`/`within_2sigma_rate` evaluation, ±2σ empirical validation residual intervals, and out-of-envelope extrapolation abstention. |
| Explicit model specification metadata & UI support (`§6.7.4`) | `IMPLEMENTED_AND_VERIFIED` | Attached `model_specification` (`target_variable`, `training_assumptions`, `evaluation_method`, `threshold_selection`, `uncertainty`, `failure_modes`, `abstention_rules`, `human_review_required: true`) onto trained ONNX metadata, evaluation/output specs, and deployed inference payloads; updated [`DatasetsCurationPanel.tsx`](../../../apps/web/src/datasets/DatasetsCurationPanel.tsx) and [`ModelStudioPanel.tsx`](../../../apps/web/src/training/ModelStudioPanel.tsx) to support anomaly/regression curation & evaluation metrics. |
| End-to-end verification (`§6.7.5`) | `IMPLEMENTED_AND_VERIFIED` | Verified full Python opset-13 ONNX parity + declarative pipeline `onnx_anomaly` + checkpoint resume in [`test_p37_anomaly_quality_regression.py`](../../../tests/python/test_p37_anomaly_quality_regression.py), and full E2E API/DB `Dataset -> Train -> Eval -> Approve -> Deploy -> Deployed Inference (defect, blur abstention, continuous regression) -> Review` in [`p37-anomaly-quality-regression.integration.test.ts`](../../../apps/api/test/p37-anomaly-quality-regression.integration.test.ts). |
| Physical field defect/regression validation (`§6.7.5`) | `BLOCKED_BY_EXTERNAL_INPUT` | Software, ONNX parity, capture-quality abstention, and synthetic benchmarks pass; quantitative accuracy on real physical industrial defects and continuous measurements awaits external `P33`/`P38` specimen datasets. |

---

## 2. Files Changed / Added

- **Database & API Contracts:**
  - [`database/migrations/0020_p37_anomaly_and_regression_training.sql`](../../../database/migrations/0020_p37_anomaly_and_regression_training.sql)
  - [`packages/api-contracts/src/datasets.ts`](../../../packages/api-contracts/src/datasets.ts)
  - [`packages/api-contracts/src/training.ts`](../../../packages/api-contracts/src/training.ts)
- **Python Anomaly, Quality Separation & Regression Engine:**
  - [`services/vision_worker/preprocessing.py`](../../../services/vision_worker/preprocessing.py) (`p37.patch_grid_64x64_unit.v1`)
  - [`services/vision_worker/training_cnn.py`](../../../services/vision_worker/training_cnn.py) (`_attr_int` protobuf field `3` int64 fix)
  - [`services/vision_worker/training_p37.py`](../../../services/vision_worker/training_p37.py)
  - [`services/vision_worker/training_engine.py`](../../../services/vision_worker/training_engine.py)
  - [`services/vision_worker/pipeline.py`](../../../services/vision_worker/pipeline.py)
  - [`services/vision_worker/worker.py`](../../../services/vision_worker/worker.py)
  - [`tests/python/test_p37_anomaly_quality_regression.py`](../../../tests/python/test_p37_anomaly_quality_regression.py)
- **Backend API, Deployments & Web UI:**
  - [`apps/api/src/modules/datasets/annotation-validation.ts`](../../../apps/api/src/modules/datasets/annotation-validation.ts)
  - [`apps/api/src/modules/datasets/datasets.service.ts`](../../../apps/api/src/modules/datasets/datasets.service.ts)
  - [`apps/api/src/modules/training/training.runner.ts`](../../../apps/api/src/modules/training/training.runner.ts)
  - [`apps/api/src/modules/training/snapshot-loader.ts`](../../../apps/api/src/modules/training/snapshot-loader.ts)
  - [`apps/api/src/modules/deployments/deployments.service.ts`](../../../apps/api/src/modules/deployments/deployments.service.ts)
  - [`apps/api/test/p37-anomaly-quality-regression.integration.test.ts`](../../../apps/api/test/p37-anomaly-quality-regression.integration.test.ts)
  - [`apps/api/test/runtime-lifecycle.test.ts`](../../../apps/api/test/runtime-lifecycle.test.ts)
  - [`apps/web/src/datasets/DatasetsCurationPanel.tsx`](../../../apps/web/src/datasets/DatasetsCurationPanel.tsx)
  - [`apps/web/src/training/ModelStudioPanel.tsx`](../../../apps/web/src/training/ModelStudioPanel.tsx)
- **Research & Governance Docs:**
  - [`docs/technology/P37_ANOMALY_QUALITY_REGRESSION_RESEARCH.md`](../../../docs/technology/P37_ANOMALY_QUALITY_REGRESSION_RESEARCH.md)
  - [`implementation/status/PHASE_STATUS.md`](../../status/PHASE_STATUS.md), [`implementation/risks/RISK_REGISTER.md`](../../risks/RISK_REGISTER.md), [`implementation/evidence/phase-37/PHASE_37_COMPLETION_REPORT.md`](PHASE_37_COMPLETION_REPORT.md)

---

## 3. Executed Verification Commands & Observed Results

- `pnpm format && just check && just security-full`: **PASS** (`1m50s`)
  - `biome format --write .` & `biome check .`: `227` files checked, `0` issues.
  - `pnpm -r build` & `pnpm -r typecheck`: clean (`packages/api-contracts`, `apps/api`, `apps/web`).
  - `packages/api-contracts test`: `1` file, `22` tests passed.
  - `apps/web test`: `22` files, `50` tests passed.
  - `apps/api test`: `36` files, `92` tests passed (`81.75s`, `0` failures).
  - `just test-py`: `.venv/bin/ruff check` + `.venv/bin/ruff format --check` (`42` files) + `.venv/bin/pyright` (`0` errors, `0` warnings, `0` informations) + `.venv/bin/pytest` (`44 passed in 3.20s`).
  - `just security`: `gitleaks` (`0` leaks across `61` commits), `osv-scanner` (`0` issues across `283` npm + `65` uv packages), `pnpm audit --prod` (`0` CVEs), `bandit -r services/vision_worker -ll -q` (`0` issues), `.venv/bin/pip-audit --local` (`0` CVEs).

---

## 4. Compatibility, Limitations & Next Step

- **Compatibility:** Expand-only DB migration (`0020_p37_anomaly_and_regression_training.sql`, `20` migrations total); all `P00`–`P36` suites pass without regression, including `422 UNSUPPORTED_TASK_ANNOTATION_COMBINATION` when mismatching regression datasets with spatial detectors (`p36-detection-segmentation.integration.test.ts`).
- **Scope & Scientific Boundaries:** `normal_patch_memory_anomaly_onnx` (`64x64` input -> `8x8` patch distance map) and `compact_visual_regressor_onnx` (`64x64` Conv2D-GAP scalar head) enforce capture-quality abstention and out-of-envelope bounds with `human_review_required: true`. Real physical industrial accuracy benchmarking requires owner `P33`/`P38` specimen datasets.
- **Next Step:** Review `P37` completion evidence, mark `P37` as `ACCEPTED` if satisfied, and authorize `P38` (Pilot Domain End-to-End Validation and Calibrated Accuracy Benchmark) before starting implementation.
