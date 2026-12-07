import { FormatRegistry } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';

if (!FormatRegistry.Has('date-time')) {
  FormatRegistry.Set('date-time', (val) => !Number.isNaN(Date.parse(val)));
}
import {
  AddWorkspaceMemberRequestSchema,
  AuditEventListResponseSchema,
  CreateWorkspaceRequestSchema,
  ErrorEnvelopeSchema,
  HealthLiveResponseSchema,
  HealthReadyResponseSchema,
  LoginRequestSchema,
  NodeDiagnosticsResponseSchema,
  UpdateWorkspaceMemberRoleRequestSchema,
  WorkspaceMemberListResponseSchema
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

  it('validates NodeDiagnosticsResponseSchema', () => {
    expect(
      Value.Check(NodeDiagnosticsResponseSchema, {
        node_name: 'local-node',
        version: '0.1.0',
        environment: 'development',
        uptime_seconds: 12.5,
        node_version: 'v26.7.0',
        memory: { rss_bytes: 50000000, heap_used_bytes: 20000000 },
        database: { status: 'ok', latency_ms: 2.1 },
        migrations: { applied_count: 1, pending_count: 0 },
        storage: { writable: true, free_bytes: 100000000, threshold_bytes: 1024 },
        worker: { status: 'not_configured' },
        timestamp: '2026-12-07T00:00:00.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(NodeDiagnosticsResponseSchema, {
        node_name: 'local-node',
        worker: { status: 'bogus' }
      })
    ).toBe(false);
  });

  it('validates workspace member and audit event contracts', () => {
    expect(
      Value.Check(AddWorkspaceMemberRequestSchema, {
        email: 'member@local.dev',
        role: 'member'
      })
    ).toBe(true);
    expect(
      Value.Check(AddWorkspaceMemberRequestSchema, {
        email: 'member@local.dev',
        role: 'owner'
      })
    ).toBe(false);

    expect(Value.Check(UpdateWorkspaceMemberRoleRequestSchema, { role: 'viewer' })).toBe(true);
    expect(Value.Check(UpdateWorkspaceMemberRoleRequestSchema, { role: 'superuser' })).toBe(false);

    expect(
      Value.Check(WorkspaceMemberListResponseSchema, {
        members: [
          {
            user_id: 'usr_1',
            email: 'owner@local.dev',
            display_name: 'Owner',
            role: 'owner',
            status: 'active',
            joined_at: '2026-12-07T00:00:00.000Z'
          }
        ]
      })
    ).toBe(true);

    expect(
      Value.Check(AuditEventListResponseSchema, {
        events: [
          {
            id: 'aud_1',
            workspace_id: 'ws_1',
            actor_user_id: 'usr_1',
            action: 'workspace.created',
            resource_type: 'workspace',
            resource_id: 'ws_1',
            details: { name: 'Lab' },
            created_at: '2026-12-07T00:00:00.000Z'
          }
        ]
      })
    ).toBe(true);
  });
});
