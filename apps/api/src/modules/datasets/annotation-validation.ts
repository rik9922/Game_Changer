import {
  type AnnotationType,
  type DatasetProblemType,
  TRAINING_ARCHITECTURE_CATALOGUE,
  type TrainingArchitecture
} from '@camera-intel/api-contracts';

const SUPPORTED_ANNOTATION_SCHEMA_VERSIONS = new Set(['1', '1.0', 'p17.annotation.v1']);

const PROBLEM_TO_ALLOWED_ANNOTATION_TYPES: Record<DatasetProblemType, readonly AnnotationType[]> = {
  classification: ['classification'],
  quality: ['quality_label'],
  detection: ['bbox', 'polygon'],
  segmentation: ['polygon', 'instance_mask', 'semantic_mask'],
  regression: ['regression_target', 'landmark', 'classification', 'quality_label'],
  anomaly: ['anomaly_label', 'quality_label', 'classification']
};

const TRAINABLE_CLASSIFICATION_PROBLEM_TYPES = new Set<DatasetProblemType>([
  'classification',
  'quality'
]);

const TRAINABLE_CLASSIFICATION_ANNOTATION_TYPES = new Set<AnnotationType>([
  'classification',
  'quality_label'
]);

export interface NormalizedSpatialBox {
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
}

export interface NormalizedSpatialInstance {
  label: string;
  polygons: number[][][];
  mask_storage_key?: string;
}

export type AnnotationPayloadValidationResult =
  | {
      valid: true;
      annotation_type: AnnotationType;
      normalized_label: string;
    }
  | {
      valid: false;
      code:
        | 'UNSUPPORTED_TASK_ANNOTATION_COMBINATION'
        | 'UNSUPPORTED_ANNOTATION_SCHEMA'
        | 'INVALID_ANNOTATION_PAYLOAD';
      reason: string;
    };

export function allowedAnnotationTypesForProblem(
  problemType: DatasetProblemType
): readonly AnnotationType[] {
  return PROBLEM_TO_ALLOWED_ANNOTATION_TYPES[problemType] ?? [];
}

export function isClassificationTrainableProblemType(problemType: DatasetProblemType): boolean {
  return TRAINABLE_CLASSIFICATION_PROBLEM_TYPES.has(problemType);
}

export function isClassificationTrainableAnnotationType(
  annotationType: string
): annotationType is AnnotationType {
  return TRAINABLE_CLASSIFICATION_ANNOTATION_TYPES.has(annotationType as AnnotationType);
}

export interface NormalizedRegressionTarget {
  target_value: number;
  target_variable: string;
  target_unit: string;
}

export function getTaskTypeForArchitecture(
  architecture: TrainingArchitecture | string
): 'classification' | 'detection' | 'segmentation' | 'anomaly' | 'regression' {
  const found = TRAINING_ARCHITECTURE_CATALOGUE.find((d) => d.id === architecture);
  return found?.task_type ?? 'classification';
}

export function isTrainableProblemTypeForArchitecture(
  problemType: DatasetProblemType,
  architecture: TrainingArchitecture | string
): boolean {
  const taskType = getTaskTypeForArchitecture(architecture);
  if (taskType === 'detection') return problemType === 'detection';
  if (taskType === 'segmentation') return problemType === 'segmentation';
  if (taskType === 'anomaly') return problemType === 'anomaly';
  if (taskType === 'regression') return problemType === 'regression';
  return isClassificationTrainableProblemType(problemType);
}

export function isTrainableAnnotationForArchitecture(
  annotationType: string,
  architecture: TrainingArchitecture | string
): boolean {
  const taskType = getTaskTypeForArchitecture(architecture);
  if (taskType === 'detection') {
    return annotationType === 'bbox' || annotationType === 'polygon';
  }
  if (taskType === 'segmentation') {
    return (
      annotationType === 'polygon' ||
      annotationType === 'instance_mask' ||
      annotationType === 'semantic_mask'
    );
  }
  if (taskType === 'anomaly') {
    return (
      annotationType === 'anomaly_label' ||
      annotationType === 'quality_label' ||
      annotationType === 'classification'
    );
  }
  if (taskType === 'regression') {
    return annotationType === 'regression_target' || annotationType === 'landmark';
  }
  return isClassificationTrainableAnnotationType(annotationType);
}

export function normalizeAnomalyLabel(raw: unknown): 'normal' | 'anomalous' | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  if (s === 'normal' || s === 'pass' || s === 'ok' || s === 'healthy') return 'normal';
  if (s === 'anomalous' || s === 'anomaly' || s === 'defect' || s === 'defective' || s === 'fail')
    return 'anomalous';
  return null;
}

