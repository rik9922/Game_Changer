import crypto from 'node:crypto';
import type { Readable } from 'node:stream';
import {
  CreateRetentionHoldRequestSchema,
  CreateUploadRequestSchema,
  DeletionCheckResponseSchema,
  DerivativeKindSchema,
  ErrorEnvelopeSchema,
  FinalizeUploadRequestSchema,
  FinalizeUploadResponseSchema,
  MediaAssetListResponseSchema,
  MediaAssetSchema,
  MediaDerivativeListResponseSchema,
  MediaDerivativeSchema,
  MediaVerificationJobListResponseSchema,
  MediaVerificationJobSchema,
  MediaVerifyResponseSchema,
  ReleaseRetentionHoldRequestSchema,
  RequestDerivativeRequestSchema,
  RestoreAssetRequestSchema,
  RetentionEventListResponseSchema,
  RetentionHoldListResponseSchema,
  RetentionHoldSchema,
  RetentionModeSchema,
  RuntimeResourceSlotListResponseSchema,
  SafeDeleteRequestSchema,
  SafeDeleteResponseSchema,
  UpdateRetentionRequestSchema,
  UploadChunkResponseSchema,
  UploadSessionResponseSchema,
  VerificationStatusSchema,
  type WorkspaceRole
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import {
  type SQL,
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  or,
  sql
} from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import { getPgErrorCode } from '../../db/pg-errors.js';
import {
  auditEvents,
  captureSessions,
  mediaAssets,
  mediaDerivatives,
  memberships,
  projects,
  uploadChunks,
  uploadSessions
} from '../../db/schema.js';
import {
  ChunkIntegrityError,
  ChunkSizeExceededError,
  type MediaStorageAdapter
} from '../../storage/media-storage.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import { type ActorContext, getActorContext } from '../devices/device-auth.js';
import type { TransferEventHub } from '../devices/transfer-events.js';
import type { ResourceSlotsService } from '../runtime/resource-slots.service.js';
import { canCreateProject } from '../workspaces/workspaces.policy.js';
import { normalizeRole } from '../workspaces/workspaces.routes.js';
import {
  type MediaLifecycleService,
  classifyAssetVerification,
  serializeMediaAsset,
  serializeMediaDerivative
} from './media-lifecycle.service.js';
import {
  MAX_CHUNK_BYTES,
  getAllowedDerivativeSpec,
  getAllowedMediaSpec,
  normalizeMimeType,
  sanitizeFilename,
  validateMediaSignature
} from './media-validation.js';
import type { UploadConcurrencyLimiter } from './upload-concurrency.js';

export interface MediaRoutesOptions {
  db: AppDb;
  mediaStorage: MediaStorageAdapter;
  mediaLifecycle: MediaLifecycleService;
  resourceSlots: ResourceSlotsService;
  requireAuth: (request: FastifyRequest) => Promise<void>;
  requireUserOrDeviceAuth?: (request: FastifyRequest) => Promise<void>;
  transferHub?: TransferEventHub;
  concurrencyLimiter?: UploadConcurrencyLimiter;
  workerAuthToken?: string;
  autoVerifyOnFinalize?: boolean;
}

const UPLOAD_SESSION_TTL_MS = 60 * 60 * 1000;

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function requireWorkerToken(request: FastifyRequest, expectedToken?: string): void {
  const headerToken = request.headers['x-worker-token'];
  if (
    !expectedToken ||
    typeof headerToken !== 'string' ||
    !safeEqualString(headerToken, expectedToken)
  ) {
    throw new AppError(401, 'UNAUTHORIZED', 'Valid x-worker-token credential is required');
  }
}

async function requireProjectAccess(
  db: AppDb,
  projectId: string,
  userId: string
): Promise<{ project: typeof projects.$inferSelect; role: WorkspaceRole }> {
  const rows = await db
    .select({
      project: projects,
      role: memberships.role
    })
    .from(projects)
    .innerJoin(
      memberships,
      and(
        eq(memberships.workspaceId, projects.workspaceId),
        eq(memberships.userId, userId),
        eq(memberships.status, 'active')
      )
    )
    .where(eq(projects.id, projectId))
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Project not found');
  }
  return { project: row.project, role: normalizeRole(row.role) };
}

async function requireProjectAccessForActor(
  db: AppDb,
  projectId: string,
  actor: ActorContext
): Promise<{
  project: typeof projects.$inferSelect;
  role: WorkspaceRole;
  actorUserId: string;
  deviceId: string | null;
}> {
  if (actor.kind === 'device') {
    const rows = await db
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.workspaceId, actor.workspaceId)))
      .limit(1);

    const project = rows[0];
    if (!project) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Project not found');
    }
    return {
      project,
      role: 'member',
      actorUserId: actor.actorUserId,
      deviceId: actor.deviceId
    };
  }

  const access = await requireProjectAccess(db, projectId, actor.userId);
  return {
    ...access,
    actorUserId: actor.userId,
    deviceId: null
  };
}

async function requireUploadAccessForActor(
  db: AppDb,
  uploadId: string,
  actor: ActorContext
): Promise<{
  upload: typeof uploadSessions.$inferSelect;
  role: WorkspaceRole;
  actorUserId: string;
  deviceId: string | null;
}> {
  if (actor.kind === 'device') {
    const rows = await db
      .select()
      .from(uploadSessions)
      .where(
        and(eq(uploadSessions.id, uploadId), eq(uploadSessions.workspaceId, actor.workspaceId))
      )
      .limit(1);

    const upload = rows[0];
    if (!upload) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Upload session not found');
    }
    return {
      upload,
      role: 'member',
      actorUserId: actor.actorUserId,
      deviceId: actor.deviceId
    };
  }

  const rows = await db
    .select({
      upload: uploadSessions,
      role: memberships.role
    })
    .from(uploadSessions)
    .innerJoin(
      memberships,
      and(
        eq(memberships.workspaceId, uploadSessions.workspaceId),
        eq(memberships.userId, actor.userId),
        eq(memberships.status, 'active')
      )
    )
    .where(eq(uploadSessions.id, uploadId))
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Upload session not found');
  }
  return {
    upload: row.upload,
    role: normalizeRole(row.role),
    actorUserId: actor.userId,
    deviceId: null
  };
}

async function requireAssetAccess(
  db: AppDb,
  assetId: string,
  userId: string
): Promise<{ asset: typeof mediaAssets.$inferSelect; role: WorkspaceRole }> {
  const rows = await db
    .select({
      asset: mediaAssets,
      role: memberships.role
    })
    .from(mediaAssets)
    .innerJoin(
      memberships,
      and(
        eq(memberships.workspaceId, mediaAssets.workspaceId),
        eq(memberships.userId, userId),
        eq(memberships.status, 'active')
      )
    )
    .where(and(eq(mediaAssets.id, assetId), ne(mediaAssets.state, 'deleted')))
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Media asset not found');
  }
  return { asset: row.asset, role: normalizeRole(row.role) };
}

function getTotalChunks(expectedSize: number, chunkSize: number): number {
  return Math.ceil(expectedSize / chunkSize);
}

