# P33 Real-Data Completeness Report (`§6.3.6` / `§6.3.7`)

**Report ID:** `p33.completeness.initial`  
**Overall Gate Status:** `BLOCKED_BY_EXTERNAL_INPUT` (`incomplete_pending_physical_captures`)  
**Software & Acquisition Infrastructure Status:** `IMPLEMENTED_AND_VERIFIED` (`PUT /api/v1/assets/:assetId/pilot-metadata`, `GET /api/v1/projects/:projectId/pilot-readiness`, Capture Studio + Dataset Studio UI panels)

---

## 1. Honest Inventory of Current Physical Pilot Evidence

| Metric | Observed Count | Gate Requirement (`§6.3.7`) | Status |
| :--- | :---: | :---: | :--- |
| Verified real physical specimen captures (`is_synthetic_debug = false`) | **0** | Minimum 15 distinct physical specimens / batches (`>= 2` captures/specimen) | `BLOCKED_BY_EXTERNAL_INPUT` |
| Synthetic / debugging fixtures present in automated tests | Test-only (`tmp` DBs) | Excluded from real pilot completeness | `EXCLUDED_FROM_VALIDATION` |
| Captures with `physical_reference_record` (manual tally / seeded count) | **0** | 100% of pilot captures with physical ground truth | `BLOCKED_BY_EXTERNAL_INPUT` |
| Approved annotations on real physical captures | **0** | 100% verified/approved per [`GROUND_TRUTH_AND_ANNOTATION_SPEC.md`](GROUND_TRUTH_AND_ANNOTATION_SPEC.md) | `BLOCKED_BY_EXTERNAL_INPUT` |
| Active `training_authorizations` on real pilot data | **0** | Explicit grant on all pilot assets/project | `BLOCKED_BY_EXTERNAL_INPUT` |
| Published leakage-resistant real dataset snapshot (`test` untouched holdout) | **0** | Published immutable snapshot with untouched `test` holdout (`>= 3` physical specimens) | `BLOCKED_BY_EXTERNAL_INPUT` |

---

## 2. Software Foundation Verification

While physical captures cannot be fabricated (`§6.3.6`), the platform now provides end-to-end schema validation, UI collection fields, acquisition grouping (`specimen_id`, `batch_id`, `scene_id`, `video:`), immutable `P32` snapshot reconstruction, and a live readiness evaluator (`GET /api/v1/projects/:projectId/pilot-readiness`) that distinguishes real captures from synthetic test artifacts and blocks `ready_for_validation` until real physical evidence is ingested and verified.

---

## 3. Next Owner Actions to Unblock Physical Validation

1. Select host dry granular material & visually distinct foreign-object class per [`PARTICLE_PILOT_PROBLEM_SPEC.md`](PARTICLE_PILOT_PROBLEM_SPEC.md).
2. Capture real tray specimens & repeat views following [`CAPTURE_SOP.md`](CAPTURE_SOP.md) (recording `specimen_id`, `batch_id`, `acquisition_protocol_id = p33.particle_tray.v1`, and `physical_reference_record` in Capture Studio or Dataset Studio).
3. Complete human annotation + dual verification, publish an immutable dataset version with untouched `test` holdout, and confirm `GET /api/v1/projects/:projectId/pilot-readiness` transitions from `incomplete_pending_physical_captures` to `ready_for_validation` before executing `P34` physical calibration/caliper benchmarks.
