import type { AnnotationType, DatasetProblemType } from '@camera-intel/api-contracts';

const SUPPORTED_ANNOTATION_SCHEMA_VERSIONS = new Set(['1', '1.0', 'p17.annotation.v1']);

const PROBLEM_TO_ALLOWED_ANNOTATION_TYPES: Record<DatasetProblemType, readonly AnnotationType[]> = {
  classification: ['classification'],
  quality: ['quality_label'],
  detection: ['bbox', 'polygon'],
  segmentation: ['polygon', 'instance_mask', 'semantic_mask'],
  regression: ['landmark', 'classification', 'quality_label']
};

const TRAINABLE_CLASSIFICATION_PROBLEM_TYPES = new Set<DatasetProblemType>([
  'classification',
  'quality'
]);

const TRAINABLE_CLASSIFICATION_ANNOTATION_TYPES = new Set<AnnotationType>([
  'classification',
  'quality_label'
]);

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
