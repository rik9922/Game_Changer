# Phase 35 Completion Report — Modern ML Training Foundation & Classification Pipeline (`P35`)

**Phase:** `P35` — Modern ML Training Foundation and Classification Pipeline (`§6.5`)  
**Starting Baseline:** `3852ddd` (`P33`/`P34` verification hardening commit after [`aacba3d`](https://github.com/rik9922/Game_Changer/actions/runs/49107386801))  
**Status:** `READY_FOR_REVIEW`

---

## 1. Requirements Addressed & Classification (`Section 7.6`)

| Requirement (`§6.5`) | Classification | Evidence / Notes |
| :--- | :--- | :--- |
| Technology evaluation before stack changes (`§6.5.1`) | `IMPLEMENTED_AND_VERIFIED` | Documented runtime/memory/licence/offline evaluation for ONNX Runtime, NumPy/OpenCV, CoreML EP, optional `[train]` PyTorch/Torchvision MPS+CPU, and Albumentations in [`P35_ML_ARCHITECTURE_AND_TRAINING_RESEARCH.md`](../../../docs/technology/P35_ML_ARCHITECTURE_AND_TRAINING_RESEARCH.md). Zero bloat dependencies or forced internet downloads added. |
| Truthful architecture catalogue & migration (`§6.5.2`) | `IMPLEMENTED_AND_VERIFIED` | Added [`0018_p35_training_architectures.sql`](../../../database/migrations/0018_p35_training_architectures.sql) and updated [`training.ts`](../../../packages/api-contracts/src/training.ts) + [`ModelStudioPanel.tsx`](../../../apps/web/src/training/ModelStudioPanel.tsx) to separate classical engineered-feature models (`classical_logreg_features`, `classical_mlp_features`, `classical_logreg_onnx`, `classical_multiscale_mlp_onnx`) from genuine pixel-tensor CNN (`compact_conv_image_onnx`, `(1,3,64,64)` Conv2D-ReLU-GAP-Linear) and local-only pretrained backbone (`pretrained_mobilenet_v3_small_onnx`, failing with `PRETRAINED_WEIGHTS_REQUIRED` if offline weights are missing). Legacy `transfer_mobilenet_onnx` remains preserved as a deprecated alias with explicit provenance/metric warnings. |
| Shared deterministic preprocessing & train/inference parity (`§6.5.3`, `§6.5.6`) | `IMPLEMENTED_AND_VERIFIED` | Created [`preprocessing.py`](../../../services/vision_worker/preprocessing.py) (`PREPROCESSING_CONTRACTS`, `preprocess_image_tensor`, `preprocess_bgr_by_contract`, `decode_bounded_bgr_file`, train-only `augment_bgr_sample_train_only`) shared across [`training_engine.py`](../../../services/vision_worker/training_engine.py), [`pipeline.py`](../../../services/vision_worker/pipeline.py), and [`snapshot-loader.ts`](../../../apps/api/src/modules/training/snapshot-loader.ts); train-only scaler/channel normalization prevents val/test leakage. Verified `<= 1e-7` parity between training preprocessing and deployed ONNX inference. |
| Resumable optimizer checkpoints & enforced runtime/memory budgets (`§6.5.4`) | `IMPLEMENTED_AND_VERIFIED` | Added `p35.training_checkpoint.v1` atomic JSON checkpoints storing weights, `sgd_momentum` velocities, `step`, scaler statistics, `completed_epoch`, `epoch_metrics`, and `checkpoint_sha256` across [`training_engine.py`](../../../services/vision_worker/training_engine.py) & [`training_cnn.py`](../../../services/vision_worker/training_cnn.py). Enforced `max_runtime_seconds` and RSS memory bounds at every batch/epoch boundary, upgraded [`training.runner.ts`](../../../apps/api/src/modules/training/training.runner.ts) from fixed `120s` timeout to `(max_runtime_seconds + 15s)` `spawn` with `SIGTERM`->`SIGKILL` escalation and `AbortSignal`, and added `POST /api/v1/training-jobs/:jobId/resume` + checkpoint preservation on interrupted runs in [`training.service.ts`](../../../apps/api/src/modules/training/training.service.ts) & [`training.routes.ts`](../../../apps/api/src/modules/training/training.routes.ts). |
| Image classification baseline & parity benchmark (`§6.5.5`) | `IMPLEMENTED_AND_VERIFIED` | Implemented end-to-end `(1,3,64,64)` Conv2D-GAP CNN training & ONNX opset-13 export (`build_compact_conv_onnx_bytes` in [`training_cnn.py`](../../../services/vision_worker/training_cnn.py)) with ONNX Runtime CPU/CoreML parity (`<= 1e-3`) alongside `classical_logreg_onnx` and `classical_multiscale_mlp_onnx` in [`test_p35_training_foundation.py`](../../../tests/python/test_p35_training_foundation.py) and [`p35-training-foundation.integration.test.ts`](../../../apps/api/test/p35-training-foundation.integration.test.ts). |

---

## 2. Files Changed / Added

- **Database & API Contracts:**
  - [`database/migrations/0018_p35_training_architectures.sql`](../../../database/migrations/0018_p35_training_architectures.sql)
  - [`packages/api-contracts/src/training.ts`](../../../packages/api-contracts/src/training.ts), [`packages/api-contracts/test/contracts.test.ts`](../../../packages/api-contracts/test/contracts.test.ts)
- **Python Vision & Training Stack:**
  - [`services/vision_worker/preprocessing.py`](../../../services/vision_worker/preprocessing.py)
  - [`services/vision_worker/training_cnn.py`](../../../services/vision_worker/training_cnn.py)
  - [`services/vision_worker/training_engine.py`](../../../services/vision_worker/training_engine.py)
  - [`services/vision_worker/pipeline.py`](../../../services/vision_worker/pipeline.py)
  - [`tests/python/test_p35_training_foundation.py`](../../../tests/python/test_p35_training_foundation.py)
- **API Orchestration, Web UI & Tests:**
  - [`apps/api/src/modules/training/snapshot-loader.ts`](../../../apps/api/src/modules/training/snapshot-loader.ts)
  - [`apps/api/src/modules/training/training.runner.ts`](../../../apps/api/src/modules/training/training.runner.ts)
  - [`apps/api/src/modules/training/training.service.ts`](../../../apps/api/src/modules/training/training.service.ts)
  - [`apps/api/src/modules/training/training.routes.ts`](../../../apps/api/src/modules/training/training.routes.ts)
  - [`apps/api/test/p35-training-foundation.integration.test.ts`](../../../apps/api/test/p35-training-foundation.integration.test.ts)
  - [`apps/api/test/runtime-lifecycle.test.ts`](../../../apps/api/test/runtime-lifecycle.test.ts)
  - [`apps/web/src/lib/api.ts`](../../../apps/web/src/lib/api.ts), [`apps/web/src/training/ModelStudioPanel.tsx`](../../../apps/web/src/training/ModelStudioPanel.tsx)
- **Research & Governance Docs:**
  - [`docs/technology/P35_ML_ARCHITECTURE_AND_TRAINING_RESEARCH.md`](../../../docs/technology/P35_ML_ARCHITECTURE_AND_TRAINING_RESEARCH.md)
  - [`implementation/status/PHASE_STATUS.md`](../../status/PHASE_STATUS.md), [`implementation/risks/RISK_REGISTER.md`](../../risks/RISK_REGISTER.md), [`implementation/evidence/phase-35/PHASE_35_COMPLETION_REPORT.md`](PHASE_35_COMPLETION_REPORT.md)

---

## 3. Executed Verification Commands & Observed Results

- `pnpm format:check && just check && just security-full`: **PASS** (`1m39s`)
  - `biome format .` & `biome check .`: `225` files checked, `0` issues.
  - `pnpm -r build` & `pnpm -r typecheck`: clean (`packages/api-contracts`, `apps/api`, `apps/web`).
  - `packages/api-contracts test`: `1` file, `22` tests passed.
  - `apps/web test`: `22` files, `50` tests passed.
  - `apps/api test`: `34` files, `90` tests passed (`70.70s`, `0` failures).
  - `just test-py`: `.venv/bin/ruff check` + `.venv/bin/ruff format --check` (`38` files) + `.venv/bin/pyright` (`0` errors) + `.venv/bin/pytest` (`37 passed` in `1.97s`).
  - `just security`: `gitleaks` (`0` leaks across `56` commits), `osv-scanner` (`0` issues across `283` npm + `65` PyPI), `pnpm audit --prod` (`0` CVEs), `bandit` (`0` issues), `pip-audit --local` (`0` CVEs).

---

## 4. Compatibility, Limitations & Next Step

- **Compatibility:** Expand-only DB migration (`0018_p35_training_architectures.sql`, `18` migrations total); historical `transfer_mobilenet_onnx` rows remain readable and deployable with explicit deprecation warnings.
- **Optional Pretrained Weights Posture:** `pretrained_mobilenet_v3_small_onnx` intentionally refuses silent internet downloads under the `$0`/local-first policy (`PRETRAINED_WEIGHTS_REQUIRED`) until optional `[train]` (`torch`+`torchvision`) and verified local weights are supplied. Real specimen classification accuracy benchmarks remain blocked on owner `P33` physical captures.
- **Next Step:** Review `P35` completion evidence, then proceed to `P36` (Object Detection & Instance-Segmentation Training) upon explicit owner approval.
