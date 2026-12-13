# P33 Physical Ground-Truth & Annotation Specification

**Spec ID:** `p33.ground_truth_and_annotation.v1`  
**Phase:** `P33` — Flagship Domain Pilot and Real Dataset Acquisition Foundation  

---

## 1. Physical Ground-Truth Reference SOP (`§6.3.2`)

Synthetic image counts never qualify as physical validation. For every real tray specimen (`specimen_id`), record a structured `physical_reference_record` using one of these owner-verified reference methods:

| Reference Method ID | Procedure | Applicable Targets |
| :--- | :--- | :--- |
| `manual_physical_tally` | Operator spreads particles on a gridded sorting mat *before* or *after* photography, manually counts every visible grain using a mechanical tally counter twice (repeat count within `0` discrepancy), and records integer `expected_particle_count`. | Host granular counts (`<= 250` grains per tray recommended for error-free manual tally). |
| `seeded_contaminant_count` | Operator physically counts and places an exact integer `expected_foreign_count` of distinguishable foreign objects onto the tray prior to imaging, then physically verifies recovery count afterward. | Foreign-object detection & precision/recall evaluation. |
| `calibrated_reference_instrument` | For planar 2D size distribution (`P34`), individual isolated grains (at least 15 across size range) are measured physically with a calibrated digital caliper (`±0.02 mm` resolution) along major/minor axes and keyed to specimen location. | Physical `planar_mm` measurement validation (`P34`). |

**Strict Integrity Rule:** If physical tally was not performed, leave `expected_particle_count` / `expected_foreign_count` unset (`null`) — never backfill reference counts from software detector outputs.

---

## 2. Digital Image Annotation Standard (`§6.3.4`)

All image annotations are created against verified originals (`asset_annotations` -> `asset_annotation_versions`) and staged as `draft` until human-approved (`verified` / `approved`).

### 2.1 Label Taxonomy

| Label | Annotation Type | Usage Rule |
| :--- | :--- | :--- |
| `granular_particle` | `polygon` / `instance_mask` / `bbox` | Individual visible host particle. Draw tight contour around visible grain perimeter excluding cast shadow. |
| `foreign_object` | `polygon` / `bbox` | Individually distinguishable non-target contaminant object. |
| `occluded_cluster` | `polygon` / `bbox` | Touching/overlapping clump whose individual grain boundaries cannot be visually separated with certainty; excluded from clean isolated-grain size stats. |
| `uncertain_boundary` | `polygon` | Edge or partial-contrast region where boundary precision is uncertain. |
| `defocus_blur_region` | `polygon` | Localized out-of-focus zone (e.g., warp near tray rim). |
| `out_of_scope_artifact` | `polygon` | Tray scratches, glare spots, shadows, or stacked multi-layer piles outside valid monolayer scope. |
| `clean_tray` / `contaminated_tray` | `classification` | Optional image-level screening label for binary classifier pilots only (`classification` datasets must never consume `bbox`/`polygon` payloads). |

### 2.2 Boundary & Visibility Rules

1. **Cast shadows:** Never include a particle's drop shadow inside its polygon/bounding box; trace the illuminated object silhouette.
2. **Edge clipping:** Particles cut by the image border (`< 50%` estimated visible body) should not be annotated as complete particles for size distributions; tag them `out_of_scope_artifact` or omit from size-calibrated targets while documenting border exclusion.
3. **Overlap / touching grains:** When two grains touch lightly along a clear neck, draw separate instance polygons per visible grain; when stacked (`> 25%` occluded), label the clump `occluded_cluster`.

### 2.3 Review & Inter-Annotator Agreement Gate

- Every candidate image requires independent reviewer verification (`verification_status = 'approved'` or `'verified'`) by a second member or documented lead check before dataset inclusion.
- Where multiple annotators label the same calibration subset (minimum `10%` or `5` shared images):
  - Bounding-box / polygon **IoU agreement `>= 0.70`**.
  - Per-image `granular_particle` count agreement within **`±5%` (or `±1` grain for counts `< 20`)** and exact **`100%` foreign-object count agreement**.
- Discrepancies exceeding these thresholds trigger mandatory adjudication (`rejected` or corrected `human_corrected` new annotation version).
