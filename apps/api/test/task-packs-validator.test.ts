import { describe, expect, it } from 'vitest';
import {
  TaskPackValidationError,
  canonicalJsonStringify,
  computeManifestSha256,
  validateAgainstJsonSchema,
  validateTaskPackManifest
} from '../src/modules/task-packs/task-packs.validator.js';

function makeValidManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    manifest_version: '1',
    id: 'custom-diagnostic-pack',
    version: '0.1.0',
    display_name: 'Custom Diagnostic Pack',
    description: 'Validates schema contracts safely',
    domain: 'diagnostics',
    intended_use: ['Controlled bench image statistics'],
    non_goals: ['Medical diagnosis'],
    inputs: {
      media: ['image/png', 'image/jpeg'],
      min_images: 1,
      max_images: 5
    },
    parameters_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        bins: { type: 'integer', minimum: 4, maximum: 64 }
      }
    },
    result_schema: {
      type: 'object',
      required: ['coordinate_space', 'bins'],
      additionalProperties: false,
      properties: {
        coordinate_space: { type: 'string', enum: ['pixel'] },
        bins: { type: 'integer', minimum: 4, maximum: 64 }
      }
    },
    execution: {
      adapter: 'sample_color_histogram',
      max_runtime_seconds: 60,
      max_memory_mb: 1024,
      cancellation_supported: true
    },
    requirements: {
      calibration: 'none',
      network: false,
      min_platform_version: '0.1.0'
    },
    licence: { pack: 'MIT' },
    limitations: ['Relative pixel stats only'],
    ...overrides
  };
}

describe('P10 task pack validator & schema engine', () => {
  it('validates canonical manifest and computes deterministic manifest SHA-256', () => {
    const a = validateTaskPackManifest(makeValidManifest());
    const b = validateTaskPackManifest({
      ...makeValidManifest(),
      execution: {
        cancellation_supported: true,
        max_memory_mb: 1024,
        max_runtime_seconds: 60,
        adapter: 'sample_color_histogram'
      }
    });

    expect(a.id).toBe('custom-diagnostic-pack');
    expect(canonicalJsonStringify({ z: 1, a: 2 })).toBe('{"a":2,"z":1}');
    expect(computeManifestSha256(a as unknown as Record<string, unknown>)).toBe(
      computeManifestSha256(b as unknown as Record<string, unknown>)
    );
  });

  it('rejects arbitrary executable hooks, untrusted adapters, network=true, and incompatible platform versions', () => {
    expect(() =>
      validateTaskPackManifest(
        makeValidManifest({
          execution: {
            adapter: 'sample_color_histogram',
            max_runtime_seconds: 60,
            max_memory_mb: 1024,
            cancellation_supported: true,
            script: 'rm -rf /'
          }
        })
      )
    ).toThrow(TaskPackValidationError);

    expect(() =>
      validateTaskPackManifest(
        makeValidManifest({
          execution: {
            adapter: 'arbitrary_python_eval',
            max_runtime_seconds: 60,
            max_memory_mb: 1024,
            cancellation_supported: true
          }
        })
      )
    ).toThrow(TaskPackValidationError);

    expect(() =>
      validateTaskPackManifest(
        makeValidManifest({
          requirements: {
            calibration: 'none',
            network: true,
            min_platform_version: '0.1.0'
          }
        })
      )
    ).toThrow(TaskPackValidationError);

    expect(() =>
      validateTaskPackManifest(
        makeValidManifest({
          requirements: {
            calibration: 'none',
            network: false,
            min_platform_version: '2.0.0'
          }
        })
      )
    ).toThrow(/Requires platform|INCOMPATIBLE|0\.1\.0|2\.0\.0/i);
  });

  it('validates input parameter schemas and output result schemas strictly', () => {
    const manifest = validateTaskPackManifest(makeValidManifest());
    expect(() =>
      validateAgainstJsonSchema(manifest.parameters_schema, { bins: 16 }, 'parameters')
    ).not.toThrow();

    expect(() =>
      validateAgainstJsonSchema(manifest.parameters_schema, { bins: 128 }, 'parameters')
    ).toThrow(TaskPackValidationError);

    expect(() =>
      validateAgainstJsonSchema(manifest.parameters_schema, { bins: 16, extra: true }, 'parameters')
    ).toThrow(TaskPackValidationError);

    expect(() =>
      validateAgainstJsonSchema(
        manifest.result_schema,
        { coordinate_space: 'pixel', bins: 16 },
        'result.payload'
      )
    ).not.toThrow();

    expect(() =>
      validateAgainstJsonSchema(manifest.result_schema, { bins: 16 }, 'result.payload')
    ).toThrow(TaskPackValidationError);
  });

  it('validates declarative_pipeline stages and rejects AGPL-3.0 / ultralytics licences', () => {
    const validDeclarative = validateTaskPackManifest(
      makeValidManifest({
        id: 'declarative-onnx-pack',
        execution: {
          adapter: 'declarative_pipeline',
          max_runtime_seconds: 120,
          max_memory_mb: 1024,
          cancellation_supported: true
        },
        execution_pipeline: [
          { id: 'prep', kind: 'preprocess', params: { resize_hw: [224, 224] } },
          {
            id: 'clf',
            kind: 'onnx_classifier',
            model_ref: { name: 'mobilenet-apache2', version: '1.0.0' },
            params: { labels: ['pass', 'fail'] }
          },
          { id: 'metrology', kind: 'postprocess_metrology' }
        ],
        licence: { pack: 'Apache-2.0', third_party_notices: ['ONNX Runtime (MIT)'] }
      })
    );
    expect(validDeclarative.execution_pipeline).toHaveLength(3);

    expect(() =>
      validateTaskPackManifest(
        makeValidManifest({
          execution: {
            adapter: 'declarative_pipeline',
            max_runtime_seconds: 120,
            max_memory_mb: 1024,
            cancellation_supported: true
          }
        })
      )
    ).toThrow(/requires a non-empty execution_pipeline/i);

    expect(() =>
      validateTaskPackManifest(
        makeValidManifest({
          licence: { pack: 'AGPL-3.0', third_party_notices: ['ultralytics YOLOv8'] }
        })
      )
    ).toThrow(/ADR-005|AGPL|ultralytics/i);
  });

  it('validates P49 live capability blocks and blocks live calibration-check or invalid cadence', () => {
    const validLive = validateTaskPackManifest(
      makeValidManifest({
        live: {
          supports_live_input: true,
          live_mode: 'stationary_bench',
          cadence: {
            min_fps: 1,
            preferred_fps: 5,
            max_fps: 10,
            backpressure_policy: 'latest_frame_wins'
          },
          calibration: {
            require_for_physical_units: true,
            fallback_coordinate_space: 'pixel'
          }
        }
      })
    );
    expect(validLive.live?.supports_live_input).toBe(true);

    expect(() =>
      validateTaskPackManifest(
        makeValidManifest({
          execution: {
            adapter: 'opencv_calibration',
            max_runtime_seconds: 120,
            max_memory_mb: 1024,
            cancellation_supported: true
          },
          live: { supports_live_input: true }
        })
      )
    ).toThrow(/cannot declare supports_live_input=true/i);

    expect(() =>
      validateTaskPackManifest(
        makeValidManifest({
          live: {
            supports_live_input: true,
            cadence: {
              min_fps: 2,
              preferred_fps: 10,
              max_fps: 5,
              backpressure_policy: 'latest_frame_wins'
            }
          }
        })
      )
    ).toThrow(/min_fps <= preferred_fps <= max_fps/i);
  });
});
