import type {
  CalibrationMethod,
  CoordinateSpace,
  MeasurementKind,
  MeasurementValidity,
  Point2D
} from '@camera-intel/api-contracts';

export class CalibrationValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CalibrationValidationError';
  }
}

export interface PointCorrespondence {
  px: Point2D;
  mm: Point2D;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function asMatrix3x3(raw: unknown, label: string): number[][] {
  if (!Array.isArray(raw) || raw.length !== 3) {
    throw new CalibrationValidationError(`${label} must be a 3x3 matrix`);
  }
  const out: number[][] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length !== 3 || !row.every(isFiniteNumber)) {
      throw new CalibrationValidationError(`${label} rows must contain 3 finite numbers`);
    }
    out.push([row[0]!, row[1]!, row[2]!]);
  }
  return out;
}

function det3x3(m: number[][]): number {
  const a = m[0]![0]!;
  const b = m[0]![1]!;
  const c = m[0]![2]!;
  const d = m[1]![0]!;
  const e = m[1]![1]!;
  const f = m[1]![2]!;
  const g = m[2]![0]!;
  const h = m[2]![1]!;
  const i = m[2]![2]!;
  return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
}

function multiply3x3(a: number[][], b: number[][]): number[][] {
  const out: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0]
  ];
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      out[r]![c] = a[r]![0]! * b[0]![c]! + a[r]![1]! * b[1]![c]! + a[r]![2]! * b[2]![c]!;
    }
  }
  return out;
}

function solveLinearSystem(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const a = matrix.map((row, idx) => [...row, rhs[idx]!]);

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(a[col]![col]!);
    for (let r = col + 1; r < n; r += 1) {
      const candidate = Math.abs(a[r]![col]!);
      if (candidate > maxAbs) {
        maxAbs = candidate;
        pivotRow = r;
      }
    }

    if (maxAbs < 1e-10) {
      throw new CalibrationValidationError(
        'Degenerate or collinear correspondence geometry; cannot solve calibration transform'
      );
    }

    if (pivotRow !== col) {
      const tmp = a[col]!;
      a[col] = a[pivotRow]!;
      a[pivotRow] = tmp;
    }

    const pivot = a[col]![col]!;
    for (let c = col; c <= n; c += 1) {
      a[col]![c] = a[col]![c]! / pivot;
    }

    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = a[r]![col]!;
      if (factor === 0) continue;
      for (let c = col; c <= n; c += 1) {
        a[r]![c] = a[r]![c]! - factor * a[col]![c]!;
      }
    }
  }

  return a.map((row) => row[n]!);
}

function computeNormalizationTransform(points: Point2D[]): {
  t: number[][];
  tInv: number[][];
  normalized: Point2D[];
} {
  const n = points.length;
  let meanX = 0;
  let meanY = 0;
  for (const pt of points) {
    meanX += pt.x;
    meanY += pt.y;
  }
  meanX /= n;
  meanY /= n;

  let sumDistSq = 0;
  for (const pt of points) {
    const dx = pt.x - meanX;
    const dy = pt.y - meanY;
    sumDistSq += dx * dx + dy * dy;
  }
  const rmsDist = Math.sqrt(sumDistSq / n);
  if (!Number.isFinite(rmsDist) || rmsDist < 1e-6) {
    throw new CalibrationValidationError(
      'Degenerate point distribution; calibration points cannot be coincident'
    );
  }

  const s = Math.SQRT2 / rmsDist;
  const t = [
    [s, 0, -s * meanX],
    [0, s, -s * meanY],
    [0, 0, 1]
  ];
  const invS = 1 / s;
  const tInv = [
    [invS, 0, meanX],
    [0, invS, meanY],
    [0, 0, 1]
  ];
  const normalized = points.map((pt) => ({
    x: s * (pt.x - meanX),
    y: s * (pt.y - meanY)
  }));
  return { t, tInv, normalized };
}

