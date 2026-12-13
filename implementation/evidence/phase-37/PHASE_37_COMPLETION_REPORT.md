# Phase 37 Completion Report — Anomaly Detection, Quality Inspection & Regression (`P37`)

**Phase:** `P37` — Anomaly Detection, Capture-Quality Separation & Continuous Visual Regression (`§6.7`)  
**Starting Baseline:** `d32f707` (`P35`/`P36` verification hardening commit; changes for `P37` remain uncommitted in the working tree)  
**Status:** `READY_FOR_REVIEW`

---

## 1. Requirements Addressed & Classification (`§6.7`)

| Requirement (`§6.7`) | Classification | Evidence / Notes |
| :--- | :--- | :--- |
| Normal-only anomaly algorithm research (`§6.7.1`) | `IMPLEMENTED_AND_VERIFIED` | Documented candidate evaluation (project-owned patch-memory ONNX baseline selected; `anomalib` PatchCore/PaDiM and reconstruction autoencoder deferred/rejected) with licence, memory, latency, export and offline constraints in [`P37_ANOMALY_QUALITY_REGRESSION_RESEARCH.md`](../../../docs/technology/P37_ANOMALY_QUALITY_REGRESSION_RESEARCH.md). |
| Normal-only anomaly training & inference (`§6.7.1`) | `IMPLEMENTED_AND_VERIFIED` | `normal_patch_memory_anomaly_onnx` (`(1,3,64,64)` -> `(1,1,8,8)` spatial patch map) implemented in [`training_p37.py`](../../../services/vision_worker/training_p37.py) + [`training_engine.py`](../../../services/vision_worker/training_engine.py); opset-13 ONNX export with embedded threshold/abstain metadata; threshold calibrated strictly on `val` (normal quantile or val balanced-F1), never `test`. Train split is enforced normal-only in [`snapshot-loader.ts`](../../../apps/api/src/modules/training/snapshot-loader.ts) and re-checked in Python. |
| Capture-quality vs product-defect separation (`§6.7.2`) | `IMPLEMENTED_AND_VERIFIED` | `classify_quality_vs_defect_separation()` reuses `evaluate_bgr_quality_gate`; severe blur/under/overexposure abstains with `CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT` and `status = insufficient_evidence`, never reporting a product defect. Minor warnings run with `capture_quality_caution`. Verified in Python runtime tests and the API E2E (blurred capture -> `insufficient_evidence`, not anomalous). |
| Continuous visual regression (`§6.7.3`) | `IMPLEMENTED_AND_VERIFIED` | `compact_visual_regressor_onnx` (`(1,3,64,64)` Conv2D-GAP regressor) trained on independent numeric `target_value`; uncertainty is validation-residual based (`±2σ` interval), out-of-envelope predictions abstain with `REGRESSION_OUT_OF_ENVELOPE`; mixed target variables/units rejected in [`snapshot-loader.ts`](../../../apps/api/src/modules/training/snapshot-loader.ts) and [`training_engine.py`](../../../services/vision_worker/training_engine.py). |
| Scientific safeguards, abstention & spec metadata (`§6.7.4`–`§6.7.5`) | `IMPLEMENTED_AND_VERIFIED` | Model specifications include training assumptions, evaluation method, threshold selection, uncertainty, failure modes, abstention rules and `human_review_required: true`; prediction outputs carry abstention reasons, anomaly maps/overlays, quality-vs-defect category, and regression envelopes; UI renders AUROC/FPR and MAE/RMSE/R²/±2σ metrics. |
| Full E2E lifecycle & contract gating (`§6.7.5`) | `IMPLEMENTED_AND_VERIFIED` | Migration [`0020_p37_anomaly_and_regression_training.sql`](../../../database/migrations/0020_p37_anomaly_and_regression_training.sql) expands `problem_type`, `annotation_type`, and `architecture` constraints (expand-only). Full `Dataset -> Annotation Validation -> Training -> Evaluation -> Approval -> Deployment -> Deployed Inference -> Human Review` verified in [`p37-anomaly-quality-regression.integration.test.ts`](../../../apps/api/test/p37-anomaly-quality-regression.integration.test.ts) and [`test_p37_anomaly_quality_regression.py`](../../../tests/python/test_p37_anomaly_quality_regression.py). New `anomaly_label`/`regression_target` annotation shapes are validated at creation (`422` for missing numeric target) and again at publish/snapshot reconstruction. |
| Web UI workflow for P37 annotations | `IMPLEMENTED_AND_VERIFIED` | Extended [`DatasetsCurationPanel.tsx`](../../../apps/web/src/datasets/DatasetsCurationPanel.tsx) with an annotation-type selector (`classification`, `anomaly_label`, `regression_target`) and numeric target value/unit fields, so anomaly and regression datasets are buildable from the UI; [`ModelStudioPanel.tsx`](../../../apps/web/src/training/ModelStudioPanel.tsx) surfaces anomaly/regression task types and metrics. |
| Real physical anomaly/defect and regression validation (`§6.7`) | `BLOCKED_BY_EXTERNAL_INPUT` | Synthetic PNG E2E, ONNX parity, threshold/abstention and metric paths pass. Real defect captures and physical ground-truth targets (moisture, etc.) require owner-captured specimens under `P33`/`P38`; no real-world accuracy claim is made. |

