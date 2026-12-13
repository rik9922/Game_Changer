import crypto from 'node:crypto';
import {
  type AnnotationDraft,
  AnnotationDraftSchema,
  ErrorEnvelopeSchema,
  OfflineSyncBatchRequestSchema,
  OfflineSyncBatchResponseSchema,
  type OfflineSyncItemResult,
  type OfflineSyncOperation,
  UpsertAnnotationDraftRequestSchema,
  WorkspacePresenceResponseSchema,
  type WorkspaceRole
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import {
  analysisResults,
  annotationDrafts,
  annotations,
  auditEvents,
  mediaAssets,
  memberships,
  syncOperationReceipts
} from '../../db/schema.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import { type AuthService, SESSION_COOKIE_NAME } from '../auth/auth.service.js';
import { isOriginAllowedForWs } from '../devices/devices.routes.js';
import { serializeAnnotationRow } from '../reviews/provenance.service.js';
import { canCreateProject } from '../workspaces/workspaces.policy.js';
import { normalizeRole } from '../workspaces/workspaces.routes.js';
import type { CollaborationHub } from './collaboration.hub.js';

export interface CollaborationRoutesOptions {
  db: AppDb;
  authService: AuthService;
  webOrigin: string;
  requireAuth: (request: FastifyRequest) => Promise<void>;
  collabHub: CollaborationHub;
}

async function requireWorkspaceMembership(
  db: AppDb,
  workspaceId: string,
  userId: string
): Promise<WorkspaceRole> {
  const rows = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(
      and(
        eq(memberships.workspaceId, workspaceId),
        eq(memberships.userId, userId),
        eq(memberships.status, 'active')
      )
    )
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Workspace not found');
  }
  return normalizeRole(row.role);
}

async function requireResultMembership(
  db: AppDb,
  resultId: string,
  userId: string
): Promise<{ result: typeof analysisResults.$inferSelect; role: WorkspaceRole }> {
  const rows = await db
    .select({
      result: analysisResults,
      role: memberships.role
    })
    .from(analysisResults)
    .innerJoin(
      memberships,
      and(
        eq(memberships.workspaceId, analysisResults.workspaceId),
        eq(memberships.userId, userId),
        eq(memberships.status, 'active')
      )
    )
    .where(eq(analysisResults.id, resultId))
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis result not found');
  }
  return { result: row.result, role: normalizeRole(row.role) };
}

function serializeDraftRow(row: typeof annotationDrafts.$inferSelect): AnnotationDraft {
  return {
    id: row.id,
    result_id: row.resultId,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    content: row.content,
    revision: row.revision,
    updated_by_user_id: row.updatedByUserId,
    updated_at: row.updatedAt.toISOString(),
    authoritative: false
  };
}

function serializeEmptyDraft(result: typeof analysisResults.$inferSelect): AnnotationDraft {
  return {
    id: null,
    result_id: result.id,
    workspace_id: result.workspaceId,
    project_id: result.projectId,
    content: '',
    revision: 0,
    updated_by_user_id: null,
    updated_at: null,
    authoritative: false
  };
}

async function applyDraftUpdate(params: {
  db: AppDb;
  result: typeof analysisResults.$inferSelect;
  userId: string;
  content: string;
  expectedRevision: number;
  viaOfflineSync?: boolean;
}): Promise<
  { conflict: true; current: AnnotationDraft } | { conflict: false; draft: AnnotationDraft }
