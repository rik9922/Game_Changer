import { FormatRegistry } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';

if (!FormatRegistry.Has('date-time')) {
  FormatRegistry.Set('date-time', (val) => !Number.isNaN(Date.parse(val)));
}
import {
  CreateWorkspaceRequestSchema,
  ErrorEnvelopeSchema,
  HealthLiveResponseSchema,
  HealthReadyResponseSchema,
  LoginRequestSchema
} from '../src/index.js';

describe('api-contracts TypeBox schemas', () => {
  it('validates ErrorEnvelopeSchema', () => {
    expect(
      Value.Check(ErrorEnvelopeSchema, {
        error: {
          code: 'UNAUTHORIZED',
          message: 'Authentication is required',
          request_id: 'req_123'
        }
      })
    ).toBe(true);

    expect(
      Value.Check(ErrorEnvelopeSchema, {
        error: { code: 'UNAUTHORIZED' }
      })
    ).toBe(false);
  });

  it('validates HealthLiveResponseSchema and HealthReadyResponseSchema', () => {
    expect(
      Value.Check(HealthLiveResponseSchema, {
        status: 'ok',
        timestamp: '2026-12-07T00:00:00.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(HealthReadyResponseSchema, {
        status: 'ready',
        checks: {
          database: { status: 'ok' },
          migrations: { status: 'ok' },
          media_storage: { status: 'ok' },
          disk_space: { status: 'ok' }
        },
        timestamp: '2026-12-07T00:00:00.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(HealthReadyResponseSchema, {
        status: 'unknown',
        checks: {}
      })
    ).toBe(false);
  });

  it('validates LoginRequestSchema and CreateWorkspaceRequestSchema', () => {
    expect(
      Value.Check(LoginRequestSchema, {
        email: 'operator@local.dev',
        password: 'strong-password-123'
      })
    ).toBe(true);

    expect(
      Value.Check(LoginRequestSchema, {
        email: 'a',
        password: 'short'
      })
    ).toBe(false);

    expect(Value.Check(CreateWorkspaceRequestSchema, { name: 'Lab A' })).toBe(true);
    expect(Value.Check(CreateWorkspaceRequestSchema, { name: '' })).toBe(false);
  });
});
