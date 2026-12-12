# P29 Domain Pilot Scientific Validation Report

**Status:** `BLOCKED — AWAITING OWNER DOMAIN SELECTION & PHYSICAL CAPTURES`  
**Prerequisites Completed:** `P24`, `P26`, `P28` accepted; P29 software gates (calibration drift alerting, strict `REQUIRE_SIGNED_MODEL_DEPLOYMENTS=true` enforcement + rollback drill, calibrated confidence abstention threshold gate, and `pilot_validation.py` evaluation harness) verified.

---

## 1. Required Human Owner Decisions (`P29.md`)

Per `docs/p20-audit-and-roadmap/phase-instructions/P29.md` and `AGENTS.md` Scientific Integrity rules, synthetic PNGs must never be presented as real-world validation. Physical execution of the pilot requires owner confirmation on:

1. **Target Pilot Domain** (e.g., Particle & Aggregate Size QC, Leaf/Crop Defect Inspection, PCB/Surface Scratch Inspection, or Laboratory Slide Inspection).
2. **Physical Sample Acquisition Plan** (real MacBook / paired smartphone camera captures under controlled lighting + verified open-licensed `Apache-2.0` / `CC0` external reference data).
3. **Physical Reference Target & Ground Truth** (printed ChArUco / checkerboard calibration target + caliper/ruler physical measurements in `mm` for RMSE & uncertainty verification).

---

## 2. Measurement & Validation Sections (Pending Real Captures)

| Section | Classification | Notes |
| :--- | :--- | :--- |
| Physical Camera ChArUco Calibration & Drift Alerting | **NOT TESTED** (Software drift gate **PASS**) | Server-side age/residual drift alerts verified via tests; physical camera captures pending. |
| Physical Caliper `mm ± sigma` RMSE Benchmark | **NOT TESTED** | `vision_worker.pilot_validation.compute_physical_caliper_benchmark` ready for physical CSV/JSON inputs. |
| Independent Real Holdout Evaluation & Abstention Curve | **NOT TESTED** (Abstention gate **PASS**) | Confidence abstention (`status: insufficient_evidence`) and `sweep_abstention_thresholds` verified; real holdout captures pending. |
| Strict `REQUIRE_SIGNED_MODEL_DEPLOYMENTS=true` & Rollback Drill | **PASS** (API Integration Test) | Verified unsigned rejection (`422 UNSIGNED_MODEL_BLOCKED`), signed ONNX deploy, abstention threshold enforcement, and rollback in `p29-model-ops.integration.test.ts`. |