> {
  return params.db.transaction(async (tx) => {
    const existingRows = await tx
      .select()
      .from(annotationDrafts)
      .where(eq(annotationDrafts.resultId, params.result.id))
      .limit(1);

    const existing = existingRows[0];
    const now = new Date();

    if (!existing) {
      if (params.expectedRevision !== 0) {
        return {
          conflict: true,
          current: serializeEmptyDraft(params.result)
        };
      }
      const [inserted] = await tx
        .insert(annotationDrafts)
        .values({
          id: `drf_${crypto.randomUUID()}`,
          resultId: params.result.id,
          workspaceId: params.result.workspaceId,
          projectId: params.result.projectId,
          content: params.content,
          revision: 1,
          updatedByUserId: params.userId,
          updatedAt: now
        })
        .returning();

      if (!inserted) {
        throw new Error('Failed to create annotation draft');
      }

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: params.result.workspaceId,
        actorUserId: params.userId,
        action: 'draft.updated',
        resourceType: 'annotation_draft',
        resourceId: inserted.id,
        detailsJson: {
          result_id: params.result.id,
          revision: inserted.revision,
          ...(params.viaOfflineSync ? { via_offline_sync: true } : {})
        }
      });

      return { conflict: false, draft: serializeDraftRow(inserted) };
    }

    const updatedRows = await tx
      .update(annotationDrafts)
      .set({
        content: params.content,
        revision: existing.revision + 1,
        updatedByUserId: params.userId,
        updatedAt: now
      })
      .where(
        and(
          eq(annotationDrafts.resultId, params.result.id),
          eq(annotationDrafts.revision, params.expectedRevision)
        )
      )
      .returning();

    const saved = updatedRows[0];
    if (!saved) {
      const latestRows = await tx
        .select()
        .from(annotationDrafts)
        .where(eq(annotationDrafts.resultId, params.result.id))
        .limit(1);
      return {
        conflict: true,
        current: latestRows[0]
          ? serializeDraftRow(latestRows[0])
          : serializeEmptyDraft(params.result)
      };
    }

    await tx.insert(auditEvents).values({
      id: `aud_${crypto.randomUUID()}`,
      workspaceId: params.result.workspaceId,
      actorUserId: params.userId,
      action: 'draft.updated',
      resourceType: 'annotation_draft',
      resourceId: saved.id,
      detailsJson: {
        result_id: params.result.id,
        revision: saved.revision,
        ...(params.viaOfflineSync ? { via_offline_sync: true } : {})
      }
    });

    return { conflict: false, draft: serializeDraftRow(saved) };
  });
}

