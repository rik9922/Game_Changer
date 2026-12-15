# 03 — Existing Phase Status Snapshot & Document Reconciliation

**Authoritative Source Verified:** `implementation/status/PHASE_STATUS.md` at `main` HEAD `4cc9dbdb75f6ea3191625a4e1d89dac272c8860c`.  
**Governance Rule:** Only the human project owner may change a phase to `ACCEPTED`. Phase 0 does **not** alter `PHASE_STATUS.md` rows `P00`–`P40` or self-mark any phase accepted.

---

## 1. Reconciliation Against Stale Target-Doc Boilerplate

The attached `Camera_Intelligence_Platform_Complete_System_Architecture.md` (§1 & §16) contained older boilerplate text stating *"P00–P14 previously reported accepted; P15 authorized; P16–P19 not authorized"*. Actual repository inspection proves the repository is much further along:

| Range | Actual `PHASE_STATUS.md` Status | Count | Reconciliation Notes |
| :--- | :--- | :--- | :--- |
| **`P00`–`P28`** | **`ACCEPTED`** | `29` phases | Owner-approved in `PHASE_STATUS.md` (covering foundation `M00`–`M14`, Media/Quality/Datasets/Training/Deployments `M15`–`M19`, Product Audit `P20`, Studio/UI/ONNX/Annotation/Training Studio `P21`–`P28`). |
| **`P29`–`P40`** | **`READY_FOR_REVIEW`** | `12` phases | Software, CI, benchmarks, and verification suites delivered and recorded; awaiting human owner acceptance decision. **Cannot be self-marked `ACCEPTED`.** |
| **Figma v1 Phases `0`–`8`** (`docs/figma-design-audit/`) | **`READY_FOR_REVIEW`** | `9` design phases | Implemented all 31 Forest/Sage (`#21483C`) artboards in code; interactive authenticated & mobile hardware UI checks recorded `NOT TESTED`. |
| **Next Valid Sequential Phase ID** | **`P41`** | — | New Live Analysis & Redesign phases MUST map to `P41+` without rewriting `P00`–`P40`. |

---

## 2. Detailed `P29`–`P40` `READY_FOR_REVIEW` Snapshot & Honest Blockers

| Phase | Title | Software / CI Verification | Honest Blockers / Remaining Unverified Items |
| :--- | :--- | :--- | :--- |
| **`P29`** | Real-World Domain Pilot Validation & Model Operations | Calibration drift alerting, `REQUIRE_SIGNED_MODEL_DEPLOYMENTS`, abstention gate, `pilot_validation.py` PASS | Physical camera/caliper captures `NOT TESTED` (`P29_DOMAIN_PILOT_REPORT.md`) |
| **`P30`** | Observability, Operational Readiness & Production Local Release | `just check` (120 JS/TS + 32 py), 57-table restore drill, chaos tests, SBOM 286 components PASS | Awaiting owner review |
| **`P31`** | Repository Baseline, CI Recovery & Stabilization | `pnpm` allowBuilds, `uv.lock`, serialized Vitest DB tests, remote CI green PASS | Preserves `P29`/`P30` blockers |
| **`P32`** | Immutable Dataset-to-Training Integrity | Frozen `annotation_version_id` + SHA-256 snapshot loader & leakage guards PASS | Awaiting owner review |
| **`P33`** | Flagship Domain Pilot & Real Dataset Acquisition Foundation | Pilot SOPs, `pilot-metadata` & `pilot-readiness` endpoints & UI PASS | Physical specimen sample acquisition **`BLOCKED_BY_EXTERNAL_INPUT`** |
| **`P34`** | Physical Calibration & Measurement Validation | Calibration math, coordinate system, device/res lock & drift propagation PASS | Physical ChArUco/caliper evidence **`BLOCKED_BY_EXTERNAL_INPUT`** |
| **`P35`** | Modern ML Training Foundation & Classification Pipeline | Migration `0018`, `compact_conv_image_onnx`, `preprocessing.py` parity, checkpoints PASS | Real dataset accuracy contingent on P33 captures |
| **`P36`** | Object Detection & Instance-Segmentation Training | Migration `0019`, `compact_grid_detector_onnx`, `compact_unet_instance_seg_onnx` PASS | Real dense particle accuracy blocked on P33 captures |
| **`P37`** | Anomaly Detection, Capture-Quality Separation & Regression | Migration `0020`, `normal_patch_memory_anomaly_onnx`, `compact_visual_regressor_onnx` PASS | Real defect/regression accuracy **`BLOCKED_BY_EXTERNAL_INPUT`** |
| **`P38`** | Independent Evaluation, Robustness & Model Qualification | Migration `0021`, `evaluation_p38.py`, Wilson CIs, `blocked_synthetic_only` gate PASS | Multi-device field benchmark **`BLOCKED_BY_EXTERNAL_INPUT`** |
| **`P39`** | Flagship Domain Product Completion: Particle Inspection | Extended `particle_inspection.py`, `evidence_taxonomy`, `p39.reproducible_inspection_report.v1` PASS | Real untouched physical specimen holdout **`BLOCKED_BY_EXTERNAL_INPUT`** |
| **`P40`** | Production Hardening, Release Qualification & Scope Review | MIT `LICENSE`, 289-component SBOM, 21 migrations, 59-table restore, `166` JS/TS + `48` py, M5 benchmarks PASS | Physical specimen holdout **`BLOCKED_BY_EXTERNAL_INPUT`**; multi-hour neural soak **`NOT TESTED`**; `[train]` PyTorch MPS absent in base `.venv` |
| **`P24` (Accepted)** | Camera, Mobile Companion & LAN Reliability Hardening | Fake-camera & IndexedDB reload E2E accepted | Physical iPhone/Android hardware LAN runbook (`GAP-11`) remains unexecuted externally (`NOT TESTED`) |

---

## 3. Historical Guardrails Carried Forward

1. Do **not** alter `P00`–`P40` statuses in `implementation/status/PHASE_STATUS.md`.
2. Do **not** falsely mark any industry Pack physically validated while `P33`/`P34`/`P38`/`P39` specimen captures remain `BLOCKED_BY_EXTERNAL_INPUT`.
3. Preserve all `P00`–`P40` API/DB/ML contracts using strict Expand -> Migrate -> Contract discipline.
