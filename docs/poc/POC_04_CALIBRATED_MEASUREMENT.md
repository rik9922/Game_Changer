# POC-04 — Camera Calibration and Physical Measurement

**ID:** CIA-POC-04  
**Priority:** P0  
**Goal:** Establish when a camera image can support a defensible physical measurement and quantify its error.

## 1. Hypothesis

A single camera can estimate dimensions of objects on a known plane when camera geometry, scale and capture conditions are controlled. Measurements of objects at varying depths or under unknown perspective cannot be inferred reliably from a single uncalibrated image.

## 2. Scope

- Intrinsic camera calibration where feasible.
- Lens distortion correction.
- Planar homography for a known measurement plane.
- Reference scale or calibration target in the same plane.
- Pixel-to-unit conversion.
- Measurement repeatability and uncertainty.
- Record calibration profile with each result.

Out of scope: arbitrary 3D reconstruction from one image, hidden dimensions, medical anthropometry and certified engineering metrology.

## 3. Candidate methods

- OpenCV camera calibration using checkerboard/Charuco target.
- Planar homography for flat samples.
- Known-size reference object in the same plane for simple controlled setups.
- Stereo/structure-from-motion only as a later multi-view experiment.

## 4. Test setup

- Printed calibration target with known dimensions.
- Rigid flat board and measured reference objects.
- Digital caliper or trusted physical reference instrument if available.
- At least two camera devices.
- Multiple distances, angles, lighting conditions and focus settings.

## 5. Test cases

1. Calibrate camera and measure target reprojection error.
2. Measure known lengths on the calibration plane.
3. Repeat at different image positions.
4. Repeat after changing camera distance.
5. Repeat with perspective tilt.
6. Test object not on the reference plane to demonstrate parallax error.
7. Test lens distortion correction on image edges.
8. Repeat capture and measurement to assess repeatability.
9. Remove/misplace calibration reference and verify system refuses physical units.

## 6. Metrics

- Calibration reprojection error.
- Mean absolute measurement error.
- RMSE.
- Relative error percentage.
- Repeatability standard deviation.
- Error by image location, distance and angle.
- Invalid-calibration detection rate.

## 7. Acceptance criteria

- Every physical measurement is linked to a calibration profile and unit.
- The system refuses or labels measurements as pixels when scale is unknown.
- The planar controlled setup achieves a predeclared target error (initial target: <=2% for selected reference lengths, subject to instrument and setup capability).
- Out-of-plane objects or invalid geometry trigger warning/abstention rather than an unqualified dimension.
- Calibration age, device identity, lens/camera mode and reference details are retained.

## 8. Reporting requirements

Every measurement report must include:

- Measured value and unit.
- Calibration method and calibration ID.
- Reference object/target dimensions.
- Capture device and camera mode.
- Estimated error/uncertainty and known limitations.
- Whether measurement is 2D planar, image-space or reconstructed 3D.
- Reviewer status where required.

## 9. Deliverables

- Calibration procedure.
- Test target specification.
- OpenCV calibration prototype.
- Measurement dataset with instrument ground truth.
- Error analysis and limitations.
- Go/no-go decision for measurement capability.
