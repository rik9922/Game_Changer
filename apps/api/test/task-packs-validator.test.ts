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
});