---

## 2. Files Changed / Added

- **Database & API Contracts:**
  - [`database/migrations/0020_p37_anomaly_and_regression_training.sql`](../../../database/migrations/0020_p37_anomaly_and_regression_training.sql)
  - [`packages/api-contracts/src/training.ts`](../../../packages/api-contracts/src/training.ts), [`packages/api-contracts/src/datasets.ts`](../../../packages/api-contracts/src/datasets.ts)
- **Python Training, Inference & Pipeline:**
  - [`services/vision_worker/training_p37.py`](../../../services/vision_worker/training_p37.py)
  - [`services/vision_worker/training_engine.py`](../../../services/vision_worker/training_engine.py)
  - [`services/vision_worker/pipeline.py`](../../../services/vision_worker/pipeline.py)
  - [`services/vision_worker/worker.py`](../../../services/vision_worker/worker.py)
  - [`services/vision_worker/training_cnn.py`](../../../services/vision_worker/training_cnn.py) (ONNX `AttributeProto` INT field fix)
  - [`services/vision_worker/preprocessing.py`](../../../services/vision_worker/preprocessing.py)
- **Backend API:**
  - [`apps/api/src/modules/datasets/annotation-validation.ts`](../../../apps/api/src/modules/datasets/annotation-validation.ts)
  - [`apps/api/src/modules/datasets/datasets.service.ts`](../../../apps/api/src/modules/datasets/datasets.service.ts)
  - [`apps/api/src/modules/training/snapshot-loader.ts`](../../../apps/api/src/modules/training/snapshot-loader.ts)
  - [`apps/api/src/modules/training/training.runner.ts`](../../../apps/api/src/modules/training/training.runner.ts)
  - [`apps/api/src/modules/training/training.service.ts`](../../../apps/api/src/modules/training/training.service.ts)
  - [`apps/api/src/modules/deployments/deployments.service.ts`](../../../apps/api/src/modules/deployments/deployments.service.ts)
- **Web UI:**
  - [`apps/web/src/datasets/DatasetsCurationPanel.tsx`](../../../apps/web/src/datasets/DatasetsCurationPanel.tsx)
  - [`apps/web/src/training/ModelStudioPanel.tsx`](../../../apps/web/src/training/ModelStudioPanel.tsx)
- **Tests:**
  - [`apps/api/test/p37-anomaly-quality-regression.integration.test.ts`](../../../apps/api/test/p37-anomaly-quality-regression.integration.test.ts)
  - [`apps/api/test/runtime-lifecycle.test.ts`](../../../apps/api/test/runtime-lifecycle.test.ts) (migration count `20`)
  - [`tests/python/test_p37_anomaly_quality_regression.py`](../../../tests/python/test_p37_anomaly_quality_regression.py)
- **Research & Governance Docs:**
  - [`docs/technology/P37_ANOMALY_QUALITY_REGRESSION_RESEARCH.md`](../../../docs/technology/P37_ANOMALY_QUALITY_REGRESSION_RESEARCH.md)
  - [`implementation/status/PHASE_STATUS.md`](../../status/PHASE_STATUS.md), [`implementation/risks/RISK_REGISTER.md`](../../risks/RISK_REGISTER.md), [`implementation/evidence/phase-37/PHASE_37_COMPLETION_REPORT.md`](PHASE_37_COMPLETION_REPORT.md)

---

## 3. Verification Fixes Applied During Review

Verification of the uncommitted `P37` work surfaced and fixed:

