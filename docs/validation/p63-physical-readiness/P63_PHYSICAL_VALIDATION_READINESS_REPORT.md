# P63 Physical Validation Readiness Report (`P63-A` vs `P63-B`)

- **Report Schema:** `p63.readiness_report.v1`
- **Generated From:** [`p63_readiness_report.json`](../../../implementation/evidence/phase-63/p63_readiness_report.json) via [`run_p63_physical_validation_harness.py`](../../../scripts/validation/run_p63_physical_validation_harness.py)
- **`P63-A` Readiness State:** **`READY`** (`10 / 10` prerequisites verified on disk)
- **`P63-B` Physical Execution State:** **`BLOCKED_BY_EXTERNAL_INPUT`** *(awaiting real specimens and independent reference instruments; zero fabricated Tier 2 metrics)*

---

## 1. `P63-A` Readiness Verification Checklist

| Gate Item | Verified File / Contract | Status |
|---|---|---|
| Physical Capture SOP (`p63.physical_validation.v1`) | [`P63_PHYSICAL_CAPTURE_SOP.md`](P63_PHYSICAL_CAPTURE_SOP.md) | `PASS` |
| Independent Ground-Truth Protocol (`p63.ground_truth_and_adjudication.v1`) | [`P63_INDEPENDENT_GROUND_TRUTH_PROTOCOL.md`](P63_INDEPENDENT_GROUND_TRUTH_PROTOCOL.md) | `PASS` |
| Device & Hardware Execution Runbook | [`P63_DEVICE_AND_HARDWARE_RUNBOOK.md`](P63_DEVICE_AND_HARDWARE_RUNBOOK.md) | `PASS` |
| Custody & Ground-Truth Templates (`4/4` files) | [`data/templates/p63/`](../../../data/templates/p63/physical_capture_manifest.template.json) | `PASS` |
| PostgreSQL Acquisition-Group Schema (`mediaAcquisitionGroups`, `acquisitionGroupKey`) | [`schema.ts`](../../../apps/api/src/db/schema.ts) (`P32`/`P33`) | `PASS` |
| Versioned Domain Task Packs | [`particle-inspection@0.1.0`](../../../task-packs/particle-inspection/pack.json) & [`manufacturing-surface-inspection@0.1.0`](../../../task-packs/manufacturing-surface-inspection/pack.json) | `PASS` |
| Camera Calibration & Uncertainty Solver | [`calibration.py`](../../../services/vision_worker/calibration.py) (`P34`) | `PASS` |
| Physical Validation Engine (`physical_validation.py`) | [`physical_validation.py`](../../../services/vision_worker/physical_validation.py) | `PASS` |
| CLI Validation Harness (`run_p63_physical_validation_harness.py`) | [`run_p63_physical_validation_harness.py`](../../../scripts/validation/run_p63_physical_validation_harness.py) | `PASS` |
| Automated Positive + Negative Guard Suite | [`test_p63_physical_validation_readiness.py`](../../../tests/python/test_p63_physical_validation_readiness.py) (`4 passed`) | `PASS` |

---

## 2. Dry-Run Harness Exercise vs `P63-B` Block Boundary

- Automated tests exercised `run_bundle_evaluation(..., allow_dry_run=True)` against isolated Tier 0 dry-run particle & manufacturing bundles, verifying double-tally agreement, caliper error vs reported uncertainty, inspector Cohen's kappa ($\kappa = 1.0$), SHA-256 verification, cross-split `acquisition_group_key` leakage rejection, and circular GT (`independent_of_model != true`) rejection.
- Without `--allow-dry-run`, `validate_physical_bundle()` rejects fixture bundles with `DRY_RUN_NOT_TIER2_PHYSICAL` so synthetic/dry-run validation can never count as `P63-B`.
- **`P63-B` remains `BLOCKED_BY_EXTERNAL_INPUT`** until physical grain/manufactured specimens and independent reference measurements are captured under [`P63_PHYSICAL_CAPTURE_SOP.md`](P63_PHYSICAL_CAPTURE_SOP.md) into `data/external/physical_specimens/`.
