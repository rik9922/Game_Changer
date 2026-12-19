import crypto from 'node:crypto';
import type { TaskPackManifest } from '@camera-intel/api-contracts';

export const PLATFORM_VERSION = '0.1.0';

export const APPROVED_ADAPTERS = new Set([
  'opencv_baseline',
  'opencv_calibration',
  'sample_color_histogram',
  'opencv_particle_watershed',
  'opencv_surface_anomaly',
  'opencv_surface_coreset_v2',
  'opencv_microscopy_morphology',
  'opencv_microscopy_morphology_v2',
  'declarative_pipeline'
]);

export const APPROVED_PIPELINE_STAGE_KINDS = new Set([
  'preprocess',
  'quality_gate',
  'classical_cv',
  'onnx_classifier',
  'onnx_detector',
  'onnx_segmenter',
  'onnx_anomaly',
  'onnx_regressor',
  'postprocess_metrology'
]);

const ONNX_STAGE_KINDS = new Set([
  'onnx_classifier',
  'onnx_detector',
  'onnx_segmenter',
  'onnx_anomaly',
  'onnx_regressor'
]);

const BANNED_LICENCE_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bagpl(?:-?3(?:\.0)?)?\b/i, label: 'AGPL' },
  { pattern: /\bgpl(?:-?[23](?:\.0)?)?\b/i, label: 'GPL' },
  { pattern: /\bultralytics\b/i, label: 'ultralytics' },
  { pattern: /\bproprietary\b/i, label: 'proprietary' },
  { pattern: /\bnon[- ]?commercial\b/i, label: 'non-commercial' },
  { pattern: /\bcc-by-nc\b/i, label: 'CC-BY-NC' }
];

function scanLicenceStrings(value: unknown, trail: string, hits: string[]): void {
  if (typeof value === 'string') {
    for (const rule of BANNED_LICENCE_PATTERNS) {
      if (rule.pattern.test(value)) {
        hits.push(`${rule.label} in ${trail}`);
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      scanLicenceStrings(value[i], `${trail}[${i}]`, hits);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      scanLicenceStrings(v, `${trail}.${k}`, hits);
    }
  }
}

export function assertPermissiveLicence(rawLicence: unknown, contextLabel: string): void {
  const hits: string[] = [];
  scanLicenceStrings(rawLicence, contextLabel, hits);
  if (hits.length > 0) {
    throw new TaskPackValidationError(
      'LICENCE_POLICY_VIOLATION',
      `Prohibited copyleft/restricted licence or Ultralytics dependency (${hits.join('; ')}); use MIT/Apache-2.0/BSD components only (ADR-005)`
    );
  }
}

export const FORBIDDEN_EXECUTABLE_KEYS = new Set([
  'script',
  'scripts',
  'command',
  'commands',
  'shell',
  'entrypoint',
  'code',
  'eval',
  'exec',
  'binary',
  'wasm_module',
  'python_file',
  'module_path',
  'hook',
  'hooks',
  'run_command'
]);

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$/;
const SEMVER_REGEX = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export class TaskPackValidationError extends Error {
  constructor(
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'TaskPackValidationError';
  }
}

export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJsonStringify(v)}`)
    .join(',')}}`;
}

export function computeManifestSha256(manifest: Record<string, unknown>): string {
  return crypto.createHash('sha256').update(canonicalJsonStringify(manifest)).digest('hex');
}

function scanForForbiddenExecutableKeys(value: unknown, trail = ''): void {
  if (value === null || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      scanForForbiddenExecutableKeys(value[i], `${trail}[${i}]`);
    }
    return;
  }
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    const normalized = key.trim().toLowerCase();
    if (FORBIDDEN_EXECUTABLE_KEYS.has(normalized)) {
      throw new TaskPackValidationError(
        'INVALID_TASK_PACK_MANIFEST',
        `Arbitrary executable field '${key}' at '${trail || 'root'}' is prohibited in Task Pack manifests`
      );
    }
    scanForForbiddenExecutableKeys(val, trail ? `${trail}.${key}` : key);
  }
}