1. **Anomaly local-training crash:** `runTrainingJobLocally` passed a checkpoint path unconditionally to `completeTrainingJob`; anomaly training intentionally produces no resumable checkpoint, causing an `ENOENT` 500. Now the checkpoint is promoted only when the engine actually wrote a non-empty file ([`training.service.ts`](../../../apps/api/src/modules/training/training.service.ts)).
2. **Prediction contract drift:** added `abstained`, `abstention_reasons`, and `model_specification` to `PredictWithWeightsResult` so deployed anomaly/regression metadata type-checks ([`training.runner.ts`](../../../apps/api/src/modules/training/training.runner.ts)).
3. **Annotation creation validation:** `anomaly_label` and `regression_target` payloads are now validated at creation time (`422 INVALID_ANNOTATION_PAYLOAD` for a missing/invalid numeric `target_value`), matching the frozen-snapshot contract ([`datasets.service.ts`](../../../apps/api/src/modules/datasets/datasets.service.ts)).
4. **Label normalization parity:** TS `normalizeAnomalyLabel` now accepts `healthy`/`defective`, matching the Python trainer's accepted label set, and anomalous acquisition-group detection includes `defective`.
5. **Duplicate worker branch:** removed the duplicated `compact_unet_instance_seg_onnx` limitation branch flagged by Ruff `SIM114` ([`worker.py`](../../../services/vision_worker/worker.py)).
6. **Static-analysis hardening:** resolved Ruff/Pyright failures in the new P37 code (line lengths, import order, possibly-unbound branch variables, optional `embedded_meta` access) without changing P35/P36 model logic.
7. **P37 E2E test correctness:** corrected endpoint/pack assumptions (`/run-local`, `/trained-models/:id`, `/lifecycle`, `/analysis-jobs/:id/run-deployed`, built-in `baseline-inspection` pack, invalid pack parameters removed) and added lifecycle/deployment status assertions.

### P35 / P36 regression verification

- P35 and P36 integration suites were re-run unchanged and pass (`p35-training-foundation.integration.test.ts`, `p36-detection-segmentation.integration.test.ts`).
- Shared-path changes are behaviour-preserving for P35/P36: their training engines always write checkpoints when a path is supplied, so checkpoint promotion is unchanged; annotation normalization changes only broaden accepted aliases.
- `runtime-lifecycle.test.ts` passes with the `20`-migration expectation; migration `0020` applies cleanly in tests and expands constraints without destructive changes.

---

## 4. Executed Verification Commands & Observed Results

- `pnpm exec biome format .`: **PASS** (`227` files clean).
- `pnpm check` (`lint` + `build` + `typecheck` + `test`): **PASS**
  - `packages/api-contracts test`: `1` file, `22` tests passed.
  - `apps/web test`: `22` files, `50` tests passed.
  - `apps/api test`: `36` files, `92` tests passed (`82.70s`, `0` failures).
  - `@camera-intel/api`/`@camera-intel/web`/`@camera-intel/api-contracts` build & typecheck: clean.
- Targeted P35/P36/P37 lifecycle run: **PASS** (`4` files, `7` tests, `17.62s`).
- `just test-py`: **PASS**
  - `ruff check` + `ruff format --check`: `42` files clean.
  - `pyright`: `0` errors, `0` warnings.
  - `pytest`: `44` passed (`3.18s`), including `3` P37 anomaly/regression/quality-separation tests.
- `just security-full`: **PASS**
  - `gitleaks`: `0` leaks across `60` commits.
  - `osv-scanner`: `0` issues across `283` npm + `65` PyPI packages.
  - `pnpm audit --prod`: `0` known vulnerabilities.
  - `bandit` (`-ll`): `0` issues.
  - `pip-audit --local`: `0` known vulnerabilities.

---

## 5. Compatibility, Limitations & Next Step

- **Compatibility:** Expand-only migration (`0020`, `20` migrations total); existing classification, detection, segmentation, calibration, dataset-integrity, deployment and UI workflows pass the full suites. `UNSUPPORTED_TRAINING_TASK_TYPES` is now empty; anomaly/regression architectures are selectable while unsupported annotation combinations still fail with explicit `422` contract errors.
- **Scientific boundaries:** The `8x8` patch map at `64x64` input is a bounded local baseline, not a high-resolution defect detector. Anomaly `confidence` reflects decision certainty around the calibrated threshold band, not a calibrated probability. Regression uncertainty is an empirical validation-residual interval; physical-unit claims require calibration and valid ground truth. Quality-label `warn` samples remain ambiguous for binary anomaly training and are rejected rather than coerced.
- **Unverified (`NOT TESTED` / `BLOCKED_BY_EXTERNAL_INPUT`):** real product-defect captures, real normal-surface diversity, physical regression ground truth, cross-device capture variation, and real-world AUROC/MAE targets. These await owner specimen acquisition under `P33`/`P38`.
- **Next Step:** Owner review of `P35`–`P37` evidence. `P37` is proposed as `READY_FOR_REVIEW`; no phase should be marked `ACCEPTED` by an agent. Real-data validation remains scheduled before public claims.