/**
 * P75 (REM-12): Explicit creator-bound upload session authorization.
 * Workspace owners/admins may recover/manage any session in their workspace;
 * other actors may only mutate sessions they created (matching device ID when device-created).
 */
function assertUploadActorOwnership(
  upload: { createdBy: string; createdByDeviceId: string | null },
  role: WorkspaceRole,
  actorUserId: string,
  deviceId: string | null
): void {
  if (role === 'owner' || role === 'admin') {
    return;
  }
  if (upload.createdByDeviceId) {
    if (deviceId !== upload.createdByDeviceId) {
      throw new AppError(
        403,
        'UPLOAD_ACTOR_MISMATCH',
        'Upload session is bound to a different paired device'
      );
    }
    return;
  }
  if (deviceId || upload.createdBy !== actorUserId) {
    throw new AppError(
      403,
      'UPLOAD_ACTOR_MISMATCH',
      'Upload session is bound to a different workspace actor'
    );
  }
}

export const mediaRoutes: FastifyPluginAsync<MediaRoutesOptions> = async (fastify, opts) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();
  const actorPreHandler = opts.requireUserOrDeviceAuth ?? opts.requireAuth;

  app.post(
    '/api/v1/projects/:projectId/uploads',
    {
      preHandler: actorPreHandler,
      config: {
        rateLimit: { max: 60, timeWindow: '1 minute' }
      },
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        body: CreateUploadRequestSchema,
        response: {
          201: UploadSessionResponseSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          413: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const actor = getActorContext(request);
      const { project, role, actorUserId, deviceId } = await requireProjectAccessForActor(
        opts.db,
        request.params.projectId,
        actor
      );

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot upload media');
      }

      const spec = getAllowedMediaSpec(request.body.mime_type);
      if (!spec) {
        throw new AppError(400, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported media MIME type');
      }

      if (request.body.expected_size > spec.maxBytes) {
        throw new AppError(
          413,
          'PAYLOAD_TOO_LARGE',
          `File exceeds maximum size of ${spec.maxBytes} bytes`
        );
      }

      if (request.body.chunk_size > MAX_CHUNK_BYTES) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `chunk_size cannot exceed ${MAX_CHUNK_BYTES} bytes`
        );
      }

      const normalizedMime = normalizeMimeType(request.body.mime_type);
      const safeName = sanitizeFilename(request.body.original_filename);
      const uploadId = `upl_${crypto.randomUUID()}`;
      // P75 (REM-12): actor-authenticated creator-bound sessions; upload_token_hash kept
      // compatibly non-null with a deterministic sentinel (no unused bearer secret generated).
      const tokenHash = crypto.createHash('sha256').update(`actor-bound:${uploadId}`).digest('hex');
      const now = new Date();
      const expiresAt = new Date(now.getTime() + UPLOAD_SESSION_TTL_MS);
      const totalChunks = getTotalChunks(request.body.expected_size, request.body.chunk_size);

      await opts.db.transaction(async (tx) => {
        await tx.insert(uploadSessions).values({
          id: uploadId,
          workspaceId: project.workspaceId,
          projectId: project.id,
          assetId: null,
          createdBy: actorUserId,
          createdByDeviceId: deviceId,
          uploadTokenHash: tokenHash,
          expectedSize: request.body.expected_size,
          chunkSize: request.body.chunk_size,
          receivedBytes: 0,
          originalFilename: safeName,
          mimeType: normalizedMime,
          state: 'open',
          expiresAt,
          createdAt: now
        });

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: project.workspaceId,
          actorUserId,
          action: 'media.upload.initiated',
          resourceType: 'upload_session',
          resourceId: uploadId,
          detailsJson: {
            project_id: project.id,
            mime_type: normalizedMime,
            expected_size: request.body.expected_size,
            ...(deviceId ? { device_id: deviceId } : {})
          }
        });
      });

      opts.transferHub?.publish(project.workspaceId, 'upload.initiated', uploadId, {
        project_id: project.id,
        original_filename: safeName,
        total_chunks: totalChunks,
        expected_size: request.body.expected_size,
        ...(deviceId ? { device_id: deviceId } : {})
      });

      reply.code(201);
      return {
        id: uploadId,
        project_id: project.id,
        workspace_id: project.workspaceId,
        asset_id: null,
        original_filename: safeName,
        mime_type: normalizedMime,
        expected_size: request.body.expected_size,
        chunk_size: request.body.chunk_size,
        total_chunks: totalChunks,
        received_bytes: 0,
        received_chunks: [],
        state: 'open',
        expires_at: expiresAt.toISOString(),
        created_at: now.toISOString()
      };
    }
  );

  app.get(
    '/api/v1/uploads/:uploadId',
    {
      preHandler: actorPreHandler,
      schema: {
        params: Type.Object({ uploadId: Type.String({ minLength: 1 }) }),
        response: {
          200: UploadSessionResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const actor = getActorContext(request);
      const { upload } = await requireUploadAccessForActor(opts.db, request.params.uploadId, actor);
      const chunks = await opts.db
        .select({ chunkIndex: uploadChunks.chunkIndex })
        .from(uploadChunks)
        .where(eq(uploadChunks.uploadId, upload.id))
        .orderBy(asc(uploadChunks.chunkIndex));

      return {
        id: upload.id,
        project_id: upload.projectId,
        workspace_id: upload.workspaceId,
        asset_id: upload.assetId,
        original_filename: upload.originalFilename,
        mime_type: upload.mimeType,
        expected_size: upload.expectedSize,
        chunk_size: upload.chunkSize,
        total_chunks: getTotalChunks(upload.expectedSize, upload.chunkSize),
        received_bytes: upload.receivedBytes,
        received_chunks: chunks.map((c) => c.chunkIndex),
        state: upload.state,
        expires_at: upload.expiresAt.toISOString(),
        created_at: upload.createdAt.toISOString()
      };
    }
  );

  app.put(
    '/api/v1/uploads/:uploadId/chunks/:chunkIndex',
    {
      preHandler: actorPreHandler,
      bodyLimit: MAX_CHUNK_BYTES + 4096,
      schema: {
        params: Type.Object({
          uploadId: Type.String({ minLength: 1 }),
          chunkIndex: Type.Integer({ minimum: 0 })
        }),
        response: {
          200: UploadChunkResponseSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          410: ErrorEnvelopeSchema,
          413: ErrorEnvelopeSchema,
          429: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const actor = getActorContext(request);
      const { upload, role, actorUserId, deviceId } = await requireUploadAccessForActor(
        opts.db,
        request.params.uploadId,
        actor
      );

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot upload media');
      }
      assertUploadActorOwnership(upload, role, actorUserId, deviceId);

      if (upload.state !== 'open') {
        throw new AppError(409, 'UPLOAD_NOT_OPEN', 'Upload session is not open');
      }

      if (upload.expiresAt.getTime() <= Date.now()) {
        throw new AppError(410, 'UPLOAD_EXPIRED', 'Upload session has expired');
      }

      const totalChunks = getTotalChunks(upload.expectedSize, upload.chunkSize);
      const chunkIndex = request.params.chunkIndex;
      if (chunkIndex < 0 || chunkIndex >= totalChunks) {
        throw new AppError(400, 'INVALID_CHUNK_INDEX', 'Chunk index out of bounds');
      }

      const bodyStream = request.body as Readable | Buffer;
      if (!bodyStream || (typeof bodyStream !== 'object' && !Buffer.isBuffer(bodyStream))) {
        throw new AppError(400, 'MISSING_CHUNK_BODY', 'Binary chunk payload is required');
      }

      if (opts.concurrencyLimiter && !opts.concurrencyLimiter.tryAcquire()) {
        reply.header('Retry-After', '1');
        throw new AppError(
          429,
          'TOO_MANY_CONCURRENT_UPLOADS',
          'Server upload concurrency limit reached; retry shortly'
        );
      }

      let storedChunk: { byteSize: number; sha256: string };
      let stagedTempPath: string | null = null;
      try {
        try {
          if (opts.mediaStorage.stageUploadChunkTemp && opts.mediaStorage.promoteStagedChunk) {
            const staged = await opts.mediaStorage.stageUploadChunkTemp(
              bodyStream,
              upload.chunkSize
            );
            stagedTempPath = staged.tempPath;
            storedChunk = { byteSize: staged.byteSize, sha256: staged.sha256 };
          } else {
            storedChunk = await opts.mediaStorage.writeUploadChunk(
              upload.id,
              chunkIndex,
              bodyStream,
              upload.chunkSize
            );
          }
        } catch (err) {
          if (err instanceof ChunkSizeExceededError) {
            throw new AppError(413, 'CHUNK_TOO_LARGE', err.message);
          }
          throw err;
        }
      } finally {
        opts.concurrencyLimiter?.release();
      }

      const discardTemp = async () => {
        if (stagedTempPath && opts.mediaStorage.discardStagedTemp) {
          await opts.mediaStorage.discardStagedTemp(stagedTempPath);
          stagedTempPath = null;
        }
      };

      if (storedChunk.byteSize <= 0) {
        await discardTemp();
        throw new AppError(400, 'EMPTY_CHUNK', 'Chunk payload cannot be empty');
      }

      const expectedChunkSha = request.headers['x-chunk-sha256'];
      if (
        typeof expectedChunkSha === 'string' &&
        expectedChunkSha.trim().toLowerCase() !== storedChunk.sha256
      ) {
        await discardTemp();
        throw new AppError(400, 'CHUNK_HASH_MISMATCH', 'Chunk SHA-256 verification failed');
      }

      let result: { receivedBytes: number; receivedChunks: number[] };
      try {
        result = await opts.db.transaction(async (tx) => {
          const lockedRows = await tx
            .select()
            .from(uploadSessions)
            .where(eq(uploadSessions.id, upload.id))
            .for('update')
            .limit(1);
          const locked = lockedRows[0];
          if (!locked) {
            throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Upload session not found');
          }
          if (locked.state !== 'open') {
            throw new AppError(409, 'UPLOAD_NOT_OPEN', 'Upload session is not open');
          }
          if (locked.expiresAt.getTime() <= Date.now()) {
            throw new AppError(410, 'UPLOAD_EXPIRED', 'Upload session has expired');
          }

          const existingChunks = await tx
            .select({
              byteSize: uploadChunks.byteSize,
              sha256: uploadChunks.sha256
            })
            .from(uploadChunks)
            .where(
              and(eq(uploadChunks.uploadId, upload.id), eq(uploadChunks.chunkIndex, chunkIndex))
            )
            .limit(1);

          const existing = existingChunks[0];
          if (existing) {
            if (
              existing.sha256 !== storedChunk.sha256 ||
              existing.byteSize !== storedChunk.byteSize
            ) {
              throw new AppError(
                409,
                'CHUNK_CONFLICT',
                'Chunk index already committed with different content'
              );
            }
          } else {
            if (stagedTempPath && opts.mediaStorage.promoteStagedChunk) {
              await opts.mediaStorage.promoteStagedChunk(stagedTempPath, upload.id, chunkIndex);
              stagedTempPath = null;
            }
            await tx.insert(uploadChunks).values({
              uploadId: upload.id,
              chunkIndex,
              byteSize: storedChunk.byteSize,
              sha256: storedChunk.sha256
            });
          }

          const allChunks = await tx
            .select({
              chunkIndex: uploadChunks.chunkIndex,
              byteSize: uploadChunks.byteSize
            })
            .from(uploadChunks)
            .where(eq(uploadChunks.uploadId, upload.id))
            .orderBy(asc(uploadChunks.chunkIndex));

          const receivedBytes = allChunks.reduce((sum, c) => sum + c.byteSize, 0);
          await tx
            .update(uploadSessions)
            .set({ receivedBytes })
            .where(eq(uploadSessions.id, upload.id));

          return {
            receivedBytes,
            receivedChunks: allChunks.map((c) => c.chunkIndex)
          };
        });
      } finally {
        await discardTemp();
      }

      opts.transferHub?.publish(upload.workspaceId, 'upload.chunk_received', upload.id, {
        project_id: upload.projectId,
        chunk_index: chunkIndex,
        total_chunks: totalChunks,
        received_bytes: result.receivedBytes,
        expected_size: upload.expectedSize,
        ...(deviceId ? { device_id: deviceId } : {})
      });

      return {
        upload_id: upload.id,
        chunk_index: chunkIndex,
        byte_size: storedChunk.byteSize,
        sha256: storedChunk.sha256,
        received_bytes: result.receivedBytes,
        received_chunks: result.receivedChunks
      };
    }
  );

  app.post(
    '/api/v1/uploads/:uploadId/finalize',
    {
      preHandler: actorPreHandler,
      schema: {
        params: Type.Object({ uploadId: Type.String({ minLength: 1 }) }),
        body: Type.Optional(FinalizeUploadRequestSchema),
        response: {
          200: FinalizeUploadResponseSchema,
          201: FinalizeUploadResponseSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          410: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const actor = getActorContext(request);
      const { upload, role, actorUserId, deviceId } = await requireUploadAccessForActor(
        opts.db,
        request.params.uploadId,
        actor
      );

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot finalize uploads');
      }
      assertUploadActorOwnership(upload, role, actorUserId, deviceId);

      const spec = getAllowedMediaSpec(upload.mimeType);
      if (!spec) {
        throw new AppError(400, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported media MIME type');
      }

      const requestedCaptureSessionId = request.body?.capture_session_id ?? null;
      if (requestedCaptureSessionId) {
        const capRows = await opts.db
          .select({ id: captureSessions.id })
          .from(captureSessions)
          .where(
            and(
              eq(captureSessions.id, requestedCaptureSessionId),
              eq(captureSessions.projectId, upload.projectId),
              eq(captureSessions.workspaceId, upload.workspaceId)
            )
          )
          .limit(1);

        if (capRows.length === 0) {
          throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Capture session not found');
        }
      }

      let retentionExpiresAt: Date | null = null;
      if (request.body?.retention_expires_at) {
        const parsed = Date.parse(request.body.retention_expires_at);
        if (Number.isNaN(parsed)) {
          throw new AppError(400, 'VALIDATION_ERROR', 'Invalid retention_expires_at timestamp');
        }
        retentionExpiresAt = new Date(parsed);
      }

      // P75 (REM-01/REM-02): atomic row-locked claim (`open` -> `finalizing`) or idempotent replay.
      const claimOutcome = await opts.db.transaction(async (tx) => {
        const lockedRows = await tx
          .select()
          .from(uploadSessions)
          .where(eq(uploadSessions.id, upload.id))
          .for('update')
          .limit(1);
        const locked = lockedRows[0];
        if (!locked) {
          throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Upload session not found');
        }

        if (locked.state === 'completed' && locked.assetId) {
          const existingRows = await tx
            .select()
            .from(mediaAssets)
            .where(eq(mediaAssets.id, locked.assetId))
            .limit(1);
          if (existingRows[0]) {
            return { kind: 'replay' as const, asset: existingRows[0] };
          }
          throw new AppError(409, 'UPLOAD_NOT_OPEN', 'Upload session is already completed');
        }

        if (locked.state === 'finalizing') {
          throw new AppError(
            409,
            'UPLOAD_FINALIZING',
            'Upload session is currently being finalized; retry shortly'
          );
        }

        if (locked.state !== 'open') {
          throw new AppError(409, 'UPLOAD_NOT_OPEN', 'Upload session is not open');
        }

        if (locked.expiresAt.getTime() <= Date.now()) {
          throw new AppError(410, 'UPLOAD_EXPIRED', 'Upload session has expired');
        }

        const committedChunks = await tx
          .select({
            chunkIndex: uploadChunks.chunkIndex,
            byteSize: uploadChunks.byteSize,
            sha256: uploadChunks.sha256
          })
          .from(uploadChunks)
          .where(eq(uploadChunks.uploadId, locked.id))
          .orderBy(asc(uploadChunks.chunkIndex));

        const totalChunks = getTotalChunks(locked.expectedSize, locked.chunkSize);
        const totalChunkBytes = committedChunks.reduce((sum, c) => sum + c.byteSize, 0);
        const indicesMatch =
          committedChunks.length === totalChunks &&
          committedChunks.every((c, idx) => c.chunkIndex === idx);

        if (!indicesMatch || totalChunkBytes !== locked.expectedSize) {
          throw new AppError(409, 'INCOMPLETE_UPLOAD', 'Missing or incomplete upload chunks');
        }

        const claimed = await tx
          .update(uploadSessions)
          .set({ state: 'finalizing', finalizingStartedAt: new Date() })
          .where(and(eq(uploadSessions.id, locked.id), eq(uploadSessions.state, 'open')))
          .returning({ id: uploadSessions.id });
        if (claimed.length === 0) {
          throw new AppError(409, 'UPLOAD_FINALIZING', 'Upload session is already finalizing');
        }

        return { kind: 'claimed' as const, chunks: committedChunks };
      });

      if (claimOutcome.kind === 'replay') {
        reply.code(200);
        return {
          asset: serializeMediaAsset(claimOutcome.asset),
          duplicate: true
        };
      }

      const chunks = claimOutcome.chunks;
      const assetId = `ast_${crypto.randomUUID()}`;
      const quarantineKey = opts.mediaStorage.buildQuarantineKey(assetId, spec.ext);
      const originalKey = opts.mediaStorage.buildOriginalKey(assetId, spec.ext);

      const abortUpload = async (code: string, message: string): Promise<never> => {
        await opts.mediaStorage.delete(quarantineKey).catch(() => undefined);
        await opts.mediaStorage.cleanupUploadStaging(upload.id).catch(() => undefined);
        await opts.db
          .update(uploadSessions)
          .set({ state: 'aborted', finalizingStartedAt: null })
          .where(and(eq(uploadSessions.id, upload.id), eq(uploadSessions.state, 'finalizing')));
        throw new AppError(400, code, message);
      };

      const resetToOpenOnRetryableFailure = async () => {
        await opts.mediaStorage.delete(quarantineKey).catch(() => undefined);
        await opts.db
          .update(uploadSessions)
          .set({ state: 'open', finalizingStartedAt: null })
          .where(and(eq(uploadSessions.id, upload.id), eq(uploadSessions.state, 'finalizing')));
      };

      let assembled: Awaited<ReturnType<typeof opts.mediaStorage.assembleChunksAtomic>>;
      try {
        assembled = await opts.mediaStorage.assembleChunksAtomic(upload.id, chunks, quarantineKey);
      } catch (err) {
        if (err instanceof ChunkIntegrityError) {
          await abortUpload('CHUNK_INTEGRITY_FAILED', err.message);
        }
        await resetToOpenOnRetryableFailure();
        throw err;
      }

      if (!validateMediaSignature(assembled.headerBytes, upload.mimeType)) {
        await abortUpload(
          'INVALID_MEDIA_SIGNATURE',
          'File bytes do not match declared media MIME signature'
        );
      }

      const expectedSha = request.body?.expected_sha256?.trim().toLowerCase();
      if (expectedSha && expectedSha !== assembled.sha256) {
        await abortUpload('HASH_MISMATCH', 'Assembled file SHA-256 does not match expected_sha256');
      }

      const capturedAtRaw = request.body?.captured_at;
      const capturedAt =
        capturedAtRaw && !Number.isNaN(Date.parse(capturedAtRaw)) ? new Date(capturedAtRaw) : null;

      // Never trust client-declared width/height/duration_ms as authoritative values.
      const clientDeclaredMetadata: Record<string, unknown> = {
        ...(request.body?.width !== undefined ? { width: request.body.width } : {}),
        ...(request.body?.height !== undefined ? { height: request.body.height } : {}),
        ...(request.body?.duration_ms !== undefined
          ? { duration_ms: request.body.duration_ms }
          : {})
      };

      const retentionMode = request.body?.retention_mode ?? 'standard';

      type FinalizeTxOutcome =
        | { kind: 'duplicate'; asset: typeof mediaAssets.$inferSelect }
        | {
            kind: 'created';
            asset: typeof mediaAssets.$inferSelect;
            verJob: { id: string };
          };

      let txOutcome: FinalizeTxOutcome;
      try {
        txOutcome = await opts.db.transaction(async (tx) => {
          // P75 (REM-03): serialize duplicate check & asset insert per (project_id, sha256).
          const lockKey = `media_dedup:${upload.projectId}:${assembled.sha256}`;
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

          const existingRows = await tx
            .select()
            .from(mediaAssets)
            .where(
              and(
                eq(mediaAssets.projectId, upload.projectId),
                eq(mediaAssets.sha256, assembled.sha256),
                inArray(mediaAssets.state, ['ready', 'quarantined', 'verifying'])
              )
            )
            .limit(1);

          const existingAsset = existingRows[0];
          if (existingAsset) {
            await tx
              .update(uploadSessions)
              .set({ state: 'completed', assetId: existingAsset.id, finalizingStartedAt: null })
              .where(and(eq(uploadSessions.id, upload.id), eq(uploadSessions.state, 'finalizing')));
            await tx.insert(auditEvents).values({
              id: `aud_${crypto.randomUUID()}`,
              workspaceId: upload.workspaceId,
              actorUserId,
              action: 'media.asset.duplicate_detected',
              resourceType: 'media_asset',
              resourceId: existingAsset.id,
              detailsJson: {
                upload_id: upload.id,
                sha256: assembled.sha256,
                ...(deviceId ? { device_id: deviceId } : {})
              }
            });
            return { kind: 'duplicate' as const, asset: existingAsset };
          }

          const rows = await tx
            .insert(mediaAssets)
            .values({
              id: assetId,
              workspaceId: upload.workspaceId,
              projectId: upload.projectId,
              captureSessionId: requestedCaptureSessionId,
              parentAssetId: null,
              assetKind: spec.assetKind,
              storageKey: originalKey,
              quarantineStorageKey: quarantineKey,
              originalFilename: upload.originalFilename,
              mimeType: upload.mimeType,
              byteSize: assembled.byteSize,
              sha256: assembled.sha256,
              width: null,
              height: null,
              durationMs: null,
              capturedAt,
              state: 'quarantined',
              retentionMode,
              retentionExpiresAt,
              clientDeclaredMetadataJson: clientDeclaredMetadata,
              metadataJson: request.body?.metadata ?? {}
            })
            .returning();

          await tx
            .update(uploadSessions)
            .set({ state: 'completed', assetId, finalizingStartedAt: null })
            .where(and(eq(uploadSessions.id, upload.id), eq(uploadSessions.state, 'finalizing')));

          const enqueuedVerJob = await opts.mediaLifecycle.enqueueVerificationJob(tx, {
            assetId,
            workspaceId: upload.workspaceId,
            projectId: upload.projectId,
            mode: 'quarantine_promote',
            requestedByUserId: actorUserId
          });

          await opts.mediaLifecycle.recordRetentionEvent(tx, {
            workspaceId: upload.workspaceId,
            assetId,
            eventType: 'asset.quarantined',
            actorUserId,
            previousState: null,
            newState: 'quarantined',
            details: {
              upload_id: upload.id,
              retention_mode: retentionMode,
              quarantine_storage_key: quarantineKey,
              verification_job_id: enqueuedVerJob.id
            }
          });

          await tx.insert(auditEvents).values({
            id: `aud_${crypto.randomUUID()}`,
            workspaceId: upload.workspaceId,
            actorUserId,
            action: 'media.asset.ingested',
            resourceType: 'media_asset',
            resourceId: assetId,
            detailsJson: {
              upload_id: upload.id,
              capture_session_id: requestedCaptureSessionId,
              sha256: assembled.sha256,
              byte_size: assembled.byteSize,
              state: 'quarantined',
              retention_mode: retentionMode,
              ...(deviceId ? { device_id: deviceId } : {})
            }
          });

          return { kind: 'created' as const, asset: rows[0]!, verJob: enqueuedVerJob };
        });
      } catch (err) {
        if (getPgErrorCode(err) === '23505') {
          const existingRows = await opts.db
            .select()
            .from(mediaAssets)
            .where(
              and(
                eq(mediaAssets.projectId, upload.projectId),
                eq(mediaAssets.sha256, assembled.sha256),
                inArray(mediaAssets.state, ['ready', 'quarantined', 'verifying'])
              )
            )
            .limit(1);
          const existingAsset = existingRows[0];
          if (existingAsset) {
            await opts.db
              .update(uploadSessions)
              .set({ state: 'completed', assetId: existingAsset.id, finalizingStartedAt: null })
              .where(and(eq(uploadSessions.id, upload.id), eq(uploadSessions.state, 'finalizing')));
            txOutcome = { kind: 'duplicate', asset: existingAsset };
          } else {
            await resetToOpenOnRetryableFailure();
            throw err;
          }
        } else {
          await resetToOpenOnRetryableFailure();
          throw err;
        }
      }

      if (txOutcome.kind === 'duplicate') {
        await opts.mediaStorage.delete(quarantineKey).catch(() => undefined);
        await opts.mediaStorage.cleanupUploadStaging(upload.id).catch(() => undefined);

        opts.transferHub?.publish(upload.workspaceId, 'upload.completed', txOutcome.asset.id, {
          project_id: upload.projectId,
          asset_id: txOutcome.asset.id,
          duplicate: true,
          sha256: assembled.sha256,
          byte_size: txOutcome.asset.byteSize,
          ...(deviceId ? { device_id: deviceId } : {})
        });

        reply.code(200);
        return {
          asset: serializeMediaAsset(txOutcome.asset),
          duplicate: true
        };
      }

      const { asset: inserted, verJob } = txOutcome;
      await opts.mediaStorage.cleanupUploadStaging(upload.id).catch(() => undefined);

      let serializedAsset = serializeMediaAsset(inserted, { activeHoldCount: 0 });
      if (opts.autoVerifyOnFinalize !== false) {
        const verifiedOutcome = await opts.mediaLifecycle.processVerificationJobById(
          verJob.id,
          'api-inline-verifier'
        );
        if (verifiedOutcome) {
          serializedAsset = verifiedOutcome.asset;
        }
      }

      opts.transferHub?.publish(upload.workspaceId, 'upload.completed', assetId, {
        project_id: upload.projectId,
        asset_id: assetId,
        duplicate: false,
        sha256: assembled.sha256,
        byte_size: assembled.byteSize,
        verification_status: serializedAsset.verification_status,
        ...(deviceId ? { device_id: deviceId } : {})
      });

      reply.code(201);
      return {
        asset: serializedAsset,
        duplicate: false
      };
    }
  );

  app.get(
    '/api/v1/projects/:projectId/assets',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        querystring: Type.Object({
          include_deleted: Type.Optional(Type.Boolean()),
          q: Type.Optional(Type.String({ maxLength: 120 })),
          state: Type.Optional(Type.String({ minLength: 1, maxLength: 40 })),
          retention_mode: Type.Optional(RetentionModeSchema),
          verification_status: Type.Optional(VerificationStatusSchema),
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
          offset: Type.Optional(Type.Integer({ minimum: 0 }))
        }),
        response: {
          200: MediaAssetListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { project } = await requireProjectAccess(
        opts.db,
        request.params.projectId,
        auth.user.id
      );

      const includeDeleted = request.query.include_deleted === true;
      const limit = request.query.limit ?? 50;
      const offset = request.query.offset ?? 0;

      const conditions: SQL[] = [eq(mediaAssets.projectId, project.id)];
      if (includeDeleted) {
        conditions.push(ne(mediaAssets.state, 'deleted'));
      } else {
        conditions.push(notInArray(mediaAssets.state, ['soft_deleted', 'purged', 'deleted']));
      }

      if (request.query.state) {
        conditions.push(eq(mediaAssets.state, request.query.state));
      }
      if (request.query.retention_mode) {
        conditions.push(eq(mediaAssets.retentionMode, request.query.retention_mode));
      }
      if (request.query.verification_status) {
        const vs = request.query.verification_status;
        if (vs === 'verified') {
          conditions.push(
            and(eq(mediaAssets.state, 'ready'), isNotNull(mediaAssets.verifiedProbedAt))!
          );
        } else if (vs === 'legacy_unverified') {
          conditions.push(
            and(eq(mediaAssets.state, 'ready'), isNull(mediaAssets.verifiedProbedAt))!
          );
        } else if (vs === 'pending_verification') {
          conditions.push(inArray(mediaAssets.state, ['quarantined', 'verifying']));
        } else if (vs === 'verification_failed') {
          conditions.push(eq(mediaAssets.state, 'verification_failed'));
        } else if (vs === 'purged') {
          conditions.push(eq(mediaAssets.state, 'purged'));
        }
      }
      const rawQ = request.query.q?.trim();
      if (rawQ) {
        const escaped = rawQ.replace(/[%_\\]/g, '\\$&');
        const pattern = `%${escaped}%`;
        conditions.push(
          or(ilike(mediaAssets.originalFilename, pattern), ilike(mediaAssets.id, pattern))!
        );
      }

      const whereClause = and(...conditions);
      const countRows = await opts.db
        .select({ total: count() })
        .from(mediaAssets)
        .where(whereClause);
      const totalCount = Number(countRows[0]?.total ?? 0);

      const rows = await opts.db
        .select()
        .from(mediaAssets)
        .where(whereClause)
        .orderBy(desc(mediaAssets.ingestedAt))
        .limit(limit)
        .offset(offset);

      const assetIds = rows.map((r) => r.id);
      const holdCounts = await opts.mediaLifecycle.getActiveHoldCountMap(assetIds);
      const allDerivs =
        assetIds.length > 0
          ? await opts.db
              .select()
              .from(mediaDerivatives)
              .where(inArray(mediaDerivatives.sourceAssetId, assetIds))
              .orderBy(asc(mediaDerivatives.createdAt))
          : [];
      const derivMap = new Map<string, ReturnType<typeof serializeMediaDerivative>[]>();
      for (const d of allDerivs) {
        const list = derivMap.get(d.sourceAssetId) ?? [];
        list.push(serializeMediaDerivative(d));
        derivMap.set(d.sourceAssetId, list);
      }

      return {
        assets: rows.map((row) =>
          serializeMediaAsset(row, {
            activeHoldCount: holdCounts.get(row.id) ?? 0,
            derivatives: derivMap.get(row.id) ?? []
          })
        ),
        total_count: totalCount,
        limit,
        offset
      };
    }
  );

  app.get(
    '/api/v1/assets/:assetId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        response: {
          200: MediaAssetSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset } = await requireAssetAccess(opts.db, request.params.assetId, auth.user.id);
      const derivRows = await opts.db
        .select()
        .from(mediaDerivatives)
        .where(eq(mediaDerivatives.sourceAssetId, asset.id))
        .orderBy(asc(mediaDerivatives.createdAt));
      const holdCounts = await opts.mediaLifecycle.getActiveHoldCountMap([asset.id]);

      return serializeMediaAsset(asset, {
        derivatives: derivRows.map(serializeMediaDerivative),
        activeHoldCount: holdCounts.get(asset.id) ?? 0
      });
    }
  );

  app.get(
    '/api/v1/assets/:assetId/content',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) })
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { asset } = await requireAssetAccess(opts.db, request.params.assetId, auth.user.id);
      opts.mediaLifecycle.requireVerifiedMediaAsset(asset);

      const exists = await opts.mediaStorage.exists(asset.storageKey);
      if (!exists) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Media content not found on storage');
      }

      const safeDownloadName = sanitizeFilename(asset.originalFilename);
      reply.header('Content-Type', asset.mimeType);
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('ETag', `"${asset.sha256}"`);
      reply.header('Content-Disposition', `inline; filename="${safeDownloadName}"`);
      return reply.send(opts.mediaStorage.createReadStream(asset.storageKey));
    }
  );

  app.get(
    '/api/v1/assets/:assetId/verify',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        response: {
          200: MediaVerifyResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset } = await requireAssetAccess(opts.db, request.params.assetId, auth.user.id);
      const verificationStatus = classifyAssetVerification(asset);
      const keyToCheck =
        asset.state === 'quarantined' ||
        asset.state === 'verifying' ||
        asset.state === 'verification_failed'
          ? (asset.quarantineStorageKey ?? asset.storageKey)
          : asset.storageKey;
      const exists = asset.state === 'purged' ? false : await opts.mediaStorage.exists(keyToCheck);
      if (!exists) {
        return {
          asset_id: asset.id,
          stored_sha256: asset.sha256,
          computed_sha256: '',
          valid: false,
          byte_size: 0,
          verification_status: verificationStatus
        };
      }

      const hashed = await opts.mediaStorage.hashStoredFile(keyToCheck);
      return {
        asset_id: asset.id,
        stored_sha256: asset.sha256,
        computed_sha256: hashed.sha256,
        valid: hashed.sha256 === asset.sha256 && hashed.byteSize === asset.byteSize,
        byte_size: hashed.byteSize,
        verification_status: verificationStatus
      };
    }
  );

  app.post(
    '/api/v1/assets/:assetId/verify-structure',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        querystring: Type.Object({
          async: Type.Optional(Type.Boolean())
        }),
        response: {
          200: Type.Object({
            asset: MediaAssetSchema,
            job: MediaVerificationJobSchema
          }),
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );
      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot trigger structural verification');
      }

      const requested = await opts.mediaLifecycle.requestAssetStructureVerification(
        asset,
        auth.user.id,
        role
      );

      if (requested.runInline && request.query.async !== true) {
        const processed = await opts.mediaLifecycle.processVerificationJobById(
          requested.job.id,
          'api-inline-verifier'
        );
        if (processed) {
          return processed;
        }
      }

      return {
        asset: requested.asset,
        job: requested.job
      };
    }
  );

  app.get(
    '/api/v1/assets/:assetId/verification-jobs',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        response: {
          200: MediaVerificationJobListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset } = await requireAssetAccess(opts.db, request.params.assetId, auth.user.id);
      const jobs = await opts.mediaLifecycle.listVerificationJobs(asset.id);
      return { jobs };
    }
  );

  app.get(
    '/api/v1/assets/:assetId/derivatives',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        response: {
          200: MediaDerivativeListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset } = await requireAssetAccess(opts.db, request.params.assetId, auth.user.id);
      const rows = await opts.db
        .select()
        .from(mediaDerivatives)
        .where(eq(mediaDerivatives.sourceAssetId, asset.id))
        .orderBy(asc(mediaDerivatives.createdAt));
      return { derivatives: rows.map(serializeMediaDerivative) };
    }
  );

  app.post(
    '/api/v1/assets/:assetId/derivatives',
    {
      preHandler: opts.requireAuth,
      bodyLimit: 25 * 1024 * 1024,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        querystring: Type.Object({
          kind: DerivativeKindSchema,
          mime_type: Type.String({ minLength: 3, maxLength: 100 }),
          transform_version: Type.String({ minLength: 1, maxLength: 80 })
        }),
        response: {
          201: MediaDerivativeSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          410: ErrorEnvelopeSchema,
          413: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot create derivatives');
      }

      opts.mediaLifecycle.requireVerifiedMediaAsset(asset);

      const spec = getAllowedDerivativeSpec(request.query.mime_type);
      if (!spec) {
        throw new AppError(400, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported derivative MIME type');
      }

      const bodyStream = request.body as Readable | Buffer;
      if (!bodyStream || (typeof bodyStream !== 'object' && !Buffer.isBuffer(bodyStream))) {
        throw new AppError(400, 'MISSING_DERIVATIVE_BODY', 'Binary derivative payload is required');
      }

      const derivativeId = `drv_${crypto.randomUUID()}`;
      const storageKey = opts.mediaStorage.buildDerivativeKey(
        derivativeId,
        request.query.kind,
        spec.ext
      );

      let stored: { byteSize: number; sha256: string; headerBytes?: Buffer };
      try {
        stored = await opts.mediaStorage.writeDerivativeAtomic(
          storageKey,
          bodyStream,
          spec.maxBytes
        );
      } catch (err) {
        if (err instanceof ChunkSizeExceededError) {
          throw new AppError(413, 'PAYLOAD_TOO_LARGE', err.message);
        }
        throw err;
      }

      if (
        !stored.headerBytes ||
        !validateMediaSignature(stored.headerBytes, request.query.mime_type)
      ) {
        await opts.mediaStorage.delete(storageKey).catch(() => undefined);
        throw new AppError(
          400,
          'INVALID_MEDIA_SIGNATURE',
          'Derivative bytes do not match declared MIME signature'
        );
      }

      const normalizedMime = normalizeMimeType(request.query.mime_type);
      const [inserted] = await opts.db.transaction(async (tx) => {
        const rows = await tx
          .insert(mediaDerivatives)
          .values({
            id: derivativeId,
            sourceAssetId: asset.id,
            derivativeKind: request.query.kind,
            status: 'ready',
            storageKey,
            mimeType: normalizedMime,
            byteSize: stored.byteSize,
            sha256: stored.sha256,
            transformVersion: request.query.transform_version
          })
          .returning();

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: asset.workspaceId,
          actorUserId: auth.user.id,
          action: 'media.derivative.created',
          resourceType: 'media_derivative',
          resourceId: derivativeId,
          detailsJson: {
            source_asset_id: asset.id,
            kind: request.query.kind,
            sha256: stored.sha256
          }
        });

        return rows;
      });

      reply.code(201);
      return serializeMediaDerivative(inserted!);
    }
  );

  app.post(
    '/api/v1/assets/:assetId/derivatives/generate',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        querystring: Type.Object({ async: Type.Optional(Type.Boolean()) }),
        body: RequestDerivativeRequestSchema,
        response: {
          201: MediaDerivativeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          410: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot request derivative generation');
      }

      const queued = await opts.mediaLifecycle.enqueueDerivativeJob(
        asset,
        request.body.derivative_kind,
        request.body.parameters ?? {},
        auth.user.id
      );

      if (request.query.async !== true) {
        const processed = await opts.mediaLifecycle.processDerivativeJobById(
          queued.id,
          'api-inline-derivative'
        );
        if (processed) {
          reply.code(201);
          return processed;
        }
      }

      reply.code(201);
      return queued;
    }
  );

  app.post(
    '/api/v1/assets/:assetId/derivatives/:derivativeId/retry',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({
          assetId: Type.String({ minLength: 1 }),
          derivativeId: Type.String({ minLength: 1 })
        }),
        querystring: Type.Object({ async: Type.Optional(Type.Boolean()) }),
        response: {
          200: MediaDerivativeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );
      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot retry derivatives');
      }
      const queued = await opts.mediaLifecycle.retryDerivative(asset, request.params.derivativeId);
      if (request.query.async !== true) {
        const processed = await opts.mediaLifecycle.processDerivativeJobById(
          queued.id,
          'api-inline-derivative'
        );
        if (processed) {
          return processed;
        }
      }
      return queued;
    }
  );

  app.post(
    '/api/v1/assets/:assetId/derivatives/:derivativeId/cancel',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({
          assetId: Type.String({ minLength: 1 }),
          derivativeId: Type.String({ minLength: 1 })
        }),
        response: {
          200: MediaDerivativeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );
      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot cancel derivatives');
      }
      return opts.mediaLifecycle.cancelDerivative(asset, request.params.derivativeId);
    }
  );

  app.get(
    '/api/v1/assets/:assetId/derivatives/:derivativeId/content',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({
          assetId: Type.String({ minLength: 1 }),
          derivativeId: Type.String({ minLength: 1 })
        })
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { asset } = await requireAssetAccess(opts.db, request.params.assetId, auth.user.id);
      if (asset.state === 'purged' || asset.state === 'deleted') {
        throw new AppError(410, 'ASSET_PURGED', 'Parent media asset has been purged');
      }

      const rows = await opts.db
        .select()
        .from(mediaDerivatives)
        .where(
          and(
            eq(mediaDerivatives.id, request.params.derivativeId),
            eq(mediaDerivatives.sourceAssetId, asset.id)
          )
        )
        .limit(1);

      const derivative = rows[0];
      if (!derivative) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Derivative not found');
      }

      if (derivative.status !== 'ready' || !derivative.storageKey || !derivative.sha256) {
        throw new AppError(
          409,
          'DERIVATIVE_NOT_READY',
          `Derivative is currently in status=${derivative.status}`
        );
      }

      if (!(await opts.mediaStorage.exists(derivative.storageKey))) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Derivative file missing on storage');
      }

      reply.header('Content-Type', derivative.mimeType);
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('ETag', `"${derivative.sha256}"`);
      return reply.send(opts.mediaStorage.createReadStream(derivative.storageKey));
    }
  );

  app.patch(
    '/api/v1/assets/:assetId/retention',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        body: UpdateRetentionRequestSchema,
        response: {
          200: MediaAssetSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          410: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );
      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot modify retention policies');
      }

      return opts.mediaLifecycle.updateRetentionPolicy(asset, auth.user.id, {
        retentionMode: request.body.retention_mode,
        retentionExpiresAt: request.body.retention_expires_at,
        reason: request.body.reason
      });
    }
  );

  app.get(
    '/api/v1/assets/:assetId/holds',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        response: {
          200: RetentionHoldListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset } = await requireAssetAccess(opts.db, request.params.assetId, auth.user.id);
      return { holds: await opts.mediaLifecycle.listRetentionHolds(asset.id) };
    }
  );

  app.post(
    '/api/v1/assets/:assetId/holds',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        body: CreateRetentionHoldRequestSchema,
        response: {
          201: RetentionHoldSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          410: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );
      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot place retention holds');
      }
      const hold = await opts.mediaLifecycle.createRetentionHold(asset, auth.user.id, {
        holdKind: request.body.hold_kind,
        reason: request.body.reason
      });
      reply.code(201);
      return hold;
    }
  );

  app.post(
    '/api/v1/assets/:assetId/holds/:holdId/release',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({
          assetId: Type.String({ minLength: 1 }),
          holdId: Type.String({ minLength: 1 })
        }),
        body: ReleaseRetentionHoldRequestSchema,
        response: {
          200: RetentionHoldSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );
      if (role !== 'owner' && role !== 'admin') {
        throw new AppError(403, 'FORBIDDEN', 'Only workspace owners or admins can release holds');
      }
      return opts.mediaLifecycle.releaseRetentionHold(
        asset,
        request.params.holdId,
        auth.user.id,
        request.body.release_reason
      );
    }
  );

  app.get(
    '/api/v1/assets/:assetId/retention-events',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        response: {
          200: RetentionEventListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset } = await requireAssetAccess(opts.db, request.params.assetId, auth.user.id);
      return { events: await opts.mediaLifecycle.listRetentionEvents(asset.id) };
    }
  );

  app.get(
    '/api/v1/assets/:assetId/deletion-check',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        response: {
          200: DeletionCheckResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset } = await requireAssetAccess(opts.db, request.params.assetId, auth.user.id);
      return opts.mediaLifecycle.checkDeletion(asset);
    }
  );

  app.delete(
    '/api/v1/assets/:assetId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        response: {
          200: Type.Intersect([Type.Object({ ok: Type.Literal(true) }), SafeDeleteResponseSchema]),
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot delete media assets');
      }

      const rawBody = (request.body ?? {}) as unknown;
      if (!Value.Check(SafeDeleteRequestSchema, rawBody)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid safe deletion request payload');
      }

      const result = await opts.mediaLifecycle.deleteAssetSafe(asset, auth.user.id, role, rawBody);
      return {
        ok: true as const,
        ...result
      };
    }
  );

  app.post(
    '/api/v1/assets/:assetId/restore',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        body: Type.Optional(RestoreAssetRequestSchema),
        response: {
          200: MediaAssetSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          410: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );
      return opts.mediaLifecycle.restoreSoftDeletedAsset(
        asset,
        auth.user.id,
        role,
        request.body?.reason
      );
    }
  );

  app.post(
    '/api/v1/assets/:assetId/purge',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        querystring: Type.Object({ bypass_grace_window: Type.Optional(Type.Boolean()) }),
        response: {
          200: Type.Object({
            purged: Type.Boolean(),
            reason: Type.Optional(Type.String()),
            asset: MediaAssetSchema
          }),
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );
      if (role !== 'owner' && role !== 'admin') {
        throw new AppError(403, 'FORBIDDEN', 'Only workspace owners or admins can purge assets');
      }
      return opts.mediaLifecycle.purgeAssetIfEligible(asset, auth.user.id, {
        bypassGraceWindow: request.query.bypass_grace_window === true
      });
    }
  );

  app.get(
    '/api/v1/runtime/resource-slots',
    {
      preHandler: opts.requireAuth,
      schema: {
        response: {
          200: RuntimeResourceSlotListResponseSchema,
          401: ErrorEnvelopeSchema
        }
      }
    },
    async () => {
      return { slots: await opts.resourceSlots.listSlots() };
    }
  );

  // Worker endpoints for bounded asynchronous media verification & derivative jobs
  app.post(
    '/api/v1/worker/media-verification/claim',
    {
      schema: {
        body: Type.Object({
          worker_id: Type.String({ minLength: 1 }),
          lease_seconds: Type.Optional(Type.Integer({ minimum: 5, maximum: 300 }))
        })
      }
    },
    async (request) => {
      requireWorkerToken(request, opts.workerAuthToken);
      const claim = await opts.mediaLifecycle.claimVerificationJob(request.body.worker_id, {
        leaseSeconds: request.body.lease_seconds
      });
      if (!claim) {
        return { claim: null };
      }
      return {
        claim: {
          job: claim.job,
          lease_token: claim.leaseToken,
          asset_id: claim.asset.id,
          mime_type: claim.asset.mimeType,
          storage_key:
            claim.job.verification_mode === 'quarantine_promote'
              ? (claim.asset.quarantineStorageKey ?? claim.asset.storageKey)
              : claim.asset.storageKey
        }
      };
    }
  );

  app.post(
    '/api/v1/worker/media-verification/:jobId/complete',
    {
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        body: Type.Object({
          worker_id: Type.String({ minLength: 1 }),
          lease_token: Type.String({ minLength: 1 }),
          probed_metadata: Type.Record(Type.String(), Type.Unknown())
        })
      }
    },
    async (request) => {
      requireWorkerToken(request, opts.workerAuthToken);
      return opts.mediaLifecycle.completeVerificationJob(
        request.params.jobId,
        request.body.worker_id,
        request.body.lease_token,
        request.body.probed_metadata
      );
    }
  );

  app.post(
    '/api/v1/worker/media-verification/:jobId/fail',
    {
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        body: Type.Object({
          worker_id: Type.String({ minLength: 1 }),
          lease_token: Type.String({ minLength: 1 }),
          error_code: Type.String({ minLength: 1, maxLength: 80 }),
          error_message: Type.String({ minLength: 1, maxLength: 500 })
        })
      }
    },
    async (request) => {
      requireWorkerToken(request, opts.workerAuthToken);
      return opts.mediaLifecycle.failVerificationJob(
        request.params.jobId,
        request.body.worker_id,
        request.body.lease_token,
        request.body.error_code,
        request.body.error_message
      );
    }
  );

  app.post(
    '/api/v1/worker/derivatives/claim',
    {
      schema: {
        body: Type.Object({
          worker_id: Type.String({ minLength: 1 }),
          lease_seconds: Type.Optional(Type.Integer({ minimum: 5, maximum: 300 }))
        })
      }
    },
    async (request) => {
      requireWorkerToken(request, opts.workerAuthToken);
      const claim = await opts.mediaLifecycle.claimDerivativeJob(request.body.worker_id, {
        leaseSeconds: request.body.lease_seconds
      });
      if (!claim) {
        return { claim: null };
      }
      return {
        claim: {
          derivative: claim.derivative,
          lease_token: claim.leaseToken,
          source_asset_id: claim.asset.id,
          source_mime_type: claim.asset.mimeType
        }
      };
    }
  );

  app.post(
    '/api/v1/worker/derivatives/:derivativeId/fail',
    {
      schema: {
        params: Type.Object({ derivativeId: Type.String({ minLength: 1 }) }),
        body: Type.Object({
          worker_id: Type.String({ minLength: 1 }),
          lease_token: Type.String({ minLength: 1 }),
          error_code: Type.String({ minLength: 1, maxLength: 80 }),
          error_message: Type.String({ minLength: 1, maxLength: 500 })
        })
      }
    },
    async (request) => {
      requireWorkerToken(request, opts.workerAuthToken);
      return opts.mediaLifecycle.failDerivativeJob(
        request.params.derivativeId,
        request.body.worker_id,
        request.body.lease_token,
        request.body.error_code,
        request.body.error_message
      );
    }
  );
};
