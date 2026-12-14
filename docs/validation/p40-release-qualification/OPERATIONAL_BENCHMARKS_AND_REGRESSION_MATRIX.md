# P40 Full Regression Matrix & Target-Machine Operational Validation (`§6.10.1` & `§6.10.2`)

**Measurement Host:** `macOS-27.2.1-arm64-arm-64bit`, `10` CPU cores, `16 GB` unified memory budget  
**Verification Date:** `2026-12-14` (`fc1f7c5` + P40 verification drills)

---

## 1. Full 20-Capability Regression Matrix (`§6.10.1`)

| # | Capability | Authoritative Verified Suites | Status |
| ---: | :--- | :--- | :--- |
| 1 | **Capture** | `capture-sessions.integration.test.ts`, `camera-utils.test.ts`, `phase3-workspace-capture.test.tsx` | **PASS** |
| 2 | **Device pairing** | `device-pairing.integration.test.ts`, `qr-code.test.ts`, `phase7-mobile-companion.test.tsx` | **PASS** |
| 3 | **Upload & interrupted transfer recovery** | `media-ingestion.integration.test.ts`, `upload-concurrency.test.ts`, `pending-upload-store.test.ts`, `resumable-upload.test.ts` | **PASS** |
| 4 | **Media verification** | `media-asset-manager.integration.test.ts`, `media-validation.test.ts`, `media-storage.test.ts`, `test_media_probe.py` | **PASS** |
| 5 | **Quality & derivatives** | `quality-restoration.integration.test.ts`, `quality-api.test.ts`, `test_quality_restoration.py`, `phase4-image-intelligence.test.tsx` | **PASS** |
| 6 | **Calibration** | `calibration-measurement.integration.test.ts`, `calibration-math.test.ts`, `p34-calibration-validation.integration.test.ts`, `test_calibration_measurement.py`, `test_pilot_validation.py` | **PASS** |
| 7 | **Task Pack execution** | `task-packs.integration.test.ts`, `task-packs-validator.test.ts`, `test_task_pack_runtime.py`, `test_declarative_pipeline.py`, `p39-particle-e2e.integration.test.ts` | **PASS** |
| 8 | **Dataset curation** | `datasets-curation.integration.test.ts`, `p32-dataset-training-integrity.integration.test.ts`, `p32-dataset-training-integrity.unit.test.ts`, `p33-particle-pilot-foundation.integration.test.ts`, `test_dataset_hashing.py` | **PASS** |
| 9 | **Annotation** | `reviews-exports.integration.test.ts`, `test_grabcut_assist.py`, `p36-detection-segmentation.integration.test.ts`, `phase5-review-ml-workflows.test.tsx` | **PASS** |
| 10 | **Training** | `training-evaluation.integration.test.ts`, `p35-training-foundation.integration.test.ts`, `p36-detection-segmentation.integration.test.ts`, `p37-anomaly-quality-regression.integration.test.ts`, `test_training_engine.py`, `test_p35_training_foundation.py`, `test_p36_detection_segmentation.py`, `test_p37_anomaly_quality_regression.py` | **PASS** |
| 11 | **Evaluation** | `p38-evaluation-qualification.integration.test.ts`, `test_p38_evaluation_and_qualification.py` | **PASS** |
| 12 | **Model approval** | `deployments-lineage.integration.test.ts`, `p38-evaluation-qualification.integration.test.ts` (`422 QUALIFICATION_GATE_FAILED` / `blocked_synthetic_only`) | **PASS** |
| 13 | **Deployment** | `deployments-lineage.integration.test.ts`, `p35-training-foundation.integration.test.ts`, `p36-detection-segmentation.integration.test.ts`, `p37-anomaly-quality-regression.integration.test.ts`, `deployments-api.test.ts` | **PASS** |
| 14 | **Rollback** | `deployments-lineage.integration.test.ts` (versioned deployment transitions, atomic retire + rollback audit events) | **PASS** |
| 15 | **Review** | `reviews-exports.integration.test.ts`, `particle-inspection.integration.test.ts`, `p39-particle-e2e.integration.test.ts`, `phase5-review-ml-workflows.test.tsx` | **PASS** |
| 16 | **Export** | `reviews-exports.integration.test.ts`, `export-render.test.ts`, `p39-particle-e2e.integration.test.ts` (`json`, `csv`, `html`, `pdf`, `overlay_png`) | **PASS** |
| 17 | **Collaboration** | `collaboration-sync.integration.test.ts`, `offline-store.test.ts` | **PASS** |
| 18 | **Offline behaviour** | `pwa-resilience.test.ts`, `offline-store.test.ts`, `pending-upload-store.test.ts`, `phase7-mobile-companion.test.tsx` | **PASS** |
| 19 | **Diagnostics** | `api.integration.test.ts`, `runtime-lifecycle.test.ts`, `phase6-governance-operations.test.tsx`, `test_otel_traces.py` | **PASS** |
| 20 | **Backup and recovery** | `./scripts/release/upgrade.sh --cleanup-backup` (SHA-256 verification + isolated 59-table PostgreSQL restore verified), `p30-chaos-recovery.integration.test.ts` | **PASS** |

