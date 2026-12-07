import { FormatRegistry } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';

if (!FormatRegistry.Has('date-time')) {
  FormatRegistry.Set('date-time', (val) => !Number.isNaN(Date.parse(val)));
}
import {
  AddWorkspaceMemberRequestSchema,
  AuditEventListResponseSchema,
  CaptureSessionListResponseSchema,
  CaptureSessionSchema,
  CreateCaptureSessionRequestSchema,
  CreateUploadRequestSchema,
  CreateWorkspaceRequestSchema,
  ErrorEnvelopeSchema,
  FinalizeUploadRequestSchema,
  FinalizeUploadResponseSchema,
  HealthLiveResponseSchema,
  HealthReadyResponseSchema,
  LoginRequestSchema,
  MediaVerifyResponseSchema,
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

  it('validates media upload and verification contracts', () => {
    expect(
      Value.Check(CreateUploadRequestSchema, {
        original_filename: 'sample.png',
        mime_type: 'image/png',
        expected_size: 1024,
        chunk_size: 512
      })
    ).toBe(true);
    expect(
      Value.Check(CreateUploadRequestSchema, {
        original_filename: 'sample.png',
        mime_type: 'image/png',
        expected_size: 0,
        chunk_size: 512
      })
    ).toBe(false);

    expect(
      Value.Check(MediaVerifyResponseSchema, {
        asset_id: 'ast_1',
        stored_sha256: 'a'.repeat(64),
        computed_sha256: 'a'.repeat(64),
        valid: true,
        byte_size: 1024
      })
    ).toBe(true);

    expect(
      Value.Check(FinalizeUploadResponseSchema, {
        duplicate: false,
        asset: {
          id: 'ast_1',
          workspace_id: 'ws_1',
          project_id: 'prj_1',
          capture_session_id: 'cap_1',
          asset_kind: 'image',
          original_filename: 'sample.png',
          mime_type: 'image/png',
          byte_size: 1024,
          sha256: 'a'.repeat(64),
          width: 640,
          height: 480,
          duration_ms: null,
          captured_at: null,
          ingested_at: '2026-12-07T00:00:00.000Z',
          state: 'ready',
          metadata: {}
        }
      })
    ).toBe(true);
  });

  it('validates capture session and finalize upload contracts', () => {
    expect(
      Value.Check(CreateCaptureSessionRequestSchema, {
        device_id: 'cam-front',
        capture_context: { facing_mode: 'user' }
      })
    ).toBe(true);
    expect(
      Value.Check(CreateCaptureSessionRequestSchema, {
        device_id: ''
      })
    ).toBe(false);

    const validSession = {
      id: 'cap_1',
      workspace_id: 'ws_1',
      project_id: 'prj_1',
      device_id: 'cam-rear',
      operator_user_id: 'usr_1',
      started_at: '2026-12-07T00:00:00.000Z',
      ended_at: null,
      capture_context: { source: 'web_camera' }
    };
    expect(Value.Check(CaptureSessionSchema, validSession)).toBe(true);
    expect(
      Value.Check(CaptureSessionSchema, {
        ...validSession,
        operator_user_id: undefined
      })
    ).toBe(false);

    expect(
      Value.Check(CaptureSessionListResponseSchema, {
        sessions: [validSession]
      })
    ).toBe(true);

    expect(
      Value.Check(FinalizeUploadRequestSchema, {
        capture_session_id: 'cap_1',
        width: 1280,
        height: 720,
        duration_ms: 0,
        captured_at: '2026-12-07T00:00:00.000Z',
        metadata: { source: 'web_camera' }
      })
    ).toBe(true);
    expect(
      Value.Check(FinalizeUploadRequestSchema, {
        width: 0
      })
    ).toBe(false);
    expect(
      Value.Check(FinalizeUploadRequestSchema, {
        expected_sha256: 'too-short'
      })
    ).toBe(false);
  });
});