export function extractRegressionTarget(
  payload: Record<string, unknown>
): NormalizedRegressionTarget | null {
  const rawVal = payload.target_value;
  if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) return null;
  const varName =
    typeof payload.target_variable === 'string' && payload.target_variable.trim().length > 0
      ? payload.target_variable.trim()
      : typeof payload.label === 'string' && payload.label.trim().length > 0
        ? payload.label.trim()
        : '';
  const unitName =
    typeof payload.target_unit === 'string' && payload.target_unit.trim().length > 0
      ? payload.target_unit.trim()
      : 'unit';
  if (!varName) return null;
  return {
    target_value: rawVal,
    target_variable: varName,
    target_unit: unitName
  };
}

function parsePositiveBox(
  raw: unknown
): { x: number; y: number; width: number; height: number } | null {
  if (Array.isArray(raw) && raw.length === 4) {
    const [x, y, w, h] = raw;
    if (
      typeof x === 'number' &&
      Number.isFinite(x) &&
      typeof y === 'number' &&
      Number.isFinite(y) &&
      typeof w === 'number' &&
      Number.isFinite(w) &&
      w > 0 &&
      typeof h === 'number' &&
      Number.isFinite(h) &&
      h > 0
    ) {
      return { x, y, width: w, height: h };
    }
    return null;
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const w = obj.width ?? obj.w;
    const h = obj.height ?? obj.h;
    if (
      typeof obj.x === 'number' &&
      Number.isFinite(obj.x) &&
      typeof obj.y === 'number' &&
      Number.isFinite(obj.y) &&
      typeof w === 'number' &&
      Number.isFinite(w) &&
      w > 0 &&
      typeof h === 'number' &&
      Number.isFinite(h) &&
      h > 0
    ) {
      return { x: obj.x, y: obj.y, width: w, height: h };
    }
  }
  return null;
}

function parsePolygonCoords(raw: unknown): number[][] | null {
  if (!Array.isArray(raw)) return null;
  if (
    raw.length >= 6 &&
    raw.length % 2 === 0 &&
    raw.every((n) => typeof n === 'number' && Number.isFinite(n))
  ) {
    const pts: number[][] = [];
    for (let i = 0; i < raw.length; i += 2) {
      pts.push([Number(raw[i]), Number(raw[i + 1])]);
    }
    return pts;
  }
  if (raw.length >= 3) {
    const pts: number[][] = [];
    for (const pt of raw) {
      if (
        Array.isArray(pt) &&
        pt.length === 2 &&
        typeof pt[0] === 'number' &&
        typeof pt[1] === 'number'
      ) {
        pts.push([pt[0], pt[1]]);
      } else if (pt && typeof pt === 'object') {
        const obj = pt as Record<string, unknown>;
        if (typeof obj.x === 'number' && typeof obj.y === 'number') {
          pts.push([obj.x, obj.y]);
        } else {
          return null;
        }
      } else {
        return null;
      }
    }
    return pts.length >= 3 ? pts : null;
  }
  return null;
}

function cleanItemLabel(raw: unknown, fallback: string): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed && trimmed.toLowerCase() !== 'unlabeled') {
      return trimmed;
    }
  }
  return fallback;
}