*Physical Field Holdout Disclosure:* Real specimen captures and live hardware mobile-phone LAN testing (`P29`/`P33`/`P34`/`P38`/`P39`) remain `BLOCKED_BY_EXTERNAL_INPUT` pending owner hardware/specimen execution.

---

## 2. Measured Target-Machine Operational Benchmarks (`§6.10.2`)

All figures below were measured directly on `macOS-27.2.1-arm64` (`10` CPU cores, Python `3.12.14`, OpenCV `5.1.0`, NumPy `2.5.5`, ONNX Runtime `1.32.0`, Node `v26.7.0`, PostgreSQL 17):

| Measurement Area | Measured Value | Measurement Context / Command |
| :--- | :--- | :--- |
| **API Cold Startup** | `381.64 ms` | `buildApp()` + plugin/router initialization (`apps/api/dist/app.js`) |
| **`/health/ready` Probe** | `200 OK`, `178.14 ms` initial (`7.56 ms` Fastify request time) | Local PostgreSQL 17 + disk readiness probe |
| **API Node Process RSS** | `185.98 MB` | Resident set size after cold boot & readiness check |
| **Runtime Capability Detection** | `11.08 ms` | `detect_runtime_capabilities()` (`arm64`, 10 cores) |
| **MPS / Accelerator Availability** | ONNX `CoreMLExecutionProvider` available (`false` fallback on tested ReLU graph); PyTorch MPS `false` (`[train]` extra not installed in base `.venv`, CPU fallback active) | `pnpm worker:benchmark` + target probe |
| **ONNX Model Load Latency** | `1.63 ms` (CPU EP), `68.52 ms` (CoreML EP) | Minimal `(1,3,224,224)` ONNX graph (`pnpm worker:benchmark`) |
| **ONNX Inference Latency** | `0.01 ms` (CPU EP), `0.22 ms` (CoreML EP); `max_abs_diff = 0.000244` (`<= 1e-3`) | Mean of 20 warm iterations |
| **OpenCV Inference Latency (`run_baseline_inspection`)** | `640×480`: `2.70 ms` cold / `1.50 ms` warm (`665.41 FPS`)<br>`1280×720`: `5.15 ms` / `4.15 ms` (`240.74 FPS`)<br>`1920×1080`: `15.06 ms` / `8.53 ms` (`117.24 FPS`) | Synthetic 4-circle fixtures via `pnpm worker:benchmark` |
| **Large-Media Behavior (`4000×3000`, `12 MP`)** | `456.53 ms` (`20/20` circles detected; `downscaled_for_memory_budget` flag emitted, inverse scale restored for calibrated sizes) | `dispatch_task_pack("particle-inspection")` with `max_pixels = 4_000_000` |
| **Bounded Training (`compact_conv_image_onnx`)** | `110.20 ms` (10 epochs, `16` images at `64×64`, CPU) | `run_training_pipeline()` synthetic benchmark |
| **Python Worker RSS Footprint** | `164.25 MB` (benchmark runner) / `577.50 MB` (`3.5%` of `16 GB` unified memory after 12 MP inspect + CNN train) | `get_process_rss_mb()` |
| **Queue Behavior & Worker Crash Recovery** | PostgreSQL `SKIP LOCKED` single-active heavy compute slot (`runtime_resource_slots`), lease reclamation after expiry, graceful cancellation & retry backoff | `p30-chaos-recovery.integration.test.ts`, `jobs-orchestration.integration.test.ts` |
| **Storage Footprint** | `apps/web/dist`: `1.2 MB`, `apps/api/dist`: `1.2 MB`, `packages/api-contracts/dist`: `584 KB`, `SBOM.cdx.json`: `88 KB`, dev `var/`: `26 MB` | `du -sh` after release build & backup cleanup |
| **Backup / Clean Restore** | `21/21` migrations applied (`0` pending), SHA-256 verified, **59 PostgreSQL tables** restored into `camera_intel_restore_verify` | `./scripts/release/install-and-verify.sh` & `./scripts/release/upgrade.sh --cleanup-backup` |
| **Long-Running Stability** | Short 30 s sustained CV soak passed (`1,542` iterations, drift `0.988`, peak `138.3 MB`). **Multi-hour continuous neural-network thermal soak remains `NOT TESTED`.** | Recorded transparently without extrapolation |
