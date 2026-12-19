# P63 Physical Capture Standard Operating Procedure (`CAPTURE_SOP`)

- **Protocol ID:** `p63.physical_validation.v1`
- **Revision:** `1.0`
- **Applies To:** Flagship [`particle-inspection@0.1.0`](../../../task-packs/particle-inspection/pack.json), benchmark-stage [`manufacturing-surface-inspection@0.1.0`](../../../task-packs/manufacturing-surface-inspection/pack.json), Live Analysis (`stationary_bench`), and planar/intrinsic camera calibration verification (`P34`).
- **Baseline References:** Extends [`CAPTURE_SOP.md`](../p33-particle-pilot/CAPTURE_SOP.md) (`p33.particle_tray.v1`), [`CALIBRATION_AND_MEASUREMENT_VALIDATION.md`](../p34-calibration-validation/CALIBRATION_AND_MEASUREMENT_VALIDATION.md), and [`PARTICLE_INSPECTION_OPERATING_ENVELOPE.md`](../p39-particle-product/PARTICLE_INSPECTION_OPERATING_ENVELOPE.md) without weakening any earlier constraint.
- **Status:** **`P63-A` Readiness Complete** — zero Tier 2 physical results may be recorded until owner approval and real specimen capture occur (`P63-B`).

---

## 1. Sample Identity & Batch Metadata (`§12.1`)

Every physical acquisition must declare structured specimen provenance before upload or session launch:

| Field | Required | Storage Mapping | Rules |
|---|---|---|---|
| `specimen_id` | Yes | `media_acquisition_groups.specimen_id` & job `sample_metadata` | Unique per physical sample/tray preparation (e.g., `SPEC-2026-001`). **All repeat shots, angles, lighting retries, and mobile+laptop captures of that physical preparation MUST reuse the exact same `specimen_id`.** |
| `batch_id` | Yes | `batch_id` / `sample_metadata` | Source lot identifier (e.g., `LOT-QUARTZ-01`, `LOT-CAPSULE-BENCH-A`). |
| `material_name` | Yes | `material_name` / `sample_metadata` | Plain material or component description (e.g., `silica_sand_20_40`, `anodized_plate_6061`). |
| `scene_id` | Yes | `capture_sessions` / manifest | Bench/fixture setup ID (e.g., `BENCH-M5-SOFTBOX-01`). |
| `acquisition_group_key` | Yes | `media_acquisition_groups.acquisition_group_key` | Server-enforced dataset split barrier; no `acquisition_group_key` may span `train`, `val`, and `test`. |
| `acquisition_protocol_id` | Yes | Manifest & export provenance | Must equal `p63.physical_validation.v1`. |

---

## 2. Chain of Custody (`§12.1`)

Maintain unbroken physical-to-digital custody in `physical_capture_manifest.json` using [`physical_capture_manifest.template.json`](../../../data/templates/p63/physical_capture_manifest.template.json):

1. **Intake:** Operator logs `intake_by`, timestamp, sealed container/part condition, and assigned `batch_id` / `specimen_id`.
2. **Preparation:** Operator prepares tray/bench setup, records cleaning of bench surface between specimens, and signs off `safety_signoff`.
3. **Capture:** Operator logs `captured_by`, capture device ID, SHA-256 of immutable original media (`media_assets.sha256`), and live vs batch session ID.
4. **Independent Measurement:** Metrology/reference operator (`measured_by`, distinct from model inference) records physical reference counts/dimensions/defect adjudication before viewing model predictions.
5. **Return / Storage / Disposal:** Operator logs end-of-session physical disposition so no specimen is mislabeled or re-tested without group tracking.

---

## 3. Capture Device, Lens, Resolution & Settings

- **Supported Hardware:** Apple Silicon MacBook Air M5 workstation camera / USB bench camera (`USB UVC` without digital zoom) and paired LAN HTTPS mobile companion (rear `1x` main wide lens preferred; do not use ultra-wide `0.5x` or telephoto digital crop without re-calibrating).
- **Resolution & Format:** Native `>= 1280 × 720` (`4:3` or native sensor aspect ratio); save unmodified still PNG or high-quality JPEG (`Live` uses bounded `image/jpeg` / `image/webp` at `<= 1280×720`). Disable client-side HDR, beauty filters, or aggressive denoise sharpening where browser/OS permits.
- **Camera Controls:** Record `focusMode`, `exposureMode`, ISO/shutter (when exposed by `MediaStreamTrack.getSettings()`); if hidden by browser sandbox, record `"browser-auto"` honestly rather than fabricating settings.