export function applyHomography(H: number[][], pt: Point2D): Point2D {
  const x = pt.x;
  const y = pt.y;
  const w = H[2]![0]! * x + H[2]![1]! * y + H[2]![2]!;
  if (!Number.isFinite(w) || Math.abs(w) < 1e-9) {
    throw new CalibrationValidationError('Homography projection approached horizon singularity');
  }
  const outX = (H[0]![0]! * x + H[0]![1]! * y + H[0]![2]!) / w;
  const outY = (H[1]![0]! * x + H[1]![1]! * y + H[1]![2]!) / w;
  return { x: outX, y: outY };
}

export function solvePlanarHomographyPxToMm(correspondences: PointCorrespondence[]): {
  matrix: number[][];
  rmsResidualMm: number;
} {
  if (correspondences.length < 4) {
    throw new CalibrationValidationError(
      'Planar homography requires at least 4 non-collinear point correspondences'
    );
  }

  const pxNorm = computeNormalizationTransform(correspondences.map((c) => c.px));
  const mmNorm = computeNormalizationTransform(correspondences.map((c) => c.mm));

  // Build normal equations (A^T A) h = A^T b for 8 parameters [h00..h21] with h22 = 1.
  const ata = Array.from({ length: 8 }, () => Array.from({ length: 8 }, () => 0));
  const atb = Array.from({ length: 8 }, () => 0);

  for (let idx = 0; idx < correspondences.length; idx += 1) {
    const p = pxNorm.normalized[idx]!;
    const m = mmNorm.normalized[idx]!;
    const rows: Array<{ coeffs: number[]; target: number }> = [
      { coeffs: [p.x, p.y, 1, 0, 0, 0, -m.x * p.x, -m.x * p.y], target: m.x },
      { coeffs: [0, 0, 0, p.x, p.y, 1, -m.y * p.x, -m.y * p.y], target: m.y }
    ];

    for (const row of rows) {
      for (let r = 0; r < 8; r += 1) {
        atb[r] = atb[r]! + row.coeffs[r]! * row.target;
        for (let c = 0; c < 8; c += 1) {
          ata[r]![c] = ata[r]![c]! + row.coeffs[r]! * row.coeffs[c]!;
        }
      }
    }
  }

  const hVec = solveLinearSystem(ata, atb);
  const hNorm = [
    [hVec[0]!, hVec[1]!, hVec[2]!],
    [hVec[3]!, hVec[4]!, hVec[5]!],
    [hVec[6]!, hVec[7]!, 1]
  ];

  const unnormalized = multiply3x3(mmNorm.tInv, multiply3x3(hNorm, pxNorm.t));
  const scale = Math.abs(unnormalized[2]![2]!) > 1e-9 ? unnormalized[2]![2]! : 1;
  const matrix = unnormalized.map((row) => row.map((v) => v / scale));

  if (Math.abs(det3x3(matrix)) < 1e-12) {
    throw new CalibrationValidationError('Estimated homography matrix is singular');
  }

  let sqErrSum = 0;
  for (const corr of correspondences) {
    const projected = applyHomography(matrix, corr.px);
    const dx = projected.x - corr.mm.x;
    const dy = projected.y - corr.mm.y;
    sqErrSum += dx * dx + dy * dy;
  }
  const rmsResidualMm = Math.sqrt(sqErrSum / correspondences.length);

  return { matrix, rmsResidualMm };
}

export function undistortPointPx(
  point: Point2D,
  cameraMatrix: number[][],
  distCoeffs: number[]
): Point2D {
  const fx = cameraMatrix[0]![0]!;
  const fy = cameraMatrix[1]![1]!;
  const cx = cameraMatrix[0]![2]!;
  const cy = cameraMatrix[1]![2]!;

  const k1 = distCoeffs[0] ?? 0;
  const k2 = distCoeffs[1] ?? 0;
  const p1 = distCoeffs[2] ?? 0;
  const p2 = distCoeffs[3] ?? 0;
  const k3 = distCoeffs[4] ?? 0;

  const xd = (point.x - cx) / fx;
  const yd = (point.y - cy) / fy;

  let x = xd;
  let y = yd;
  for (let iter = 0; iter < 10; iter += 1) {
    const r2 = x * x + y * y;
    const radial = 1 + k1 * r2 + k2 * r2 * r2 + k3 * r2 * r2 * r2;
    const dx = 2 * p1 * x * y + p2 * (r2 + 2 * x * x);
    const dy = p1 * (r2 + 2 * y * y) + 2 * p2 * x * y;
    x = (xd - dx) / radial;
    y = (yd - dy) / radial;
  }

  return {
    x: x * fx + cx,
    y: y * fy + cy
  };
}