export function extractSpatialDetectionBoxes(
  payload: Record<string, unknown>,
  annotationType: string
): NormalizedSpatialBox[] {
  const defaultLabel = cleanItemLabel(payload.label, '');
  if (
    !defaultLabel &&
    annotationType === 'bbox' &&
    !Array.isArray(payload.boxes) &&
    !Array.isArray(payload.objects) &&
    !Array.isArray(payload.shapes)
  ) {
    return [];
  }
  const boxes: NormalizedSpatialBox[] = [];
  const pushBox = (rawBox: unknown, rawLabel: unknown) => {
    const parsed = parsePositiveBox(rawBox);
    const lbl = cleanItemLabel(rawLabel, defaultLabel);
    if (parsed && lbl) {
      boxes.push({ ...parsed, label: lbl });
    }
  };
  const pushPolyAsBox = (rawPoly: unknown, rawLabel: unknown) => {
    const pts = parsePolygonCoords(rawPoly);
    const lbl = cleanItemLabel(rawLabel, defaultLabel);
    if (!pts || !lbl) return;
    const xs = pts.map((p) => p[0]!);
    const ys = pts.map((p) => p[1]!);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    if (maxX > minX && maxY > minY) {
      boxes.push({ x: minX, y: minY, width: maxX - minX, height: maxY - minY, label: lbl });
    }
  };

  if (payload.bbox !== undefined) {
    pushBox(payload.bbox, payload.label);
  }
  if (Array.isArray(payload.boxes)) {
    for (const item of payload.boxes) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const obj = item as Record<string, unknown>;
        pushBox(obj.bbox ?? obj, obj.label);
      } else {
        pushBox(item, payload.label);
      }
    }
  }
  if (Array.isArray(payload.objects)) {
    for (const item of payload.objects) {
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        pushBox(obj.bbox, obj.label);
      }
    }
  }
  if (Array.isArray(payload.shapes)) {
    for (const shape of payload.shapes) {
      if (!shape || typeof shape !== 'object') continue;
      const obj = shape as Record<string, unknown>;
      if (obj.bbox !== undefined) {
        pushBox(obj.bbox, obj.label);
      } else if (Array.isArray(obj.segmentation)) {
        for (const poly of obj.segmentation) pushPolyAsBox(poly, obj.label);
      } else if (obj.points !== undefined) {
        pushPolyAsBox(obj.points, obj.label);
      }
    }
  }
  if (annotationType === 'polygon' && boxes.length === 0) {
    if (payload.points !== undefined) pushPolyAsBox(payload.points, payload.label);
    if (Array.isArray(payload.polygons)) {
      for (const poly of payload.polygons) {
        if (poly && typeof poly === 'object') {
          const obj = poly as Record<string, unknown>;
          pushPolyAsBox(obj.points, obj.label);
        }
      }
    }
    if (Array.isArray(payload.segmentation)) {
      for (const seg of payload.segmentation) pushPolyAsBox(seg, payload.label);
    }
  }
  return boxes;
}

export function extractSpatialSegmentationInstances(
  payload: Record<string, unknown>
): NormalizedSpatialInstance[] {
  const defaultLabel = cleanItemLabel(payload.label, '');
  const instances: NormalizedSpatialInstance[] = [];

  if (payload.points !== undefined) {
    const pts = parsePolygonCoords(payload.points);
    if (pts && defaultLabel) {
      instances.push({ label: defaultLabel, polygons: [pts] });
    }
  }
  if (Array.isArray(payload.polygons)) {
    for (const poly of payload.polygons) {
      if (poly && typeof poly === 'object') {
        const obj = poly as Record<string, unknown>;
        const pts = parsePolygonCoords(obj.points);
        const lbl = cleanItemLabel(obj.label, defaultLabel);
        if (pts && lbl) {
          instances.push({ label: lbl, polygons: [pts] });
        }
      }
    }
  }
  if (Array.isArray(payload.segmentation)) {
    const polys = payload.segmentation
      .map(parsePolygonCoords)
      .filter((p): p is number[][] => p !== null);
    if (polys.length > 0 && defaultLabel) {
      instances.push({ label: defaultLabel, polygons: polys });
    }
  }
  if (Array.isArray(payload.shapes)) {
    for (const shape of payload.shapes) {
      if (!shape || typeof shape !== 'object') continue;
      const obj = shape as Record<string, unknown>;
      const lbl = cleanItemLabel(obj.label, defaultLabel);
      if (!lbl) continue;
      const polys: number[][][] = [];
      if (Array.isArray(obj.segmentation)) {
        for (const seg of obj.segmentation) {
          const pts = parsePolygonCoords(seg);
          if (pts) polys.push(pts);
        }
      }
      if (obj.points !== undefined) {
        const pts = parsePolygonCoords(obj.points);
        if (pts) polys.push(pts);
      }
      const maskKey =
        typeof obj.mask_storage_key === 'string' && obj.mask_storage_key.trim()
          ? obj.mask_storage_key.trim()
          : undefined;
      if (polys.length > 0 || maskKey) {
        instances.push({
          label: lbl,
          polygons: polys,
          ...(maskKey ? { mask_storage_key: maskKey } : {})
        });
      }
    }
  }
  if (
    instances.length === 0 &&
    typeof payload.mask_storage_key === 'string' &&
    payload.mask_storage_key.trim() &&
    defaultLabel
  ) {
    instances.push({
      label: defaultLabel,
      polygons: [],
      mask_storage_key: payload.mask_storage_key.trim()
    });
  }
  return instances;
}

