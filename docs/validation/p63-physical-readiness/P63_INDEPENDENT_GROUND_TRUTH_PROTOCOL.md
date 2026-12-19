# P63 Independent Ground-Truth & Adjudication Protocol

- **Protocol ID:** `p63.ground_truth_and_adjudication.v1`
- **Core Scientific Rule (`§12.2`):** **A model or Classical CV pipeline cannot validate itself.** Reference counts, dimensions, calibration checks, and defect labels MUST be measured independently by human experts or calibrated physical instruments **without reading or backfilling model outputs**.

---

## 1. Approved Reference Methods by Measurement Target

| Target Domain & Metric | Reference Method ID | Independent Procedure & Instrument | Output CSV Template |
|---|---|---|---|
| **Granular Particle Count** | `manual_physical_tally` | Operator spreads tray sample on gridded mat *before* or *after* imaging and performs **two independent tallies** (`rater_a_count`, `rater_b_count`) using a mechanical/digital tally counter. | [`particle_ground_truth.template.csv`](../../../data/templates/p63/particle_ground_truth.template.csv) |
| **Foreign-Object Presence & Count** | `seeded_contaminant_count` | Operator weighs/counts exact integer `expected_foreign_count` of distinguishable contaminants with tweezers prior to dispersion and verifies full physical recovery post-capture. | [`particle_ground_truth.template.csv`](../../../data/templates/p63/particle_ground_truth.template.csv) |
| **Particle 2D Physical Size (`mm`)** | `digital_caliper_micrometer` | Minimum `15` isolated particles per validation lot measured along major & minor axes with a calibrated digital caliper (`±0.02 mm` resolution, zeroed before session) and mapped to grain IDs. | [`particle_ground_truth.template.csv`](../../../data/templates/p63/particle_ground_truth.template.csv) |
| **Granular Particle Size Distribution (PSD)** | `sieve_or_certified_instrument` | Multi-mesh test sieves (dry stack) or certified optical particle analyzer across bulk lot to compare `D10`/`D50`/`D90` trends (noting 2D single-view silhouette limitations honestly). | [`particle_ground_truth.template.csv`](../../../data/templates/p63/particle_ground_truth.template.csv) |
| **Microscopy / High-Mag Scale** *(future/research)* | `stage_micrometer` | NIST-traceable or certified glass stage micrometer (`0.01 mm` divisions) photographed at identical objective/focus prior to specimen slides. | [`calibration_reference_measurements.template.csv`](../../../data/templates/p63/calibration_reference_measurements.template.csv) |
| **Manufacturing Surface Defect Labels & Masks** | `expert_manufacturing_defect_review` | Two independent quality inspectors (`inspector_a_label`, `inspector_b_label`: `normal` vs `anomalous` + `defect_type`) classify parts physically + verify polygon/pixel mask boundaries on high-res originals; adjudicator resolves ties (`adjudicated_label`). | [`manufacturing_defect_ground_truth.template.csv`](../../../data/templates/p63/manufacturing_defect_ground_truth.template.csv) |
| **Calibration Target Check** | `certified_reference_scale` | Independent check object of known length (`certified_reference_mm`, distinct from the solve target) placed at working bench distance to measure `abs_error_mm` against reported `± uncertainty_mm`. | [`calibration_reference_measurements.template.csv`](../../../data/templates/p63/calibration_reference_measurements.template.csv) |

---

## 2. Inter-Rater Agreement & Quality Acceptance Thresholds

The executable evaluator in [`physical_validation.py`](../../../services/vision_worker/physical_validation.py) enforces and reports these metrics directly:

1. **Manual Count Double-Tally Agreement (`manual_physical_tally`):**
   - `abs(rater_a_count - rater_b_count) <= max(1, round(0.05 * adjudicated_particle_count))`.
   - Any specimen exceeding `5%` disagreement triggers mandatory third re-count before inclusion in `P63-B` holdout evaluation.
2. **Manufacturing Defect Classification Inter-Rater Reliability (`compute_cohens_kappa`):**
   - Compute Cohen's Kappa ($\kappa$) between `inspector_a_label` and `inspector_b_label`.
   - Target dataset-level $\kappa \ge 0.80$ before accepting label noise as low; all disagreements must contain explicit `adjudication_notes` and resolved `adjudicated_label`.
3. **Digital Spatial Annotation Agreement (Subsampled `>= 10%` or `>= 5` shared frames):**
   - Polygon / mask **IoU `>= 0.70`** between annotators.
   - `100%` exact integer agreement on `expected_foreign_count`.
4. **Physical Metrology Calibration Tolerance (`evaluate_calibration_reference_gt`):**
   - Check object `abs_error_mm <= max(0.15, reported_uncertainty_mm)` and calibration RMS reprojection error `<= 0.5 px`.
   - At least `>= 90%` of measured `caliper` dimensions must fall within the platform's reported calibrated error interval (`within_uncertainty_rate`), or else `planar_mm` claims remain restricted.

---

## 3. Hard Prohibition on Circular Validation

Every row in `physical_capture_manifest.json` and every CSV template carries `independent_of_model`. `validate_physical_bundle()` in [`physical_validation.py`](../../../services/vision_worker/physical_validation.py) **rejects any bundle (`INDEPENDENT_GT_VIOLATION`)** where any specimen sets `independent_of_model` to anything other than `true`.