function parseCorrespondences(raw: unknown): PointCorrespondence[] {
  if (!Array.isArray(raw)) {
    throw new CalibrationValidationError('correspondences must be an array');
  }
  return raw.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new CalibrationValidationError(`correspondences[${idx}] must be an object`);
    }
    const obj = item as Record<string, unknown>;
    const px = obj.px as Record<string, unknown> | undefined;
    const mm = obj.mm as Record<string, unknown> | undefined;
    if (
      !px ||
      !mm ||
      !isFiniteNumber(px.x) ||
      !isFiniteNumber(px.y) ||
      !isFiniteNumber(mm.x) ||
      !isFiniteNumber(mm.y)
    ) {
      throw new CalibrationValidationError(
        `correspondences[${idx}] requires numeric px and mm points`
      );
    }
    return {
      px: { x: px.x, y: px.y },
      mm: { x: mm.x, y: mm.y }
    };
  });
}

export function validateAndNormalizeCalibrationParameters(
  method: CalibrationMethod,
  rawParams: Record<string, unknown>,
  rawUncertainty: Record<string, unknown> = {}
): {
  parameters: Record<string, unknown>;
  uncertainty: Record<string, unknown>;
} {
  const params: Record<string, unknown> = { ...rawParams };
  const uncertainty: Record<string, unknown> = { ...rawUncertainty };

  const maybeResolveScale = (): number | null => {
    if (params.pixels_per_mm !== undefined) {
      if (!isFiniteNumber(params.pixels_per_mm) || params.pixels_per_mm <= 0) {
        throw new CalibrationValidationError('pixels_per_mm must be a positive number');
      }
      return params.pixels_per_mm;
    }
    if (params.reference_px !== undefined || params.reference_mm !== undefined) {
      if (
        !isFiniteNumber(params.reference_px) ||
        params.reference_px <= 0 ||
        !isFiniteNumber(params.reference_mm) ||
        params.reference_mm <= 0
      ) {
        throw new CalibrationValidationError(
          'reference_px and reference_mm must be positive numbers'
        );
      }
      const ppm = params.reference_px / params.reference_mm;
      params.pixels_per_mm = Number(ppm.toFixed(6));
      return ppm;
    }
    return null;
  };

  const maybeResolveIntrinsics = (required: boolean): void => {
    const hasCamera = params.camera_matrix !== undefined || params.dist_coeffs !== undefined;
    if (!hasCamera && !required) {
      return;
    }
    const cam = asMatrix3x3(params.camera_matrix, 'camera_matrix');
    if (cam[0]![0]! <= 0 || cam[1]![1]! <= 0) {
      throw new CalibrationValidationError('camera_matrix focal lengths fx and fy must be > 0');
    }
    if (
      !Array.isArray(params.dist_coeffs) ||
      params.dist_coeffs.length < 4 ||
      !params.dist_coeffs.every(isFiniteNumber)
    ) {
      throw new CalibrationValidationError(
        'dist_coeffs must contain at least 4 finite coefficients'
      );
    }
    params.camera_matrix = cam;
    params.dist_coeffs = [...params.dist_coeffs];

    const maxReproj = isFiniteNumber(params.max_reprojection_error_px)
      ? params.max_reprojection_error_px
      : 1.5;
    if (required) {
      if (!isFiniteNumber(params.reprojection_error_px) || params.reprojection_error_px < 0) {
        throw new CalibrationValidationError(
          'reprojection_error_px must be a non-negative number for checkerboard/charuco calibration'
        );
      }
      if (params.reprojection_error_px > maxReproj) {
        throw new CalibrationValidationError(
          `Calibration reprojection error ${params.reprojection_error_px.toFixed(3)} px exceeds limit (${maxReproj} px)`
        );
      }
      uncertainty.reprojection_error_px = params.reprojection_error_px;
    }
  };

  const maybeResolveHomography = (required: boolean): void => {
    const maxResidualMm = isFiniteNumber(params.max_homography_residual_mm)
      ? params.max_homography_residual_mm
      : 2.0;

    if (params.correspondences !== undefined) {
      const correspondences = parseCorrespondences(params.correspondences);
      const solved = solvePlanarHomographyPxToMm(correspondences);
      if (solved.rmsResidualMm > maxResidualMm) {
        throw new CalibrationValidationError(
          `Planar homography RMS residual ${solved.rmsResidualMm.toFixed(3)} mm exceeds limit (${maxResidualMm} mm)`
        );
      }
      params.homography_px_to_mm = solved.matrix;
      params.rms_residual_mm = Number(solved.rmsResidualMm.toFixed(4));
      uncertainty.homography_rms_residual_mm = Number(solved.rmsResidualMm.toFixed(4));
      return;
    }

    if (params.homography_px_to_mm !== undefined) {
      const H = asMatrix3x3(params.homography_px_to_mm, 'homography_px_to_mm');
      if (Math.abs(det3x3(H)) < 1e-12) {
        throw new CalibrationValidationError('homography_px_to_mm matrix is singular');
      }
      if (params.rms_residual_mm !== undefined) {
        if (!isFiniteNumber(params.rms_residual_mm) || params.rms_residual_mm < 0) {
          throw new CalibrationValidationError('rms_residual_mm must be non-negative');
        }
        if (params.rms_residual_mm > maxResidualMm) {
          throw new CalibrationValidationError(
            `Planar homography RMS residual ${params.rms_residual_mm.toFixed(3)} mm exceeds limit (${maxResidualMm} mm)`
          );
        }
        uncertainty.homography_rms_residual_mm = params.rms_residual_mm;
      }
      params.homography_px_to_mm = H;
      return;
    }

    if (required) {
      throw new CalibrationValidationError(
        'planar_homography requires either correspondences (4+ pairs) or homography_px_to_mm (3x3)'
      );
    }
  };

  if (method === 'reference_scale') {
    const ppm = maybeResolveScale();
    if (!ppm) {
      throw new CalibrationValidationError(
        'reference_scale requires pixels_per_mm or both reference_px and reference_mm'
      );
    }
    maybeResolveIntrinsics(false);
    if (!isFiniteNumber(uncertainty.scale_relative_uncertainty)) {
      const refPx = isFiniteNumber(params.reference_px) ? params.reference_px : 200;
      uncertainty.scale_relative_uncertainty = Number(Math.max(0.002, 1.0 / refPx).toFixed(4));
    }
  } else if (method === 'planar_homography') {
    maybeResolveIntrinsics(false);
    maybeResolveHomography(true);
    if (!isFiniteNumber(uncertainty.scale_relative_uncertainty)) {
      uncertainty.scale_relative_uncertainty = 0.005;
    }
  } else {
    maybeResolveIntrinsics(true);
    maybeResolveScale();
    maybeResolveHomography(false);
    if (!isFiniteNumber(uncertainty.scale_relative_uncertainty)) {
      uncertainty.scale_relative_uncertainty = 0.005;
    }
  }

  return { parameters: params, uncertainty };
}