function isFinitePositiveBox(raw: unknown): boolean {
  if (Array.isArray(raw) && raw.length === 4) {
    const [x, y, w, h] = raw;
    return (
      typeof x === 'number' &&
      Number.isFinite(x) &&
      typeof y === 'number' &&
      Number.isFinite(y) &&
      typeof w === 'number' &&
      Number.isFinite(w) &&
      w > 0 &&
      typeof h === 'number' &&
      Number.isFinite(h) &&
      h > 0
    );
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const w = obj.width ?? obj.w;
    const h = obj.height ?? obj.h;
    return (
      typeof obj.x === 'number' &&
      Number.isFinite(obj.x) &&
      typeof obj.y === 'number' &&
      Number.isFinite(obj.y) &&
      typeof w === 'number' &&
      Number.isFinite(w) &&
      w > 0 &&
      typeof h === 'number' &&
      Number.isFinite(h) &&
      h > 0
    );
  }
  return false;
}

function isValidPolygonPointsArray(raw: unknown): boolean {
  if (!Array.isArray(raw) || raw.length < 3) return false;
  return raw.every((pt) => {
    if (Array.isArray(pt) && pt.length === 2) {
      return (
        typeof pt[0] === 'number' &&
        Number.isFinite(pt[0]) &&
        typeof pt[1] === 'number' &&
        Number.isFinite(pt[1])
      );
    }
    if (pt && typeof pt === 'object') {
      const p = pt as Record<string, unknown>;
      return (
        typeof p.x === 'number' &&
        Number.isFinite(p.x) &&
        typeof p.y === 'number' &&
        Number.isFinite(p.y)
      );
    }
    return false;
  });
}

function isValidPolygonNumbers(raw: unknown): boolean {
  if (!Array.isArray(raw) || raw.length < 6 || raw.length % 2 !== 0) return false;
  return raw.every((n) => typeof n === 'number' && Number.isFinite(n));
}

function extractLabelString(payload: Record<string, unknown>): string | null {
  if (typeof payload.label !== 'string') return null;
  const trimmed = payload.label.trim();
  if (!trimmed || trimmed.toLowerCase() === 'unlabeled') return null;
  return trimmed;
}

/**
 * Validate that an annotation's type and payload strictly satisfy the dataset problem contract.
 * Never coerces missing/invalid labels into `'unlabeled'`.
 */
