---
name: calibration-measurement
description: Enforce camera calibration, distortion/homography validation, pixel-only fallback when uncalibrated, and measurement uncertainty reporting.
---

# Calibration and Measurement

Follow `docs/poc/POC_04_CALIBRATED_MEASUREMENT.md` for all physical measurement features (`P09`+):

1. **No pixels-to-mm guessing:** Refuse physical units (mm/cm) and label values as `pixels` whenever a valid calibration profile or co-planar reference scale is absent.
2. **Geometric checks:** Validate checkerboard/ChArUco reprojection error, lens distortion correction, planar homography residuals, and tilt/edge placement.
3. **Explicit preconditions & parallax:** Document co-planarity as an operator-verified precondition; abstain or warn on detectable invalid geometry.
4. **Provenance & uncertainty:** Attach `calibration_profile_id`, device/camera mode, reference target dimensions, coordinate space, and estimated uncertainty to every measurement record.