---

## 4. Geometry, Distance, Lighting & Matte Background

- **Rigid Mount:** Vertically fixed stand/arm at `90°` nadir (`tilt <= 2°`), constant working distance `20–35 cm` between calibration shot and specimen captures. Handheld shots without a co-planar scale reference must remain `pixel`-only.
- **Lighting:** Diffused overhead lighting (`>= 500 lux` uniform illumination across FOV; `mean_luminance` comfortably inside `45–210` luma). Avoid direct point reflections causing clipped glare (`glare_fraction >= 0.15` triggers `CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT`).
- **Background Tray / Bench:** Matte non-reflective dark slate for bright/metallic/white parts, or matte light neutral surface for dark specimens. Clear residual dust/wax/grains between runs.

---

## 5. Calibration Target & Reference Protocol

- Capture ChArUco board (`>= 6` diverse tilt/position views for intrinsic `camera_matrix` + `dist_coeffs`) or co-planar certified scale rule in the exact specimen focal plane (`CALIBRATION_AND_MEASUREMENT_VALIDATION.md`).
- Record RMS reprojection error (`<= 0.5 px` target for `planar_mm` eligibility). Whenever calibration is missing, expired, or unverified, outputs MUST fall back cleanly to `coordinate_space: "pixel"`.

---

## 6. Repeated Captures & Sample Orientation

- **Minimum Repeats per Specimen (`>= 2`):**
  1. Primary nadir orientation (`0°`).
  2. Secondary orientation (`90°` or `180°` bench/tray rotation, OR slight lighting shift / second camera) sharing the exact `specimen_id` and `acquisition_group_key`.
- Purpose: Verify repeat stability (`count` variance and localization IoU consistency) and test cross-device robustness without split leakage.

---

## 7. Ground-Truth Handoff, Annotation & Adjudication

- Hand off specimen IDs to independent reference measurement per [`P63_INDEPENDENT_GROUND_TRUTH_PROTOCOL.md`](P63_INDEPENDENT_GROUND_TRUTH_PROTOCOL.md) **without exposing algorithm counts or anomaly scores** to the reference measurer/annotator.
- Upload digital masks/polygons as `draft` `asset_annotations` and require independent second-reviewer verification (`approved`) before creating any dataset snapshot.

---

## 8. Inclusion, Exclusion & Capture-Quality Criteria

- **Include:** In-focus (`sharpness_score >= 20.0` Laplacian variance), evenly exposed (`mean_luminance` non-clipped, `glare_fraction < 0.15`), complete target containment inside safe central frame, full chain-of-custody + independent reference entry.
- **Exclude (Retake or Quarantine — NEVER label as defect):** Severe motion/defocus blur, severe under/overexposure, specular glare washout, accidentally stacked/piled particles outside monolayer bounds (`foreground_fraction > 0.75`), missing SHA-256 or broken custody metadata.

---

## 9. Safety & Physical Handling

- **Granular / Powder Specimens:** Wear dust mask (N95/FFP2 where fine silica or powder may aerosolize), safety glasses, and nitrile gloves; do not disperse respirable silica or hazardous industrial powders near open laptop intake fans — contain trays on a wipeable bench mat.
- **Manufactured Parts:** Inspect machined edges/sheet metal for sharp burrs before bare-hand handling; keep wet/oily/coolant parts off electrical power strips and laptop chassis; wipe tray cleanly between solvents/samples.
- **Electrical / Fixture Safety:** Secure tripod/arm weight before mounting camera; route USB/power cables away from walk paths.

---

## 10. Privacy & Consent

- Field of view MUST contain **only** the inspection tray/part, neutral matte bench, and calibration target.
- Exclude operator faces, hands with identifiable jewelry/tattoos, employee badges, whiteboard notes, printed shipping labels with PII, or proprietary customer markings without explicit written signoff.
- Every bundle MUST record `"privacy_consent_verified": true` in `physical_capture_manifest.json` after verifying zero unconsented PII or proprietary markings remain in any frame before ingestion.