async function processSyncOperation(params: {
  db: AppDb;
  collabHub: CollaborationHub;
  workspaceId: string;
  userId: string;
  op: OfflineSyncOperation;
}): Promise<OfflineSyncItemResult> {
  const { db, collabHub, workspaceId, userId, op } = params;

  const existingReceipt = await db
    .select()
    .from(syncOperationReceipts)
    .where(
      and(
        eq(syncOperationReceipts.workspaceId, workspaceId),
        eq(syncOperationReceipts.actorUserId, userId),
        eq(syncOperationReceipts.clientOpId, op.client_op_id)
      )
    )
    .limit(1);

  if (existingReceipt[0]) {
    return {
      client_op_id: op.client_op_id,
      outcome: 'duplicate',
      resource_id: existingReceipt[0].resourceId,
      error_code: null,
      message: 'Operation already applied',
      server_record: existingReceipt[0].responseJson
    };
  }

  if (op.op_type === 'review.create' || op.op_type === 'measurement.create') {
    return {
      client_op_id: op.client_op_id,
      outcome: 'rejected',
      resource_id: null,
      error_code: 'OFFICIAL_RECORD_REQUIRES_ONLINE_AUTHORITY',
      message:
        'Official reviews and measurements cannot be queued or merged offline; submit directly while online.',
      server_record: null
    };
  }

  if (op.op_type === 'annotation.create') {
    const resRows = await db
      .select()
      .from(analysisResults)
      .where(
        and(eq(analysisResults.id, op.result_id), eq(analysisResults.workspaceId, workspaceId))
      )
      .limit(1);
    const targetResult = resRows[0];
    if (!targetResult) {
      return {
        client_op_id: op.client_op_id,
        outcome: 'rejected',
        resource_id: null,
        error_code: 'RESOURCE_NOT_FOUND',
        message: 'Analysis result not found in workspace',
        server_record: null
      };
    }

    if (op.media_asset_id) {
      const assetRows = await db
        .select({ id: mediaAssets.id })
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.id, op.media_asset_id),
            eq(mediaAssets.workspaceId, workspaceId),
            eq(mediaAssets.projectId, targetResult.projectId)
          )
        )
        .limit(1);
      if (!assetRows[0]) {
        return {
          client_op_id: op.client_op_id,
          outcome: 'rejected',
          resource_id: null,
          error_code: 'RESOURCE_NOT_FOUND',
          message: 'Media asset not found in project',
          server_record: null
        };
      }
    }

    const annotationId = `ann_${crypto.randomUUID()}`;
    const [inserted] = await db
      .insert(annotations)
      .values({
        id: annotationId,
        resultId: targetResult.id,
        workspaceId,
        projectId: targetResult.projectId,
        mediaAssetId: op.media_asset_id ?? null,
        authorUserId: userId,
        kind: op.kind,
        body: op.body.trim(),
        geometryJson: op.geometry ?? {},
        status: 'open',
        revision: 1
      })
      .returning();

    if (!inserted) {
      throw new Error('Failed to apply offline annotation create');
    }

    const serialized = serializeAnnotationRow(inserted) as unknown as Record<string, unknown>;
    await Promise.all([
      db.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId,
        actorUserId: userId,
        action: 'annotation.created',
        resourceType: 'annotation',
        resourceId: inserted.id,
        detailsJson: {
          result_id: targetResult.id,
          kind: inserted.kind,
          via_offline_sync: true,
          client_op_id: op.client_op_id
        }
      }),
      db.insert(syncOperationReceipts).values({
        id: `syn_${crypto.randomUUID()}`,
        workspaceId,
        actorUserId: userId,
        clientOpId: op.client_op_id,
        opType: op.op_type,
        resourceType: 'annotation',
        resourceId: inserted.id,
        outcome: 'applied',
        responseJson: serialized
      })
    ]);

    collabHub.publish(workspaceId, 'annotation.created', inserted.id, userId, {
      result_id: targetResult.id,
      annotation: serialized,
      via_offline_sync: true
    });

    return {
      client_op_id: op.client_op_id,
      outcome: 'applied',
      resource_id: inserted.id,
      error_code: null,
      message: null,
      server_record: serialized
    };
  }

  if (op.op_type === 'annotation.update') {
    const existingRows = await db
      .select()
      .from(annotations)
      .where(and(eq(annotations.id, op.annotation_id), eq(annotations.workspaceId, workspaceId)))
      .limit(1);
    const existing = existingRows[0];
    if (!existing) {
      return {
        client_op_id: op.client_op_id,
        outcome: 'rejected',
        resource_id: null,
        error_code: 'RESOURCE_NOT_FOUND',
        message: 'Annotation not found in workspace',
        server_record: null
      };
    }

    const now = new Date();
    const nextStatus = op.status ?? existing.status;
    const resolvedBy = nextStatus === 'resolved' ? (existing.resolvedByUserId ?? userId) : null;
    const resolvedAt = nextStatus === 'resolved' ? (existing.resolvedAt ?? now) : null;

    const updated = await db
      .update(annotations)
      .set({
        body: op.body !== undefined ? op.body.trim() : existing.body,
        status: nextStatus,
        geometryJson: op.geometry ?? existing.geometryJson,
        resolvedByUserId: resolvedBy,
        resolvedAt,
        revision: existing.revision + 1,
        updatedAt: now
      })
      .where(and(eq(annotations.id, existing.id), eq(annotations.revision, op.expected_revision)))
      .returning();

    const saved = updated[0];
    if (!saved) {
      const latest = await db
        .select()
        .from(annotations)
        .where(eq(annotations.id, existing.id))
        .limit(1);
      return {
        client_op_id: op.client_op_id,
        outcome: 'conflict',
        resource_id: existing.id,
        error_code: 'REVISION_CONFLICT',
        message: 'Annotation was modified concurrently on server',
        server_record: latest[0]
          ? (serializeAnnotationRow(latest[0]) as unknown as Record<string, unknown>)
          : null
      };
    }

    const serialized = serializeAnnotationRow(saved) as unknown as Record<string, unknown>;
    await Promise.all([
      db.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId,
        actorUserId: userId,
        action: 'annotation.updated',
        resourceType: 'annotation',
        resourceId: saved.id,
        detailsJson: {
          status: saved.status,
          revision: saved.revision,
          via_offline_sync: true,
          client_op_id: op.client_op_id
        }
      }),
      db.insert(syncOperationReceipts).values({
        id: `syn_${crypto.randomUUID()}`,
        workspaceId,
        actorUserId: userId,
        clientOpId: op.client_op_id,
        opType: op.op_type,
        resourceType: 'annotation',
        resourceId: saved.id,
        outcome: 'applied',
        responseJson: serialized
      })
    ]);

    collabHub.publish(workspaceId, 'annotation.updated', saved.id, userId, {
      result_id: saved.resultId,
      annotation: serialized,
      via_offline_sync: true
    });

    return {
      client_op_id: op.client_op_id,
      outcome: 'applied',
      resource_id: saved.id,
      error_code: null,
      message: null,
      server_record: serialized
    };
  }

  // draft.update
  const resRows = await db
    .select()
    .from(analysisResults)
    .where(and(eq(analysisResults.id, op.result_id), eq(analysisResults.workspaceId, workspaceId)))
    .limit(1);
  const targetResult = resRows[0];
  if (!targetResult) {
    return {
      client_op_id: op.client_op_id,
      outcome: 'rejected',
      resource_id: null,
      error_code: 'RESOURCE_NOT_FOUND',
      message: 'Analysis result not found in workspace',
      server_record: null
    };
  }

  const outcome = await applyDraftUpdate({
    db,
    result: targetResult,
    userId,
    content: op.content,
    expectedRevision: op.expected_revision,
    viaOfflineSync: true
  });

  if (outcome.conflict) {
    return {
      client_op_id: op.client_op_id,
      outcome: 'conflict',
      resource_id: outcome.current.id,
      error_code: 'REVISION_CONFLICT',
      message: 'Shared draft was modified concurrently on server',
      server_record: outcome.current as unknown as Record<string, unknown>
    };
  }

  const serializedDraft = outcome.draft as unknown as Record<string, unknown>;
  await db.insert(syncOperationReceipts).values({
    id: `syn_${crypto.randomUUID()}`,
    workspaceId,
    actorUserId: userId,
    clientOpId: op.client_op_id,
    opType: op.op_type,
    resourceType: 'annotation_draft',
    resourceId: outcome.draft.id,
    outcome: 'applied',
    responseJson: serializedDraft
  });

  collabHub.publish(workspaceId, 'draft.updated', targetResult.id, userId, {
    result_id: targetResult.id,
    draft: serializedDraft,
    via_offline_sync: true
  });

  return {
    client_op_id: op.client_op_id,
    outcome: 'applied',
    resource_id: outcome.draft.id,
    error_code: null,
    message: null,
    server_record: serializedDraft
  };
}