export function computePixelDistance(p1: Point2D, p2: Point2D): number {
  return Math.hypot(p2.x - p1.x, p2.y - p1.y);
}

export function computeAngleDeg(p1: Point2D, vertex: Point2D, p3: Point2D): number {
  const v1x = p1.x - vertex.x;
  const v1y = p1.y - vertex.y;
  const v2x = p3.x - vertex.x;
  const v2y = p3.y - vertex.y;
  const mag1 = Math.hypot(v1x, v1y);
  const mag2 = Math.hypot(v2x, v2y);
  if (mag1 < 1e-6 || mag2 < 1e-6) {
    throw new CalibrationValidationError('Angle vertex legs must have non-zero length');
  }
  const cosTheta = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (mag1 * mag2)));
  return (Math.acos(cosTheta) * 180) / Math.PI;
}

export function computePolygonArea(points: Point2D[]): number {
  if (points.length < 3) {
    throw new CalibrationValidationError('Area measurement requires at least 3 polygon vertices');
  }
  let doubleArea = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    doubleArea += a.x * b.y - b.x * a.y;
  }
  return Math.abs(doubleArea) * 0.5;
}

function estimateLocalScaleMmPerPx(
  H: number[][],
  ptPx: Point2D
): {
  mmPerPx: number;
  anisotropy: number;
} {
  const p0 = applyHomography(H, ptPx);
  const px = applyHomography(H, { x: ptPx.x + 1, y: ptPx.y });
  const py = applyHomography(H, { x: ptPx.x, y: ptPx.y + 1 });
  const sx = Math.hypot(px.x - p0.x, px.y - p0.y);
  const sy = Math.hypot(py.x - p0.x, py.y - p0.y);
  const minS = Math.max(1e-9, Math.min(sx, sy));
  const maxS = Math.max(sx, sy);
  return {
    mmPerPx: 0.5 * (sx + sy),
    anisotropy: maxS / minS
  };
}

