import { describe, expect, it } from 'vitest';
import {
  CalibrationValidationError,
  applyHomography,
  assessCalibrationProfileDrift,
  computeAngleDeg,
  computePixelDistance,
  computePolygonArea,
  computeServerMeasurement,
  solvePlanarHomographyPxToMm,
  undistortPointPx,
  validateAndNormalizeCalibrationParameters
} from '../src/modules/calibration/calibration.math.js';

describe('P09 calibration math engine', () => {
  it('solves planar homography from perspective-tilted correspondences with sub-0.1mm accuracy', () => {
    // Strong perspective skew + shear so pixel-space right angles distort visibly
    const worldToImg = [
      [11.2, 4.2, 240],
      [-0.6, 7.5, 160],
      [0.0005, 0.0022, 1]
    ];
    const projectWorldToPx = (u: number, v: number) => {
      const w = worldToImg[2]![0]! * u + worldToImg[2]![1]! * v + worldToImg[2]![2]!;
      return {
        x: (worldToImg[0]![0]! * u + worldToImg[0]![1]! * v + worldToImg[0]![2]!) / w,
        y: (worldToImg[1]![0]! * u + worldToImg[1]![1]! * v + worldToImg[1]![2]!) / w
      };
    };

    const calibrationGrid = [
      { u: 0, v: 0 },
      { u: 100, v: 0 },
      { u: 100, v: 80 },
      { u: 0, v: 80 },
      { u: 50, v: 40 }
    ];
    const correspondences = calibrationGrid.map(({ u, v }) => ({
      px: projectWorldToPx(u, v),
      mm: { x: u, y: v }
    }));

    const solved = solvePlanarHomographyPxToMm(correspondences);
    expect(solved.rmsResidualMm).toBeLessThan(1e-6);

    // Measure an independent 50 mm diagonal/offset segment under perspective tilt
    const p1 = projectWorldToPx(15, 20);
    const p2 = projectWorldToPx(65, 20);
    const meas = computeServerMeasurement({
      measurementKind: 'distance',
      pointsPx: [p1, p2],
      calibrationProfile: {
        id: 'cal_test_h',
        version: 1,
        method: 'planar_homography',
        deviceId: null,
        cameraModel: 'pinhole_brown_conrady',
        cameraMode: 'synthetic-1080p',
        parameters: {
          homography_px_to_mm: solved.matrix,
          rms_residual_mm: solved.rmsResidualMm
        },
        referenceTarget: { width_mm: 100, height_mm: 80 },
        uncertainty: { scale_relative_uncertainty: 0.004, homography_rms_residual_mm: 0.01 }
      },
      outOfPlane: false,
      coplanarVerified: true,
      pixelLocalizationSigmaPx: 0.5
    });

    expect(meas.coordinateSpace).toBe('planar_mm');
    expect(meas.unit).toBe('mm');
    expect(meas.validityStatus).toBe('valid');
    expect(Math.abs(meas.value - 50)).toBeLessThan(0.01);
    expect((meas.uncertainty.abs_uncertainty as number) > 0).toBe(true);

    // Measure a true 90 deg angle in world plane that looks skewed in raw pixel coordinates
    const a1 = projectWorldToPx(20, 60);
    const vertex = projectWorldToPx(20, 20);
    const a3 = projectWorldToPx(70, 20);
    const rawAngle = computeAngleDeg(a1, vertex, a3);
    expect(Math.abs(rawAngle - 90)).toBeGreaterThan(2);

    const rectifiedAngle = computeServerMeasurement({
      measurementKind: 'angle',
      pointsPx: [a1, vertex, a3],
      calibrationProfile: {
        id: 'cal_test_h',
        version: 1,
        method: 'planar_homography',
        deviceId: null,
        cameraModel: 'pinhole_brown_conrady',
        cameraMode: 'synthetic-1080p',
        parameters: { homography_px_to_mm: solved.matrix },
        referenceTarget: {},
        uncertainty: {}
      },
      outOfPlane: false,
      coplanarVerified: true,
      pixelLocalizationSigmaPx: 0.5
    });
    expect(rectifiedAngle.coordinateSpace).toBe('planar_mm');
    expect(rectifiedAngle.unit).toBe('deg');
    expect(Math.abs(rectifiedAngle.value - 90)).toBeLessThan(0.01);
  });

  it('undistorts Brown-Conrady radial distortion points accurately', () => {
    const cam = [
      [1000, 0, 640],
      [0, 1000, 360],
      [0, 0, 1]
    ];
    const dist = [-0.25, 0.08, 0, 0, 0];
    // Forward distort ideal normalized coordinate (0.4, -0.3) -> ideal px (1040, 60)
    const x = 0.4;
    const y = -0.3;
    const r2 = x * x + y * y;
    const factor = 1 + dist[0]! * r2 + dist[1]! * r2 * r2;
    const distortedPx = { x: x * factor * 1000 + 640, y: y * factor * 1000 + 360 };

    const recovered = undistortPointPx(distortedPx, cam, dist);
    expect(Math.abs(recovered.x - 1040)).toBeLessThan(0.05);
    expect(Math.abs(recovered.y - 60)).toBeLessThan(0.05);
  });

  it('enforces pixel-only fallback when uncalibrated and refuses out-of-plane physical units', () => {
    const uncalibrated = computeServerMeasurement({
      measurementKind: 'distance',
      pointsPx: [
        { x: 10, y: 20 },
        { x: 40, y: 60 }
      ],
      calibrationProfile: null,
      outOfPlane: false,
      coplanarVerified: false,
      pixelLocalizationSigmaPx: 0.5
    });
    expect(uncalibrated.coordinateSpace).toBe('pixel');
    expect(uncalibrated.unit).toBe('px');
    expect(uncalibrated.value).toBe(50);
    expect(uncalibrated.validityStatus).toBe('uncalibrated_pixel_only');

    const outOfPlane = computeServerMeasurement({
      measurementKind: 'distance',
      pointsPx: [
        { x: 10, y: 20 },
        { x: 110, y: 20 }
      ],
      calibrationProfile: {
        id: 'cal_1',
        version: 1,
        method: 'reference_scale',
        deviceId: null,
        cameraModel: 'pinhole',
        cameraMode: '1080p',
        parameters: { pixels_per_mm: 10 },
        referenceTarget: {},
        uncertainty: {}
      },
      outOfPlane: true,
      coplanarVerified: false,
      pixelLocalizationSigmaPx: 0.5
    });
    expect(outOfPlane.coordinateSpace).toBe('pixel');
    expect(outOfPlane.unit).toBe('px');
    expect(outOfPlane.validityStatus).toBe('out_of_plane_unsupported');
    expect(outOfPlane.provenance.physical_units_refused).toBe(true);
  });

  it('rejects degenerate, collinear, or high-reprojection-error calibrations', () => {
    expect(() =>
      validateAndNormalizeCalibrationParameters('reference_scale', { pixels_per_mm: -5 })
    ).toThrow(CalibrationValidationError);

    expect(() =>
      validateAndNormalizeCalibrationParameters('checkerboard', {
        camera_matrix: [
          [900, 0, 640],
          [0, 900, 360],
          [0, 0, 1]
        ],
        dist_coeffs: [0, 0, 0, 0],
        reprojection_error_px: 3.2
      })
    ).toThrow(CalibrationValidationError);

    expect(() =>
      solvePlanarHomographyPxToMm([
        { px: { x: 0, y: 0 }, mm: { x: 0, y: 0 } },
        { px: { x: 10, y: 10 }, mm: { x: 10, y: 10 } },
        { px: { x: 20, y: 20 }, mm: { x: 20, y: 20 } },
        { px: { x: 30, y: 30 }, mm: { x: 30, y: 30 } }
      ])
    ).toThrow(CalibrationValidationError);

    expect(computePixelDistance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(
      computePolygonArea([
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 5 },
        { x: 0, y: 5 }
      ])
    ).toBe(50);
    expect(() =>
      applyHomography(
        [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 0]
        ],
        { x: 1, y: 1 }
      )
    ).toThrow(CalibrationValidationError);
  });

  it('assesses calibration drift, recalibration age, and expiry accurately (P29)', () => {
    const now = new Date('2026-12-12T12:00:00.000Z');
    const healthy = assessCalibrationProfileDrift(
      {
        status: 'active',
        validFrom: new Date('2026-12-10T12:00:00.000Z'),
        validUntil: new Date('2027-02-01T00:00:00.000Z'),
        parametersJson: { reprojection_error_px: 0.12, rms_residual_mm: 0.08 }
      },
      now
    );
    expect(healthy.drift_status).toBe('healthy');
    expect(healthy.recalibration_recommended).toBe(false);

    const aged = assessCalibrationProfileDrift(
      {
        status: 'active',
        validFrom: new Date('2026-10-15T12:00:00.000Z'),
        validUntil: null,
        parametersJson: { pixels_per_mm: 12.5 }
      },
      now
    );
    expect(aged.drift_status).toBe('recalibration_due');
    expect(aged.recalibration_recommended).toBe(true);

    const highResidual = assessCalibrationProfileDrift(
      {
        status: 'active',
        validFrom: new Date('2026-12-11T12:00:00.000Z'),
        validUntil: null,
        parametersJson: { reprojection_error_px: 0.85, max_reprojection_error_px: 1.0 }
      },
      now
    );
    expect(highResidual.drift_status).toBe('drift_warning');
    expect(highResidual.recalibration_recommended).toBe(true);

    const expired = assessCalibrationProfileDrift(
      {
        status: 'active',
        validFrom: new Date('2026-11-01T12:00:00.000Z'),
        validUntil: new Date('2026-12-01T00:00:00.000Z'),
        parametersJson: {}
      },
      now
    );
    expect(expired.drift_status).toBe('expired');
    expect(expired.recalibration_recommended).toBe(true);
  });
});