export function compareSemver(a: string, b: string): number {
  const ma = SEMVER_REGEX.exec(a);
  const mb = SEMVER_REGEX.exec(b);
  if (!ma || !mb) {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      `Invalid semantic version comparison: '${a}' vs '${b}'`
    );
  }
  for (let i = 1; i <= 3; i += 1) {
    const da = Number(ma[i]);
    const db = Number(mb[i]);
    if (da !== db) {
      return da < db ? -1 : 1;
    }
  }
  return 0;
}

export function validateTaskPackManifest(raw: unknown): TaskPackManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      'Task Pack manifest must be a JSON object'
    );
  }

  scanForForbiddenExecutableKeys(raw);

  const obj = raw as Record<string, unknown>;
  if (obj.manifest_version !== '1') {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      "manifest_version must equal '1'"
    );
  }
  if (typeof obj.id !== 'string' || !SLUG_REGEX.test(obj.id)) {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      'Task Pack id must be lowercase alphanumeric/hyphen slug (3..80 chars)'
    );
  }
  if (typeof obj.version !== 'string' || !SEMVER_REGEX.test(obj.version)) {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      'Task Pack version must be strict MAJOR.MINOR.PATCH semver'
    );
  }
  if (typeof obj.display_name !== 'string' || obj.display_name.trim().length < 2) {
    throw new TaskPackValidationError('INVALID_TASK_PACK_MANIFEST', 'display_name is required');
  }
  if (typeof obj.domain !== 'string' || obj.domain.trim().length < 2) {
    throw new TaskPackValidationError('INVALID_TASK_PACK_MANIFEST', 'domain is required');
  }
  for (const field of ['intended_use', 'non_goals', 'limitations'] as const) {
    const arr = obj[field];
    if (
      !Array.isArray(arr) ||
      arr.length === 0 ||
      !arr.every((x) => typeof x === 'string' && x.trim().length > 0)
    ) {
      throw new TaskPackValidationError(
        'INVALID_TASK_PACK_MANIFEST',
        `${field} must be a non-empty array of non-empty strings`
      );
    }
  }

  const inputs = obj.inputs as Record<string, unknown> | undefined;
  if (
    !inputs ||
    typeof inputs !== 'object' ||
    !Array.isArray(inputs.media) ||
    inputs.media.length === 0 ||
    !inputs.media.every((m) => typeof m === 'string' && m.includes('/'))
  ) {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      'inputs.media must be a non-empty list of MIME types'
    );
  }
  const minImages = inputs.min_images;
  const maxImages = inputs.max_images;
  if (
    typeof minImages !== 'number' ||
    !Number.isInteger(minImages) ||
    minImages < 1 ||
    typeof maxImages !== 'number' ||
    !Number.isInteger(maxImages) ||
    maxImages < minImages ||
    maxImages > 50
  ) {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      'inputs.min_images and inputs.max_images must satisfy 1 <= min_images <= max_images <= 50'
    );
  }

  if (
    !obj.parameters_schema ||
    typeof obj.parameters_schema !== 'object' ||
    Array.isArray(obj.parameters_schema)
  ) {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      'parameters_schema must be a JSON object'
    );
  }
  if (
    !obj.result_schema ||
    typeof obj.result_schema !== 'object' ||
    Array.isArray(obj.result_schema)
  ) {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      'result_schema must be a JSON object'
    );
  }

  const execution = obj.execution as Record<string, unknown> | undefined;
  if (!execution || typeof execution !== 'object') {
    throw new TaskPackValidationError('INVALID_TASK_PACK_MANIFEST', 'execution block is required');
  }
  if (typeof execution.adapter !== 'string' || !APPROVED_ADAPTERS.has(execution.adapter)) {
    throw new TaskPackValidationError(
      'UNTRUSTED_EXECUTION_ADAPTER',
      `Execution adapter '${String(execution.adapter ?? '')}' is not in the approved platform allowlist`
    );
  }
  const maxRuntime = execution.max_runtime_seconds;
  const maxMem = execution.max_memory_mb;
  if (
    typeof maxRuntime !== 'number' ||
    !Number.isInteger(maxRuntime) ||
    maxRuntime < 5 ||
    maxRuntime > 3600
  ) {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      'execution.max_runtime_seconds must be an integer between 5 and 3600'
    );
  }
  if (typeof maxMem !== 'number' || !Number.isInteger(maxMem) || maxMem < 64 || maxMem > 4096) {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      'execution.max_memory_mb must be an integer between 64 and 4096'
    );
  }
  if (typeof execution.cancellation_supported !== 'boolean') {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      'execution.cancellation_supported must be a boolean'
    );
  }

  const reqs = obj.requirements as Record<string, unknown> | undefined;
  if (!reqs || typeof reqs !== 'object') {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      'requirements block is required'
    );
  }
  if (reqs.network !== false) {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      'requirements.network must be false (local-first offline execution required)'
    );
  }
  if (typeof reqs.calibration !== 'string' || reqs.calibration.trim().length === 0) {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      'requirements.calibration string is required'
    );
  }
  if (
    typeof reqs.min_platform_version !== 'string' ||
    !SEMVER_REGEX.test(reqs.min_platform_version)
  ) {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      'requirements.min_platform_version must be strict semver'
    );
  }
  if (compareSemver(reqs.min_platform_version, PLATFORM_VERSION) > 0) {
    throw new TaskPackValidationError(
      'INCOMPATIBLE_PLATFORM_VERSION',
      `Task Pack requires platform >= ${reqs.min_platform_version}, current platform is ${PLATFORM_VERSION}`
    );
  }

  const licence = obj.licence as Record<string, unknown> | undefined;
  if (
    !licence ||
    typeof licence !== 'object' ||
    typeof licence.pack !== 'string' ||
    !licence.pack.trim()
  ) {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      'licence.pack declaration is required'
    );
  }
  assertPermissiveLicence(licence, 'licence');

  const rawPipeline = obj.execution_pipeline;
  if (execution.adapter === 'declarative_pipeline' && rawPipeline === undefined) {
    throw new TaskPackValidationError(
      'INVALID_TASK_PACK_MANIFEST',
      "execution.adapter 'declarative_pipeline' requires a non-empty execution_pipeline array"
    );
  }
  if (rawPipeline !== undefined) {
    if (!Array.isArray(rawPipeline) || rawPipeline.length === 0 || rawPipeline.length > 16) {
      throw new TaskPackValidationError(
        'INVALID_TASK_PACK_MANIFEST',
        'execution_pipeline must be a non-empty array of 1..16 stage definitions'
      );
    }
    const seenIds = new Set<string>();
    for (let idx = 0; idx < rawPipeline.length; idx += 1) {
      const stage = rawPipeline[idx] as Record<string, unknown> | undefined;
      if (!stage || typeof stage !== 'object' || Array.isArray(stage)) {
        throw new TaskPackValidationError(
          'INVALID_TASK_PACK_MANIFEST',
          `execution_pipeline[${idx}] must be an object`
        );
      }
      if (typeof stage.id !== 'string' || !stage.id.trim()) {
        throw new TaskPackValidationError(
          'INVALID_TASK_PACK_MANIFEST',
          `execution_pipeline[${idx}].id must be a non-empty string`
        );
      }
      if (seenIds.has(stage.id)) {
        throw new TaskPackValidationError(
          'INVALID_TASK_PACK_MANIFEST',
          `Duplicate pipeline stage id '${stage.id}'`
        );
      }
      seenIds.add(stage.id);
      if (typeof stage.kind !== 'string' || !APPROVED_PIPELINE_STAGE_KINDS.has(stage.kind)) {
        throw new TaskPackValidationError(
          'UNTRUSTED_PIPELINE_STAGE',
          `Pipeline stage '${stage.id}' kind '${String(stage.kind ?? '')}' is not in the approved stage allowlist`
        );
      }
      if (
        stage.params !== undefined &&
        (stage.params === null || typeof stage.params !== 'object' || Array.isArray(stage.params))
      ) {
        throw new TaskPackValidationError(
          'INVALID_TASK_PACK_MANIFEST',
          `execution_pipeline[${idx}].params must be a JSON object`
        );
      }
      if (ONNX_STAGE_KINDS.has(stage.kind)) {
        const ref = stage.model_ref as Record<string, unknown> | undefined;
        if (
          !ref ||
          typeof ref !== 'object' ||
          typeof ref.name !== 'string' ||
          !ref.name.trim() ||
          typeof ref.version !== 'string' ||
          !ref.version.trim()
        ) {
          throw new TaskPackValidationError(
            'INVALID_TASK_PACK_MANIFEST',
            `Stage '${stage.id}' (${stage.kind}) requires model_ref { name, version }`
          );
        }
      }
    }
  }

  if (obj.live !== undefined) {
    if (obj.live === null || typeof obj.live !== 'object' || Array.isArray(obj.live)) {
      throw new TaskPackValidationError(
        'INVALID_TASK_PACK_MANIFEST',
        'live block must be a JSON object when supplied'
      );
    }
    const live = obj.live as Record<string, unknown>;
    if (typeof live.supports_live_input !== 'boolean') {
      throw new TaskPackValidationError(
        'INVALID_TASK_PACK_MANIFEST',
        'live.supports_live_input must be a boolean'
      );
    }
    if (live.supports_live_input === true && execution.adapter === 'opencv_calibration') {
      throw new TaskPackValidationError(
        'LIVE_CAPABILITY_UNSUPPORTED',
        'Multi-view calibration adapter (opencv_calibration) cannot declare supports_live_input=true'
      );
    }
    if (live.cadence !== undefined) {
      const cadence = live.cadence as Record<string, unknown> | null;
      if (!cadence || typeof cadence !== 'object' || Array.isArray(cadence)) {
        throw new TaskPackValidationError(
          'INVALID_TASK_PACK_MANIFEST',
          'live.cadence must be a JSON object'
        );
      }
      const minFps = cadence.min_fps;
      const prefFps = cadence.preferred_fps;
      const maxFps = cadence.max_fps;
      if (
        typeof minFps !== 'number' ||
        typeof prefFps !== 'number' ||
        typeof maxFps !== 'number' ||
        !Number.isInteger(minFps) ||
        !Number.isInteger(prefFps) ||
        !Number.isInteger(maxFps) ||
        minFps < 1 ||
        prefFps < minFps ||
        maxFps < prefFps ||
        maxFps > 30
      ) {
        throw new TaskPackValidationError(
          'INVALID_TASK_PACK_MANIFEST',
          'live.cadence FPS values must satisfy 1 <= min_fps <= preferred_fps <= max_fps <= 30'
        );
      }
      if (cadence.backpressure_policy !== 'latest_frame_wins') {
        throw new TaskPackValidationError(
          'INVALID_TASK_PACK_MANIFEST',
          "live.cadence.backpressure_policy must equal 'latest_frame_wins'"
        );
      }
    }
    if (live.runtime !== undefined) {
      const rt = live.runtime as Record<string, unknown> | null;
      if (!rt || typeof rt !== 'object' || Array.isArray(rt)) {
        throw new TaskPackValidationError(
          'INVALID_TASK_PACK_MANIFEST',
          'live.runtime must be a JSON object'
        );
      }
      if (
        typeof rt.max_memory_mb === 'number' &&
        (rt.max_memory_mb < 64 || rt.max_memory_mb > 2048)
      ) {
        throw new TaskPackValidationError(
          'INVALID_TASK_PACK_MANIFEST',
          'live.runtime.max_memory_mb must be between 64 and 2048'
        );
      }
    }
    if (live.calibration !== undefined) {
      const cal = live.calibration as Record<string, unknown> | null;
      if (!cal || typeof cal !== 'object' || cal.fallback_coordinate_space !== 'pixel') {
        throw new TaskPackValidationError(
          'INVALID_TASK_PACK_MANIFEST',
          "live.calibration.fallback_coordinate_space must equal 'pixel'"
        );
      }
    }
  }

  return obj as unknown as TaskPackManifest;
}