export interface ProfileSnapshotForMeasurement {
  id: string;
  version: number;
  method: CalibrationMethod;
  deviceId: string | null;
  cameraModel: string;
  cameraMode: string;
  parameters: Record<string, unknown>;
  referenceTarget: Record<string, unknown>;
  uncertainty: Record<string, unknown>;
}

export interface ComputeMeasurementInput {
  measurementKind: MeasurementKind;
  pointsPx: Point2D[];
  calibrationProfile: ProfileSnapshotForMeasurement | null;
  outOfPlane: boolean;
  coplanarVerified: boolean;
  pixelLocalizationSigmaPx: number;
  imageWidthPx?: number | null;
  imageHeightPx?: number | null;
}

export interface ComputedMeasurementResult {
  value: number;
  unit: string;
  coordinateSpace: CoordinateSpace;
  geometry: Record<string, unknown>;
  uncertainty: Record<string, unknown>;
  provenance: Record<string, unknown>;
  method: string;
  validityStatus: MeasurementValidity;
  warnings: string[];
}

export function computeServerMeasurement(
  input: ComputeMeasurementInput
): ComputedMeasurementResult {
  const { measurementKind, pointsPx, calibrationProfile, outOfPlane, coplanarVerified } = input;
  const sigmaPx = input.pixelLocalizationSigmaPx;

  if (measurementKind === 'distance' && pointsPx.length !== 2) {
    throw new CalibrationValidationError('distance measurement requires exactly 2 points_px');
  }
  if (measurementKind === 'angle' && pointsPx.length !== 3) {
    throw new CalibrationValidationError(
      'angle measurement requires exactly 3 points_px (p1, vertex, p3)'
    );
  }
  if (measurementKind === 'area' && pointsPx.length < 3) {
    throw new CalibrationValidationError('area measurement requires at least 3 points_px');
  }

  let pixelBaselineValue = 0;
  let pixelBaselineUnit = 'px';
  if (measurementKind === 'distance') {
    pixelBaselineValue = computePixelDistance(pointsPx[0]!, pointsPx[1]!);
    pixelBaselineUnit = 'px';
  } else if (measurementKind === 'angle') {
    pixelBaselineValue = computeAngleDeg(pointsPx[0]!, pointsPx[1]!, pointsPx[2]!);
    pixelBaselineUnit = 'deg';
  } else {
    pixelBaselineValue = computePolygonArea(pointsPx);
    pixelBaselineUnit = 'px2';
  }

  const baseGeometry: Record<string, unknown> = {
    points_px: pointsPx,
    pixel_baseline: {
      value: Number(pixelBaselineValue.toFixed(4)),
      unit: pixelBaselineUnit
    }
  };

  const baseLimitations = [
    '2D planar geometry only; depth/thickness along camera optical axis is not measured.',
    'Co-planarity with the reference/calibration plane is an operator-verified precondition.'
  ];

  // Gate 1: Out-of-plane / parallax refusal
  if (outOfPlane) {
    return {
      value: Number(pixelBaselineValue.toFixed(4)),
      unit: pixelBaselineUnit,
      coordinateSpace: 'pixel',
      geometry: baseGeometry,
      uncertainty: {
        pixel_localization_sigma_px: sigmaPx,
        abs_uncertainty:
          measurementKind === 'distance' ? Number((Math.SQRT2 * sigmaPx).toFixed(4)) : null,
        unit: pixelBaselineUnit
      },
      provenance: {
        coordinate_space: 'pixel',
        calibration_profile_id: calibrationProfile?.id ?? null,
        physical_units_refused: true,
        reason: 'out_of_plane_parallax_unsupported',
        limitations: [
          ...baseLimitations,
          'Target marked out-of-plane; single-view perspective scale varies with Z depth.'
        ]
      },
      method: 'pixel_only',
      validityStatus: 'out_of_plane_unsupported',
      warnings: [
        'Out-of-plane / 3D parallax measurement is unsupported from a single 2D camera view; physical units refused and pixel baseline returned.'
      ]
    };
  }

  // Gate 2: No calibration profile -> pixel-only fallback
  if (!calibrationProfile) {
    return {
      value: Number(pixelBaselineValue.toFixed(4)),
      unit: pixelBaselineUnit,
      coordinateSpace: 'pixel',
      geometry: baseGeometry,
      uncertainty: {
        pixel_localization_sigma_px: sigmaPx,
        abs_uncertainty:
          measurementKind === 'distance' ? Number((Math.SQRT2 * sigmaPx).toFixed(4)) : null,
        unit: pixelBaselineUnit
      },
      provenance: {
        coordinate_space: 'pixel',
        calibration_profile_id: null,
        limitations: baseLimitations
      },
      method: 'pixel_only',
      validityStatus: 'uncalibrated_pixel_only',
      warnings: ['No active calibration profile supplied; reporting pixel-space measurement only.']
    };
  }

  const params = calibrationProfile.parameters;
  const hasIntrinsics = Array.isArray(params.camera_matrix) && Array.isArray(params.dist_coeffs);
  const undistortedPoints = hasIntrinsics
    ? pointsPx.map((pt) =>
        undistortPointPx(pt, params.camera_matrix as number[][], params.dist_coeffs as number[])
      )
    : pointsPx;

  const hasHomography = Array.isArray(params.homography_px_to_mm);
  const hasPixelsPerMm = isFiniteNumber(params.pixels_per_mm) && params.pixels_per_mm > 0;

  if (!hasHomography && !hasPixelsPerMm) {
    return {
      value: Number(pixelBaselineValue.toFixed(4)),
      unit: pixelBaselineUnit,
      coordinateSpace: 'pixel',
      geometry: {
        ...baseGeometry,
        undistorted_points_px: undistortedPoints
      },
      uncertainty: {
        pixel_localization_sigma_px: sigmaPx,
        unit: pixelBaselineUnit
      },
      provenance: {
        coordinate_space: 'pixel',
        calibration_profile_id: calibrationProfile.id,
        calibration_version: calibrationProfile.version,
        calibration_method: calibrationProfile.method,
        limitations: baseLimitations
      },
      method: calibrationProfile.method,
      validityStatus: 'uncalibrated_pixel_only',
      warnings: [
        'Calibration profile contains camera intrinsics only without planar scale/homography; reporting pixel-space measurement only.'
      ]
    };
  }

  const warnings: string[] = [];
  let highTiltOrEdge = false;

  if (!coplanarVerified) {
    warnings.push(
      'Co-planarity with the calibration plane is an operator-verified precondition and was not explicitly confirmed.'
    );
  }

  if (
    input.imageWidthPx &&
    input.imageHeightPx &&
    !hasIntrinsics &&
    pointsPx.some(
      (pt) =>
        pt.x < input.imageWidthPx! * 0.03 ||
        pt.x > input.imageWidthPx! * 0.97 ||
        pt.y < input.imageHeightPx! * 0.03 ||
        pt.y > input.imageHeightPx! * 0.97
    )
  ) {
    highTiltOrEdge = true;
    warnings.push(
      'Measurement points fall near image edges without radial lens distortion correction.'
    );
  }

  const mappedPointsMm: Point2D[] = hasHomography
    ? undistortedPoints.map((pt) => applyHomography(params.homography_px_to_mm as number[][], pt))
    : undistortedPoints.map((pt) => {
        const ppm = params.pixels_per_mm as number;
        return { x: pt.x / ppm, y: pt.y / ppm };
      });

  let avgMmPerPx = hasPixelsPerMm ? 1 / (params.pixels_per_mm as number) : 0;
  if (hasHomography) {
    const H = params.homography_px_to_mm as number[][];
    const samples = undistortedPoints.map((pt) => estimateLocalScaleMmPerPx(H, pt));
    avgMmPerPx = samples.reduce((acc, s) => acc + s.mmPerPx, 0) / samples.length;
    const maxAnisotropy = Math.max(...samples.map((s) => s.anisotropy));
    if (maxAnisotropy > 2.5) {
      highTiltOrEdge = true;
      warnings.push(
        `High perspective tilt / foreshortening anisotropy (${maxAnisotropy.toFixed(2)}x) increases localization uncertainty.`
      );
    }
  }

  let physicalValue = 0;
  let physicalUnit = 'mm';
  let absUncertainty = 0;
  let relUncertaintyPct: number | null = null;

  const scaleRelSigma = isFiniteNumber(calibrationProfile.uncertainty.scale_relative_uncertainty)
    ? calibrationProfile.uncertainty.scale_relative_uncertainty
    : 0.005;
  const homographyResidualMm = isFiniteNumber(
    calibrationProfile.uncertainty.homography_rms_residual_mm
  )
    ? calibrationProfile.uncertainty.homography_rms_residual_mm
    : 0;

  if (measurementKind === 'distance') {
    physicalValue = computePixelDistance(mappedPointsMm[0]!, mappedPointsMm[1]!);
    physicalUnit = 'mm';
    const locSigmaMm = Math.SQRT2 * sigmaPx * avgMmPerPx;
    const scaleSigmaMm = physicalValue * scaleRelSigma;
    const residualTermMm = Math.SQRT2 * homographyResidualMm;
    absUncertainty = Math.hypot(locSigmaMm, scaleSigmaMm, residualTermMm);
    relUncertaintyPct = physicalValue > 1e-9 ? (absUncertainty / physicalValue) * 100 : null;
  } else if (measurementKind === 'angle') {
    physicalValue = computeAngleDeg(mappedPointsMm[0]!, mappedPointsMm[1]!, mappedPointsMm[2]!);
    physicalUnit = 'deg';
    const leg1Mm = Math.max(1e-3, computePixelDistance(mappedPointsMm[0]!, mappedPointsMm[1]!));
    const leg2Mm = Math.max(1e-3, computePixelDistance(mappedPointsMm[2]!, mappedPointsMm[1]!));
    const endpointSigmaMm = Math.hypot(sigmaPx * avgMmPerPx, homographyResidualMm);
    const angularSigmaRad = Math.hypot(endpointSigmaMm / leg1Mm, endpointSigmaMm / leg2Mm);
    absUncertainty = (angularSigmaRad * 180) / Math.PI;
    relUncertaintyPct = physicalValue > 1e-9 ? (absUncertainty / physicalValue) * 100 : null;
  } else {
    physicalValue = computePolygonArea(mappedPointsMm);
    physicalUnit = 'mm2';
    // First-order area uncertainty: 2 * scale_rel + perimeter_proxy * endpoint_sigma
    const approxSideMm = Math.sqrt(Math.max(1e-6, physicalValue));
    const locAreaSigma = 2 * approxSideMm * Math.hypot(sigmaPx * avgMmPerPx, homographyResidualMm);
    const scaleAreaSigma = 2 * scaleRelSigma * physicalValue;
    absUncertainty = Math.hypot(locAreaSigma, scaleAreaSigma);
    relUncertaintyPct = physicalValue > 1e-9 ? (absUncertainty / physicalValue) * 100 : null;
  }

  return {
    value: Number(physicalValue.toFixed(4)),
    unit: physicalUnit,
    coordinateSpace: 'planar_mm',
    geometry: {
      ...baseGeometry,
      undistorted_points_px: undistortedPoints.map((p) => ({
        x: Number(p.x.toFixed(3)),
        y: Number(p.y.toFixed(3))
      })),
      points_mm: mappedPointsMm.map((p) => ({
        x: Number(p.x.toFixed(3)),
        y: Number(p.y.toFixed(3))
      }))
    },
    uncertainty: {
      abs_uncertainty: Number(absUncertainty.toFixed(4)),
      relative_uncertainty_pct:
        relUncertaintyPct !== null ? Number(relUncertaintyPct.toFixed(3)) : null,
      unit: physicalUnit,
      pixel_localization_sigma_px: sigmaPx,
      scale_relative_uncertainty: scaleRelSigma,
      homography_rms_residual_mm: homographyResidualMm
    },
    provenance: {
      coordinate_space: 'planar_mm',
      calibration_profile_id: calibrationProfile.id,
      calibration_version: calibrationProfile.version,
      calibration_method: calibrationProfile.method,
      device_id: calibrationProfile.deviceId,
      camera_model: calibrationProfile.cameraModel,
      camera_mode: calibrationProfile.cameraMode,
      reference_target: calibrationProfile.referenceTarget,
      coplanar_verified: coplanarVerified,
      intrinsics_undistortion_applied: hasIntrinsics,
      limitations: baseLimitations
    },
    method: calibrationProfile.method,
    validityStatus: highTiltOrEdge ? 'warning_high_tilt_or_edge' : 'valid',
    warnings
  };
}