export function validateAnnotationPayloadForProblem(input: {
  problemType: DatasetProblemType;
  annotationType: string;
  payload: Record<string, unknown>;
}): AnnotationPayloadValidationResult {
  const { problemType, annotationType, payload } = input;
  const allowed = allowedAnnotationTypesForProblem(problemType);
  if (!allowed.includes(annotationType as AnnotationType)) {
    return {
      valid: false,
      code: 'UNSUPPORTED_TASK_ANNOTATION_COMBINATION',
      reason: `Annotation type '${annotationType}' is incompatible with dataset problem_type '${problemType}'`
    };
  }

  const rawSchemaVer = payload.annotation_schema_version ?? payload.schema_version;
  if (rawSchemaVer !== undefined) {
    const normalizedVer =
      typeof rawSchemaVer === 'number' ? String(rawSchemaVer) : String(rawSchemaVer).trim();
    if (!SUPPORTED_ANNOTATION_SCHEMA_VERSIONS.has(normalizedVer)) {
      return {
        valid: false,
        code: 'UNSUPPORTED_ANNOTATION_SCHEMA',
        reason: `Unsupported annotation schema version '${normalizedVer}'`
      };
    }
  }

  if (annotationType === 'classification' || annotationType === 'quality_label') {
    const label = extractLabelString(payload);
    if (!label) {
      return {
        valid: false,
        code: 'INVALID_ANNOTATION_PAYLOAD',
        reason: `Annotation '${annotationType}' requires a non-empty, non-'unlabeled' payload.label`
      };
    }
    if (
      payload.bbox !== undefined ||
      payload.boxes !== undefined ||
      payload.polygons !== undefined ||
      payload.segmentation !== undefined ||
      payload.mask !== undefined
    ) {
      return {
        valid: false,
        code: 'UNSUPPORTED_TASK_ANNOTATION_COMBINATION',
        reason: `Classification annotation '${annotationType}' must not embed spatial geometry fields as labels`
      };
    }
    return {
      valid: true,
      annotation_type: annotationType,
      normalized_label: label
    };
  }

  if (annotationType === 'bbox') {
    const label = extractLabelString(payload);
    const hasSingleBox = isFinitePositiveBox(payload.bbox);
    const hasBoxesArray =
      Array.isArray(payload.boxes) &&
      payload.boxes.length > 0 &&
      payload.boxes.every((item) => {
        if (isFinitePositiveBox(item)) return true;
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          return isFinitePositiveBox(obj.bbox) || isFinitePositiveBox([obj.x, obj.y, obj.w, obj.h]);
        }
        return false;
      });
    const hasObjectsArray =
      Array.isArray(payload.objects) &&
      payload.objects.length > 0 &&
      payload.objects.every(
        (obj) =>
          obj &&
          typeof obj === 'object' &&
          isFinitePositiveBox((obj as Record<string, unknown>).bbox)
      );
    // COCO imports staged as 'bbox' when the sample had segmentation or bbox also carry shapes
    const hasCocoShapes =
      Array.isArray(payload.shapes) &&
      payload.shapes.length > 0 &&
      payload.shapes.every((shape) => {
        if (!shape || typeof shape !== 'object') return false;
        const s = shape as Record<string, unknown>;
        return (
          isFinitePositiveBox(s.bbox) ||
          (Array.isArray(s.segmentation) && s.segmentation.some(isValidPolygonNumbers))
        );
      });
    if (!hasSingleBox && !hasBoxesArray && !hasObjectsArray && !hasCocoShapes) {
      return {
        valid: false,
        code: 'INVALID_ANNOTATION_PAYLOAD',
        reason: "BBox annotation requires valid positive '[x, y, w, h]' coordinates"
      };
    }
    return {
      valid: true,
      annotation_type: 'bbox',
      normalized_label: label ?? 'object'
    };
  }

  if (
    annotationType === 'polygon' ||
    annotationType === 'instance_mask' ||
    annotationType === 'semantic_mask'
  ) {
    const label = extractLabelString(payload);
    const hasPoints = isValidPolygonPointsArray(payload.points);
    const hasPolygons =
      Array.isArray(payload.polygons) &&
      payload.polygons.length > 0 &&
      payload.polygons.every(
        (poly) =>
          poly &&
          typeof poly === 'object' &&
          isValidPolygonPointsArray((poly as Record<string, unknown>).points)
      );
    const hasSegmentation =
      Array.isArray(payload.segmentation) &&
      payload.segmentation.length > 0 &&
      payload.segmentation.every(isValidPolygonNumbers);
    const hasMaskKey =
      typeof payload.mask_storage_key === 'string' && payload.mask_storage_key.trim().length > 0;
    const hasShapes = Array.isArray(payload.shapes) && payload.shapes.length > 0;
    if (!hasPoints && !hasPolygons && !hasSegmentation && !hasMaskKey && !hasShapes) {
      return {
        valid: false,
        code: 'INVALID_ANNOTATION_PAYLOAD',
        reason: `Spatial annotation '${annotationType}' requires valid polygon coordinates or mask reference`
      };
    }
    return {
      valid: true,
      annotation_type: annotationType,
      normalized_label: label ?? 'segment'
    };
  }

  if (annotationType === 'anomaly_label') {
    const rawStatus = payload.status ?? payload.label;
    const normalized = normalizeAnomalyLabel(rawStatus);
    if (!normalized) {
      return {
        valid: false,
        code: 'INVALID_ANNOTATION_PAYLOAD',
        reason:
          "Anomaly annotation requires payload.label or payload.status in ('normal', 'pass', 'ok', 'anomalous', 'defect', 'fail')"
      };
    }
    return {
      valid: true,
      annotation_type: 'anomaly_label',
      normalized_label: normalized
    };
  }

  if (annotationType === 'regression_target') {
    const target = extractRegressionTarget(payload);
    if (!target) {
      return {
        valid: false,
        code: 'INVALID_ANNOTATION_PAYLOAD',
        reason:
          "Regression annotation requires finite numeric 'target_value' and non-empty 'target_variable'"
      };
    }
    return {
      valid: true,
      annotation_type: 'regression_target',
      normalized_label: target.target_variable
    };
  }

  // landmark
  const label = extractLabelString(payload);
  const hasKeypoints =
    Array.isArray(payload.keypoints) &&
    payload.keypoints.length > 0 &&
    payload.keypoints.every((n) => typeof n === 'number' && Number.isFinite(n));
  if (!hasKeypoints && !label) {
    return {
      valid: false,
      code: 'INVALID_ANNOTATION_PAYLOAD',
      reason: "Landmark annotation requires finite 'keypoints' or a valid 'label'"
    };
  }
  return {
    valid: true,
    annotation_type: 'landmark',
    normalized_label: label ?? 'landmark'
  };
}
