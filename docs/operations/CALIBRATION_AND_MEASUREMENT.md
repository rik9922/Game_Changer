# Calibration & Measurement Operations (`P09`)

This document describes the camera calibration, distortion correction, planar measurement, uncertainty quantification, and scientific-integrity safeguards implemented in Phase `P09`.

## 1. Core Principles (Zero Guessing)

1. **No pixels-to-mm guessing:** Without an active planar calibration profile (`reference_scale`, `planar_homography`, or intrinsics paired with planar scale/homography), all API and worker measurements strictly report pixel coordinates (`coordinate_space = "pixel"`, `unit = "px" | "px2" | "deg"`, `validity_status = "uncalibrated_pixel_only"`).
2. **Co-planarity precondition & parallax refusal:** Single-view planar calibration assumes the measured target lies on the calibrated `Z = 0` plane. Marking a measurement `out_of_plane = true` refuses physical units (`validity_status = "out_of_plane_unsupported"`) and returns pixel-space geometry only.
3. **Server-side authoritative computation:** Clients submit `points_px`, optional `media_asset_id`/`result_id`, and `calibration_profile_id`. The API and Python worker compute undistorted coordinates, rectified planar `mm`/`deg`/`mm2` values, uncertainty bounds, and provenance server-side.
4. **Full provenance & versioning:** Every calibration profile records `version`, optional `supersedes_profile_id` (marking previous version `superseded`), `method`, `camera_model`, `camera_mode`, `reference_target`, `uncertainty`, `valid_until`, and `status` (`active`, `superseded`, `invalid`, `revoked`). Expired, superseded, invalid, or revoked profiles cannot be used (`422 INVALID_CALIBRATION`).

## 2. Supported Calibration Methods

| Method | Parameters | Validation Threshold |
| :--- | :--- | :--- |
| `checkerboard` | Multi-view (`>= 3`) inner corner count `(cols, rows)` & `square_size_mm`, `camera_matrix`, `dist_coeffs` | RMS `reprojection_error_px <= 1.5` (configurable) |
| `charuco` | Multi-view (`>= 3`) `DICT_4X4_50` ChArUco board `(squares_x, squares_y, square_length_mm, marker_length_mm)` | RMS `reprojection_error_px <= 1.5` (configurable) |
| `planar_homography` | 4+ non-collinear `(px -> mm)` point correspondences (Hartley-normalized DLT) or validated 3×3 `homography_px_to_mm` | Non-singular determinant (`|det| >= 1e-12`) & `rms_residual_mm <= 2.0` |
| `reference_scale` | `pixels_per_mm > 0` or `reference_px > 0` + `reference_mm > 0` | Positive finite scale factor |

## 3. Uncertainty Model

For calibrated planar measurements, uncertainty is combined in quadrature (`hypot`):
- **Distance (`mm`):** `sigma_d = hypot(sqrt(2) * pixel_sigma_px * local_mm_per_px, value_mm * scale_relative_uncertainty, sqrt(2) * homography_rms_residual_mm)`
- **Angle (`deg`):** Propagated endpoint localization uncertainty over rectified planar leg lengths `l1_mm`, `l2_mm`.
- **Area (`mm2`):** First-order propagation from localization uncertainty along perimeter proxy plus `2 * scale_relative_uncertainty * area_mm2`.

Edge distortion risk (measurements within `3%` of image borders without lens intrinsics undistortion) or severe perspective foreshortening (`anisotropy > 2.5x`) elevates `validity_status` to `warning_high_tilt_or_edge` and appends explicit diagnostic warnings.

## 4. Synthetic Controlled Verification vs. Physical Hardware Limits

**Important Scientific Distinction:**
- Automated `P09` verification uses synthetically rendered, radially distorted (`k1 = -0.22, k2 = 0.06`), perspective-tilted views generated with known ground-truth pinhole geometry:
  - Checkerboard (`7×5`, `20.0 mm`, 5 valid views): RMS reprojection error `0.0368 px`; peripheral pixel distortion reduced from `16.757 px` to `0.074 px`.
  - ChArUco (`5×7`, `DICT_4X4_50`, 4 views): RMS reprojection error `0.2186 px`.
  - Perspective-tilted planar homography: RMS residual `0.00001 mm`; `25 mm`, `50 mm`, `100 mm` distances achieved `0.0%` relative error (`<= 2.0%` target); rectified `90°` angle measured `90.0°`.
  - Out-of-plane `Z = -20 mm` height offset demonstration: unguarded single-plane homography incurred `+3.318 mm` (`+6.64%`) parallax error, verifying why `out_of_plane = true` refuses physical units.
- **Not yet tested in `P09`:** Physical printed checkerboard/ChArUco targets and real caliper/ruler ground truth across laptop + phone cameras (`NOT TESTED — requires printed target & real camera session`). Do not quote synthetic results as physical hardware accuracy.