export interface CalibrationDriftAssessmentResult {
  drift_status: 'healthy' | 'recalibration_due' | 'drift_warning' | 'expired';
  recalibration_recommended: boolean;
  age_days: number;
  alerts: string[];
}

export function assessCalibrationProfileDrift(
  profile: {
    status: string;
    validFrom: Date;
    validUntil: Date | null;
    parametersJson: Record<string, unknown>;
  },
  now = new Date()
): CalibrationDriftAssessmentResult {
  const ageDays = Math.max(
    0,
    Number(((now.getTime() - profile.validFrom.getTime()) / (24 * 60 * 60 * 1000)).toFixed(2))
  );
  const alerts: string[] = [];
  let driftStatus: CalibrationDriftAssessmentResult['drift_status'] = 'healthy';

  if (profile.validUntil && profile.validUntil.getTime() <= now.getTime()) {
    driftStatus = 'expired';
    alerts.push(`Calibration profile expired on ${profile.validUntil.toISOString()}.`);
  } else {
    const reproj = profile.parametersJson.reprojection_error_px;
    const residualMm = profile.parametersJson.rms_residual_mm;
    const maxReproj = profile.parametersJson.max_reprojection_error_px;
    const maxReprojLimit = isFiniteNumber(maxReproj) ? maxReproj : 1.0;

    if (isFiniteNumber(reproj) && reproj >= maxReprojLimit * 0.75) {
      driftStatus = 'drift_warning';
      alerts.push(
        `Reprojection error (${reproj.toFixed(3)} px) exceeds 75% of tolerance (${maxReprojLimit} px).`
      );
    }
    if (isFiniteNumber(residualMm) && residualMm >= 0.5) {
      driftStatus = 'drift_warning';
      alerts.push(
        `Planar homography RMS residual (${residualMm.toFixed(3)} mm) is elevated (>= 0.500 mm).`
      );
    }

    if (profile.status === 'active') {
      if (ageDays > 30) {
        if (driftStatus === 'healthy') driftStatus = 'recalibration_due';
        alerts.push(`Calibration age (${ageDays.toFixed(1)} days) exceeds 30-day schedule.`);
      }
      if (profile.validUntil) {
        const daysRemaining =
          (profile.validUntil.getTime() - now.getTime()) / (24 * 60 * 60 * 1000);
        if (daysRemaining > 0 && daysRemaining <= 7) {
          if (driftStatus === 'healthy') driftStatus = 'recalibration_due';
          alerts.push(`Calibration expires in ${daysRemaining.toFixed(1)} days.`);
        }
      }
    }
  }

  return {
    drift_status: driftStatus,
    recalibration_recommended: profile.status === 'active' && driftStatus !== 'healthy',
    age_days: ageDays,
    alerts
  };
}
