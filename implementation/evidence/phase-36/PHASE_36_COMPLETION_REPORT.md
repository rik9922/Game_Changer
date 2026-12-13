# Phase 36 Completion Report — Object Detection & Instance-Segmentation Training (`P36`)

**Phase:** `P36` — Object Detection and Instance-Segmentation Training (`§6.6`)  
**Starting Baseline:** [`7dbcf26`](https://github.com/rik9922/Game_Changer/commit/7dbcf26) (`P34`/`P35` verification hardening commit after [`db682ad`](https://github.com/rik9922/Game_Changer/actions/runs/49109544076))  
**Status:** `READY_FOR_REVIEW`

---

## 1. Requirements Addressed & Classification (`Section 7.6`)

| Requirement (`§6.6`) | Classification | Evidence / Notes |
| :--- | :--- | :--- |
| Compact detection & segmentation architecture research (`§6.6.1`) | `IMPLEMENTED_AND_VERIFIED` | Documented small-object, overlapping-particle, resolution, CPU/MPS, memory, ONNX export, and commercial licence evaluation in [`P36_DETECTION_SEGMENTATION_ARCHITECTURE_RESEARCH.md`](../../../docs/technology/P36_DETECTION_SEGMENTATION_ARCHITECTURE_RESEARCH.md); explicitly rejected `AGPL-3.0` (`ultralytics`) and kept high-capacity optional `[train]` backbones non-mandatory with zero auto-downloads. |
| Object detection end-to-end workflow (`§6.6.2`) | `IMPLEMENTED_AND_VERIFIED` | Extended [`annotation-validation.ts`](../../../apps/api/src/modules/datasets/annotation-validation.ts) & [`snapshot-loader.ts`](../../../apps/api/src/modules/training/snapshot-loader.ts) to reconstruct frozen `bbox`/`polygon` annotations for `detection` snapshots; implemented synchronized box/polygon train-only horizontal-flip & brightness augmentation (`augment_spatial_sample_train_only`), `(1, 3, 128, 128)` `compact_grid_detector_onnx` Conv2D SGD+momentum trainer, opset-13 ONNX export (`build_compact_grid_detector_onnx_bytes`), shared `decode_grid_detector_outputs` + greedy NMS in [`training_det_seg.py`](../../../services/vision_worker/training_det_seg.py), [`training_engine.py`](../../../services/vision_worker/training_engine.py), [`pipeline.py`](../../../services/vision_worker/pipeline.py), [`worker.py`](../../../services/vision_worker/worker.py), and [`deployments.service.ts`](../../../apps/api/src/modules/deployments/deployments.service.ts). |
| Instance-segmentation end-to-end workflow (`§6.6.3`) | `IMPLEMENTED_AND_VERIFIED` | Reconstructs frozen `polygon`/`instance_mask`/`semantic_mask` targets (`snapshot-loader.ts`); implemented `(1, 3, 128, 128) -> (1, 1 + C, 64, 64)` U-Net encoder-decoder (`Conv -> Relu -> Resize -> Add -> Conv`) `compact_unet_instance_seg_onnx` trained with BCE + Dice + CE, distance-transform watershed instance splitting (`_split_touching_instances`), polygon contour extraction, and PNG overlay rendering (`overlay_png_base64`). |
| Spatial evaluation metrics & honest mask IoU (`§6.6.4`) | `IMPLEMENTED_AND_VERIFIED` | Implemented `evaluate_spatial_samples` computing `precision`, `recall`, `f1`, `ap_50`, `ap_75`, `map_50_95`, `count_mae`, `count_bias`, `foreign_object_fp_rate`, `abstention_rate`, latency (`mean_ms`, `p50_ms`, `p95_ms`), and true pixel-level mask IoU (`mask_iou_method: "pixel_intersection_over_union"`, never box IoU). Updated [`ModelStudioPanel.tsx`](../../../apps/web/src/training/ModelStudioPanel.tsx) to surface spatial metrics & unsupported task warnings. |
| Full E2E lifecycle & visible unsupported task gate (`§6.6.5`) | `IMPLEMENTED_AND_VERIFIED` | Verified full `Dataset -> Annotation Validation -> Training -> Evaluation -> Approval -> Deployment -> Deployed Inference -> Human Review` for both detection and instance segmentation in [`p36-detection-segmentation.integration.test.ts`](../../../apps/api/test/p36-detection-segmentation.integration.test.ts) & [`test_p36_detection_segmentation.py`](../../../tests/python/test_p36_detection_segmentation.py). Confirmed `regression` (`landmark`) & cross-task combinations reject cleanly (`422 UNSUPPORTED_TASK_ANNOTATION_COMBINATION`). |
| Real dense specimen validation (`§6.6.5`) | `BLOCKED_BY_EXTERNAL_INPUT` | Software, ONNX parity, and synthetic spatial shape tests pass; validation on real physical crowded granular images awaits owner `P33` real dataset acquisition. |

---

## 2. Files Changed / Added

- **Database & API Contracts:**
  - [`database/migrations/0019_p36_detection_segmentation_training.sql`](../../../database/migrations/0019_p36_detection_segmentation_training.sql)
  - [`packages/api-contracts/src/training.ts`](../../../packages/api-contracts/src/training.ts)
- **Python Spatial Training, Inference & Pipeline:**
  - [`services/vision_worker/preprocessing.py`](../../../services/vision_worker/preprocessing.py) (`p36.rgb_tensor_128x128_unit.v1`)
  - [`services/vision_worker/training_det_seg.py`](../../../services/vision_worker/training_det_seg.py)
  - [`services/vision_worker/training_engine.py`](../../../services/vision_worker/training_engine.py)
  - [`services/vision_worker/pipeline.py`](../../../services/vision_worker/pipeline.py)
  - [`services/vision_worker/worker.py`](../../../services/vision_worker/worker.py)
  - [`tests/python/test_p36_detection_segmentation.py`](../../../tests/python/test_p36_detection_segmentation.py)
- **Backend API, Deployments & Web UI:**
  - [`apps/api/src/modules/datasets/annotation-validation.ts`](../../../apps/api/src/modules/datasets/annotation-validation.ts)
  - [`apps/api/src/modules/training/training.runner.ts`](../../../apps/api/src/modules/training/training.runner.ts)
  - [`apps/api/src/modules/training/snapshot-loader.ts`](../../../apps/api/src/modules/training/snapshot-loader.ts)
  - [`apps/api/src/modules/deployments/deployments.service.ts`](../../../apps/api/src/modules/deployments/deployments.service.ts)
  - [`apps/api/test/p36-detection-segmentation.integration.test.ts`](../../../apps/api/test/p36-detection-segmentation.integration.test.ts)
  - [`apps/api/test/runtime-lifecycle.test.ts`](../../../apps/api/test/runtime-lifecycle.test.ts)
  - [`apps/web/src/training/ModelStudioPanel.tsx`](../../../apps/web/src/training/ModelStudioPanel.tsx)
- **Research & Governance Docs:**
  - [`docs/technology/P36_DETECTION_SEGMENTATION_ARCHITECTURE_RESEARCH.md`](../../../docs/technology/P36_DETECTION_SEGMENTATION_ARCHITECTURE_RESEARCH.md)
  - [`implementation/status/PHASE_STATUS.md`](../../status/PHASE_STATUS.md), [`implementation/risks/RISK_REGISTER.md`](../../risks/RISK_REGISTER.md), [`implementation/evidence/phase-36/PHASE_36_COMPLETION_REPORT.md`](PHASE_36_COMPLETION_REPORT.md)

---

## 3. Executed Verification Commands & Observed Results

- `pnpm format:check && just check && just security-full`: **PASS** (`1m41s`)
  - `biome format .` & `biome check .`: `226` files checked, `0` issues.
  - `pnpm -r build` & `pnpm -r typecheck`: clean (`packages/api-contracts`, `apps/api`, `apps/web`).
  - `packages/api-contracts test`: `1` file, `22` tests passed.
  - `apps/web test`: `22` files, `50` tests passed.
  - `apps/api test`: `35` files, `91` tests passed (`74.21s`, `0` failures).
  - `just test-py`: `.venv/bin/ruff check` + `.venv/bin/ruff format --check` (`40` files) + `.venv/bin/pyright` (`0` errors, `0` warnings) + `.venv/bin/pytest` (`41 passed in 2.53s`).
  - `just security`: `gitleaks` (`0` leaks across `58` commits), `osv-scanner` (`0` issues across `283` npm + `65` PyPI), `pnpm audit --prod` (`0` CVEs), `bandit` (`0` issues), `pip-audit --local` (`0` CVEs).

---

## 4. Compatibility, Limitations & Next Step

- **Compatibility:** Expand-only DB migration (`0019_p36_detection_segmentation_training.sql`, `19` migrations total); all `P00`–`P35` classification, calibration, dataset-integrity, deployment, and UI workflows pass cleanly.
- **Scope & Scientific Boundaries:** `compact_grid_detector_onnx` (`16x16` grid) and `compact_unet_instance_seg_onnx` (`64x64` mask output) provide verified local CPU/ONNX baselines within `< 150 MB` RSS; `regression` (`landmark`) remains visibly unsupported (`422 UNSUPPORTED_TASK_ANNOTATION_COMBINATION`). Real accuracy benchmarking on crowded field particles awaits external specimen capture (`P33`/`P38`).
- **Next Step:** Review `P36` completion evidence, mark `P36` as `ACCEPTED` if satisfied, and authorize `P37` before starting implementation.