export function validateAgainstJsonSchema(
  schema: Record<string, unknown>,
  value: unknown,
  pathPrefix: string
): void {
  const expectedType = schema.type;
  if (expectedType === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new TaskPackValidationError(
        'SCHEMA_VALIDATION_FAILED',
        `${pathPrefix} must be an object`
      );
    }
    const obj = value as Record<string, unknown>;
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const reqKey of required) {
      if (typeof reqKey === 'string' && !(reqKey in obj)) {
        throw new TaskPackValidationError(
          'SCHEMA_VALIDATION_FAILED',
          `${pathPrefix} is missing required field '${reqKey}'`
        );
      }
    }

    const props =
      schema.properties &&
      typeof schema.properties === 'object' &&
      !Array.isArray(schema.properties)
        ? (schema.properties as Record<string, unknown>)
        : {};
    const allowAdditional = schema.additionalProperties !== false;

    for (const [k, v] of Object.entries(obj)) {
      const propSchema = props[k];
      if (!propSchema) {
        if (!allowAdditional) {
          throw new TaskPackValidationError(
            'SCHEMA_VALIDATION_FAILED',
            `${pathPrefix} contains unknown field '${k}'`
          );
        }
        continue;
      }
      if (propSchema && typeof propSchema === 'object' && !Array.isArray(propSchema)) {
        validateAgainstJsonSchema(propSchema as Record<string, unknown>, v, `${pathPrefix}.${k}`);
      }
    }
    return;
  }

  if (expectedType === 'array') {
    if (!Array.isArray(value)) {
      throw new TaskPackValidationError(
        `${'SCHEMA_VALIDATION_FAILED'}`,
        `${pathPrefix} must be an array`
      );
    }
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      throw new TaskPackValidationError(
        'SCHEMA_VALIDATION_FAILED',
        `${pathPrefix} requires at least ${schema.minItems} items`
      );
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      throw new TaskPackValidationError(
        'SCHEMA_VALIDATION_FAILED',
        `${pathPrefix} allows at most ${schema.maxItems} items`
      );
    }
    if (schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items)) {
      for (let idx = 0; idx < value.length; idx += 1) {
        validateAgainstJsonSchema(
          schema.items as Record<string, unknown>,
          value[idx],
          `${pathPrefix}[${idx}]`
        );
      }
    }
    return;
  }

  if (expectedType === 'string') {
    if (typeof value !== 'string') {
      throw new TaskPackValidationError(
        'SCHEMA_VALIDATION_FAILED',
        `${pathPrefix} must be a string`
      );
    }
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
      throw new TaskPackValidationError(
        'SCHEMA_VALIDATION_FAILED',
        `${pathPrefix} minLength is ${schema.minLength}`
      );
    }
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
      throw new TaskPackValidationError(
        'SCHEMA_VALIDATION_FAILED',
        `${pathPrefix} maxLength is ${schema.maxLength}`
      );
    }
  } else if (expectedType === 'integer') {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      throw new TaskPackValidationError(
        'SCHEMA_VALIDATION_FAILED',
        `${pathPrefix} must be an integer`
      );
    }
  } else if (expectedType === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TaskPackValidationError(
        'SCHEMA_VALIDATION_FAILED',
        `${pathPrefix} must be a finite number`
      );
    }
  } else if (expectedType === 'boolean') {
    if (typeof value !== 'boolean') {
      throw new TaskPackValidationError(
        'SCHEMA_VALIDATION_FAILED',
        `${pathPrefix} must be a boolean`
      );
    }
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      throw new TaskPackValidationError(
        'SCHEMA_VALIDATION_FAILED',
        `${pathPrefix} must be >= ${schema.minimum}`
      );
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      throw new TaskPackValidationError(
        'SCHEMA_VALIDATION_FAILED',
        `${pathPrefix} must be <= ${schema.maximum}`
      );
    }
  }

  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    throw new TaskPackValidationError(
      'SCHEMA_VALIDATION_FAILED',
      `${pathPrefix} must be one of [${schema.enum.map(String).join(', ')}]`
    );
  }
}
