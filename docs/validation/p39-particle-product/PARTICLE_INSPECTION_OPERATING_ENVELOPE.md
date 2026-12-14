# Particle & Material Inspection — Operating Envelope & Validation Gate (`P39`)

**Scope:** `particle-inspection` (`v0.1.0`) flagship domain workflow, reproducible provenance reporting, calibration enforcement, and human-in-the-loop review on the local-first Camera Intelligence Platform (`MacBook Air M5, 16 GB unified memory`, CPU fallback).

---

## 1. End-to-End Supported Operator Workflow (`§6.9.1`)

1. **Create / Select Project:** Create or choose a workspace project with verified RBAC membership.
2. **Select Task Pack:** Select `particle-inspection` (`0.1.0`, adapter `opencv_particle_watershed`).
3. **Identify Material & Batch:** Record `specimen_id` / `sample_id`, `batch_id`, and `material_name` on the media pilot metadata (`PUT /api/v1/assets/:assetId/pilot-metadata`) and/or at job launch (`sample_metadata`).
4. **Capture or Import Sample:** Acquire via live camera, paired mobile capture, or verified upload (`PNG` / `JPEG` / `WEBP`) passing server quarantine and structural probing.
5. **Verify Image Quality:** Evaluate sharpness, exposure, and contrast via `POST /api/v1/assets/:assetId/quality-assessments` plus runtime checks inside `particle_inspection.py`. Non-metric cosmetic restorations are blocked from quantitative planar measurements unless `allowed_for_quantitative_measurement = true`.
6. **Associate Calibration:** Attach a valid, non-expired `calibration_profile_id` matching image resolution/device for `planar_mm` measurements, or leave uncalibrated for explicit pixel-space estimates only.
7. **Run Inspection:** Lease-fenced worker executes bounded-memory inspection (`<= 2048 MB`, `max_pixels` resize guard) and writes an immutable `AnalysisResult`.
8. **Review Visible Particles & Foreign Objects:** Inspect overlay bounding boxes, instance contours, `size_distribution`, `shape_statistics`, `foreign_object_count`, and `evidence_taxonomy`.
9. **Correct Uncertain Detections:** Submit `POST /api/v1/results/:resultId/corrections` (`count_delta`, `foreign_count_delta`, rationale) and `POST /api/v1/results/:resultId/annotations` without mutating the original AI output.
10. **Approve or Reject:** Workspace `owner` or `admin` records an immutable signed provenance snapshot review (`approved`, `rejected`, or `reanalysis_requested`).
11. **Export Reproducible Report:** Export self-contained `json`, `csv`, `html`, `pdf`, or `overlay_png` artifacts containing inspection ID, capture device & date, sample/material/batch identifiers, full source SHA-256 checksums, calibration profile, Task Pack + model/algorithm versions, dataset lineage, measurement units & uncertainty, quality flags, abstentions, reviewer decision, limitations, and licence notices.

---

## 2. Validated Operating Envelope & Mandatory Abstention Boundaries

| Dimension | Validated Envelope | Failure / Abstention Trigger |
| :--- | :--- | :--- |
| **Scene Arrangement** | Single-layer dispersed dry granular material on a contrasting matte tray | Foreground coverage `> max_foreground_fraction` (default `0.72`) or contiguous heap `> 15%` triggers `abstained = true` (`dense_occluded_pile`) |
| **Image Resolution** | `>= 320 x 240` px (bounded downscale above `max_pixels`) | `< 320 x 240` triggers `low_resolution` abstention |
| **Exposure / Luminance** | Mean grayscale luminance `[35.0, 235.0]` | `< 35.0` (`underexposed`) or `> 235.0` (`overexposed`) triggers abstention |
| **Focus / Sharpness** | Laplacian variance `>= min_sharpness_variance` (default `25.0`) | `< threshold` triggers `blur_warning` abstention |
| **Foreign Objects** | Visually distinguishable Lab color shift (`Delta E >= 22.0`) or elongated outlier morphology (`aspect_ratio >= 2.1`, `area_ratio >= 1.5`) | Marked with explicit `foreign_score_features`; operator correction supported |
| **Calibration & Scale** | Server-verified planar scale/homography/ChArUco profile aligned to capture device and resolution | Expired, mismatched, or unverified profiles trigger `calibration_refused:*` and force `coordinate_space = "pixel"` (no fabricated `mm` dimensions) |

---

## 3. Epistemic Distinction & Non-Claims (`§6.9.2`)

Every particle inspection result distinguishes three strictly separated tiers inside `evidence_taxonomy`:

1. **Observed Evidence:** Input asset IDs, full 64-character SHA-256 hashes, raw image pixel dimensions, mean luminance, and measured Laplacian sharpness variance.
2. **Model-Derived Results:** Classical OpenCV watershed particle count, granular vs. foreign-object counts, pixel bounding boxes, contour instance masks, pixel size/shape statistics, heuristic foreignness features, and explicitly **uncalibrated** heuristic confidence basis.
3. **Calibrated Physical Measurements:** Planar millimeter equivalents (`equivalent_diameter_mm`, `area_mm2`, percentile size distribution in `mm`) with explicit planar calibration uncertainty—populated **only** when a valid co-planar calibration profile applies.

**Explicitly Unsupported Claims (Never Automated):**
- Hidden, stacked, or occluded particles beneath the visible top surface.
- Chemical, mineral, elemental, or moisture composition from 2D RGB imagery.
- Specimen weight, mass, bulk density, or purity by mass.
- Reconstructed 3D volume from single-view RGB frames.

---

## 4. Real-World Acceptance Status (`§6.9.4` & `§6.9.5`)

- **Verified (Software / E2E / Synthetic Benchmarks):** Full 11-step operator workflow (`P39` API integration E2E), reproducible `json`/`html`/`csv`/`pdf` reporting, calibration linkage & drift/expiry refusal, abstention behavior on blurry/underexposed/heaped frames, immutable correction/review audit trail, and licence provenance.
- **BLOCKED (`BLOCKED_BY_EXTERNAL_INPUT`):** Untouched multi-device physical holdout field evaluation against reference sieve/caliper counts and real material batches awaits owner-supplied real camera + calibration specimen captures per [`P33`](/Users/ritik/Documents/AI_Detection/docs/validation/p33-particle-pilot/) and [`P34`](/Users/ritik/Documents/AI_Detection/docs/validation/p34-calibration-validation/CALIBRATION_AND_MEASUREMENT_VALIDATION.md). No synthetic test fixture is represented as real-world material accuracy validation.