export const collaborationRoutes: FastifyPluginAsync<CollaborationRoutesOptions> = async (
  fastify,
  opts
) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.get(
    '/api/v1/workspaces/:workspaceId/collab/ws',
    {
      websocket: true,
      schema: {
        params: Type.Object({ workspaceId: Type.String({ minLength: 1 }) }),
        querystring: Type.Object({
          after_seq: Type.Optional(Type.Integer({ minimum: 0 }))
        })
      }
    },
    async (socket, request) => {
      const originHeader =
        typeof request.headers.origin === 'string' ? request.headers.origin : undefined;
      const forwardedHost =
        typeof request.headers['x-forwarded-host'] === 'string'
          ? request.headers['x-forwarded-host']
          : undefined;
      if (
        !isOriginAllowedForWs(originHeader, opts.webOrigin, request.headers.host, forwardedHost)
      ) {
        socket.close(1008, 'Origin rejected');
        return;
      }

      const rawCookie = request.cookies?.[SESSION_COOKIE_NAME];
      if (!rawCookie) {
        socket.close(1008, 'Authentication required');
        return;
      }

      const auth = await opts.authService.resolveSession(rawCookie);
      if (!auth) {
        socket.close(1008, 'Invalid session');
        return;
      }

      const workspaceId = request.params.workspaceId;
      const membershipRows = await opts.db
        .select({ role: memberships.role })
        .from(memberships)
        .where(
          and(
            eq(memberships.workspaceId, workspaceId),
            eq(memberships.userId, auth.user.id),
            eq(memberships.status, 'active')
          )
        )
        .limit(1);

      if (membershipRows.length === 0) {
        socket.close(1008, 'Workspace access denied');
        return;
      }

      const role = normalizeRole(membershipRows[0]!.role);
      const afterSeq = request.query.after_seq ?? 0;

      const { connectionId } = opts.collabHub.joinPresence(workspaceId, {
        userId: auth.user.id,
        displayName: auth.user.display_name,
        role
      });

      if (socket.readyState === socket.OPEN) {
        socket.send(
          JSON.stringify(opts.collabHub.buildPresenceSnapshotEvent(workspaceId, auth.user.id))
        );
      }

      for (const evt of opts.collabHub.getSince(workspaceId, afterSeq)) {
        if (socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify(evt));
        }
      }

      const unsubscribe = opts.collabHub.subscribe(workspaceId, (evt) => {
        if (socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify(evt));
        }
      });

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        unsubscribe();
        opts.collabHub.leavePresence(workspaceId, connectionId);
      };

      socket.on('message', (raw: unknown) => {
        try {
          const parsed = JSON.parse(String(raw)) as {
            type?: string;
            active_result_id?: string | null;
            status?: 'online' | 'idle';
          };
          if (parsed.type === 'presence.ping') {
            opts.collabHub.updatePresence(workspaceId, connectionId, {
              ...(parsed.active_result_id !== undefined
                ? { activeResultId: parsed.active_result_id }
                : {}),
              ...(parsed.status === 'online' || parsed.status === 'idle'
                ? { status: parsed.status }
                : {})
            });
            return;
          }
          if (socket.readyState === socket.OPEN) {
            socket.send(
              JSON.stringify({
                error: {
                  code: 'WS_MUTATIONS_NOT_ALLOWED',
                  message: 'Mutations must use authenticated REST or POST /sync/batch endpoints'
                }
              })
            );
          }
        } catch {
          if (socket.readyState === socket.OPEN) {
            socket.send(
              JSON.stringify({
                error: {
                  code: 'WS_INVALID_FRAME',
                  message: 'Invalid JSON collaboration frame'
                }
              })
            );
          }
        }
      });

      socket.on('close', cleanup);
      socket.on('error', cleanup);
      if (socket.readyState === socket.CLOSED || socket.readyState === socket.CLOSING) {
        cleanup();
      }
    }
  );

  app.get(
    '/api/v1/workspaces/:workspaceId/presence',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ workspaceId: Type.String({ minLength: 1 }) }),
        response: {
          200: WorkspacePresenceResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      await requireWorkspaceMembership(opts.db, request.params.workspaceId, auth.user.id);
      return reply.send({
        workspace_id: request.params.workspaceId,
        participants: opts.collabHub.getPresence(request.params.workspaceId)
      });
    }
  );

  app.get(
    '/api/v1/results/:resultId/draft',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ resultId: Type.String({ minLength: 1 }) }),
        response: {
          200: AnnotationDraftSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { result } = await requireResultMembership(
        opts.db,
        request.params.resultId,
        auth.user.id
      );

      const rows = await opts.db
        .select()
        .from(annotationDrafts)
        .where(eq(annotationDrafts.resultId, result.id))
        .limit(1);

      return reply.send(rows[0] ? serializeDraftRow(rows[0]) : serializeEmptyDraft(result));
    }
  );

  app.put(
    '/api/v1/results/:resultId/draft',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ resultId: Type.String({ minLength: 1 }) }),
        body: UpsertAnnotationDraftRequestSchema,
        response: {
          200: AnnotationDraftSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { result, role } = await requireResultMembership(
        opts.db,
        request.params.resultId,
        auth.user.id
      );

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot edit shared collaborative drafts');
      }

      const outcome = await applyDraftUpdate({
        db: opts.db,
        result,
        userId: auth.user.id,
        content: request.body.content,
        expectedRevision: request.body.expected_revision
      });

      if (outcome.conflict) {
        throw new AppError(409, 'REVISION_CONFLICT', 'Shared draft was modified concurrently', {
          server_record: outcome.current
        });
      }

      opts.collabHub.publish(result.workspaceId, 'draft.updated', result.id, auth.user.id, {
        result_id: result.id,
        draft: outcome.draft
      });

      return reply.send(outcome.draft);
    }
  );

  app.post(
    '/api/v1/workspaces/:workspaceId/sync/batch',
    {
      preHandler: opts.requireAuth,
      config: {
        rateLimit: { max: 60, timeWindow: '1 minute' }
      },
      schema: {
        params: Type.Object({ workspaceId: Type.String({ minLength: 1 }) }),
        body: OfflineSyncBatchRequestSchema,
        response: {
          200: OfflineSyncBatchResponseSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const role = await requireWorkspaceMembership(
        opts.db,
        request.params.workspaceId,
        auth.user.id
      );

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot sync offline mutations');
      }

      const results: OfflineSyncItemResult[] = [];
      for (const op of request.body.operations) {
        const res = await processSyncOperation({
          db: opts.db,
          collabHub: opts.collabHub,
          workspaceId: request.params.workspaceId,
          userId: auth.user.id,
          op
        });
        results.push(res);
      }

      return reply.send({
        workspace_id: request.params.workspaceId,
        processed_at: new Date().toISOString(),
        results
      });
    }
  );
};
