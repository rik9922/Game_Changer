# P34 Calibration & Physical Measurement Validation Protocol (`§6.4`)

**Phase:** `P34` — Physical Calibration and Measurement Validation  
**Coordinate Systems Supported:** `pixel_space`, `planar_2d`, `calibrated_planar`  
**Unsupported Coordinate Systems:** `reconstructed_3d` (single-view out-of-plane / 3D depth parallax is never reported in physical millimetres)  
**Physical Benchmark Gate Status:** `BLOCKED_BY_EXTERNAL_INPUT` (pending owner's physical ChArUco/checkerboard & caliper captures)

---

## 1. Calibration Methods & Supported Measurement Geometry (`§6.4.1`)

The platform validates physical measurements exclusively against server-verified calibration profiles:

1. **Checkerboard & ChArUco Intrinsics (`checkerboard`, `charuco`)**:
   - Solved via OpenCV (`services/vision_worker/calibration.py`) or validated parameters on the API (`apps/api/src/modules/calibration/calibration.math.ts`).
   - Records `camera_matrix`, `dist_coeffs`, `reprojection_error_px`, optional `homography_px_to_mm`, optional `image_size`, and positive finite `reference_target` dimensions (`square_size_mm`, `marker_size_mm`, `cols`, `rows`).
2. **Planar Homography (`planar_homography`)**:
   - Solved via normalized DLT across at least 4 non-collinear `px -> mm` correspondences, rejecting degenerate/collinear geometries and elevated RMS residuals (`> max_homography_residual_mm`).
3. **Reference Planar Scale (`reference_scale`)**:
   - Validated against known `reference_px` & `reference_mm` (or positive `pixels_per_mm`), with server-side uncertainty propagation (`scale_relative_uncertainty`).

### Server-Side Security & Validity Enforcements (`§6.4.4`)

- **No unverified client scales:** Analysis jobs (`jobs.service.ts`) strip unverified client-supplied `parameters.calibration` scales/homographies whenever no active server `calibration_profile_id` is supplied, and the Python vision worker (`validate_runtime_calibration_payload` in `services/vision_worker/calibration.py`) refuses any `pixels_per_mm`, `scale_mm_per_px`, `mm_per_pixel`, or `homography_px_to_mm` payload lacking a verified non-empty `calibration_profile_id` (falling back strictly to `coordinate_space = "pixel"`).
- **Device & resolution locking:** Linked `media_asset_id` captures are checked against `calibration_profiles.device_id` (via `capture_sessions.device_id`) and `parameters.image_size`; mismatches fail with `422 INVALID_CALIBRATION`.
- **Expiration & revocation enforcement:** Expired (`valid_until <= NOW()`), superseded, invalid, or revoked profiles are rejected (`409 CALIBRATION_NOT_ACTIVE` on jobs, `422 INVALID_CALIBRATION` on measurements, pixel fallback in worker).
- **Capture quality & drift awareness:** If linked `quality_assessments` report `verdict = 'fail'`, measurement localization uncertainty (`pixel_localization_sigma_px`) is inflated by `2.0x`, `capture_quality_failed` is stamped in `provenance.quality_flags`, and drift warnings are propagated.
- **Unvalidated restoration gate:** Unvalidated enhancement derivatives cannot feed quantitative physical measurements (`409 UNVALIDATED_RESTORATION_FOR_MEASUREMENT`).

---

## 2. Measurement Provenance Specification (`§6.4.2`)

Every stored measurement records machine-readable provenance:

- `measurement_coordinate_system`: `pixel_space` | `planar_2d` | `calibrated_planar` (never `reconstructed_3d`)
- `calibration_profile_id`, `calibration_version`, `calibration_method`
- `calibration_validity`: `{ status, drift_status, age_days, recalibration_recommended }`
- `camera_identity`: `{ calibration_device_id, asset_device_id, camera_model, camera_mode, image_size }`
- `capture_geometry`: `{ coplanar_verified, out_of_plane, working_distance_mm, viewing_angle_deg, intrinsics_undistortion_applied }`
- `estimated_uncertainty`: `{ abs_uncertainty, relative_uncertainty_pct, unit, pixel_localization_sigma_px, quality_inflation_factor, scale_relative_uncertainty, homography_rms_residual_mm }`
- `quality_flags`: structured flags (`capture_quality_failed`, `capture_quality_warn`, `high_perspective_tilt_or_edge`, `calibration_drift_warning`, `calibration_recalibration_due`, `coplanar_unverified`, `no_lens_distortion_correction`)
- `review_status`: synchronized from `review_records` when linked to `result_id` (defaults to `pending_review`)

---

## 3. Physical Validation Matrix & Predeclared Acceptance Thresholds (`§6.4.5`)

**Predeclared tolerances for planar calibrated measurements:**
- Mean Absolute Error (`mae_mm`): `<= 0.50 mm`
- Mean Relative Error (`relative_error_pct`): `<= 3.0%`
- Invalid Calibration Rejection Rate: `100%` (`1.0`)
- Uncertainty Calibration Target: `>= 90%` within `±2σ` (`within_2sigma_rate >= 0.90`) across repeated physical measurements.

| Test Condition | Required Real Acquisitions | Software Support Status | Physical Evidence Status |
| :--- | :--- | :--- | :--- |
| `center` (optical axis aligned, known caliper bar) | 5+ frames across 3+ targets | Verified via `POST /calibration-benchmark` & `pilot_validation.py` | `BLOCKED_BY_EXTERNAL_INPUT` |
| `edge` (corner/border FoV with lens undistortion) | 5+ frames across image corners | Verified via `undistortPointPx` + edge warnings | `BLOCKED_BY_EXTERNAL_INPUT` |
| `perspective_tilt` (15–35° oblique planar homography) | 5+ frames on tilted bench plane | Verified via DLT homography + anisotropy warning | `BLOCKED_BY_EXTERNAL_INPUT` |
| `multiple_devices` (laptop webcam + paired mobile) | 2+ devices, separate `device_id` profiles | Verified device-id locking (`422 INVALID_CALIBRATION`) | `BLOCKED_BY_EXTERNAL_INPUT` |
| `multiple_distances` (`working_distance_mm` shifts) | 2+ working distances | Verified via distinct profile versions + distance logging | `BLOCKED_BY_EXTERNAL_INPUT` |
| `out_of_plane` (raised target off reference plane) | 3+ elevated targets | Verified refusal -> `pixel_space` + `out_of_plane_unsupported` | `BLOCKED_BY_EXTERNAL_INPUT` |
| `degraded_quality` (blur / low-light captures) | 3+ degraded captures | Verified `2.0x` sigma inflation + `capture_quality_failed` flag | `BLOCKED_BY_EXTERNAL_INPUT` |

> **Non-Fabrication Rule (`§6.4.5`):** Synthetic test benchmarks always set `synthetic_only: true` and `qualifies_p34_physical_gate: false`. Software verification must never be presented as physical caliper validation.
