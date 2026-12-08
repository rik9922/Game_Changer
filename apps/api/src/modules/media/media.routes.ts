import crypto from 'node:crypto';
import type { Readable } from 'node:stream';
import {
  CreateUploadRequestSchema,
  DerivativeKindSchema,
  ErrorEnvelopeSchema,
  FinalizeUploadRequestSchema,
  FinalizeUploadResponseSchema,
  type MediaAsset,
  MediaAssetListResponseSchema,
  MediaAssetSchema,
  type MediaDerivative,
  MediaDerivativeSchema,
  MediaVerifyResponseSchema,
  UploadChunkResponseSchema,
  UploadSessionResponseSchema,
  type WorkspaceRole
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { and, asc, desc, eq, ne } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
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
import { ChunkSizeExceededError, type MediaStorageAdapter } from '../../storage/media-storage.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import { type ActorContext, getActorContext } from '../devices/device-auth.js';
import type { TransferEventHub } from '../devices/transfer-events.js';
import { canCreateProject } from '../workspaces/workspaces.policy.js';
import { normalizeRole } from '../workspaces/workspaces.routes.js';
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
  requireAuth: (request: FastifyRequest) => Promise<void>;
  requireUserOrDeviceAuth?: (request: FastifyRequest) => Promise<void>;
  transferHub?: TransferEventHub;
  concurrencyLimiter?: UploadConcurrencyLimiter;
}

const UPLOAD_SESSION_TTL_MS = 60 * 60 * 1000;

function serializeDerivative(row: typeof mediaDerivatives.$inferSelect): MediaDerivative {
  return {
    id: row.id,
    source_asset_id: row.sourceAssetId,
    derivative_kind: row.derivativeKind as MediaDerivative['derivative_kind'],
    mime_type: row.mimeType,
    byte_size: row.byteSize,
    sha256: row.sha256,
    transform_version: row.transformVersion,
    created_at: row.createdAt.toISOString()
  };
}

function serializeAsset(
  row: typeof mediaAssets.$inferSelect,
  derivatives?: MediaDerivative[]
): MediaAsset {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    capture_session_id: row.captureSessionId,
    asset_kind: row.assetKind as MediaAsset['asset_kind'],
    original_filename: row.originalFilename,
    mime_type: row.mimeType,
    byte_size: row.byteSize,
    sha256: row.sha256,
    width: row.width,
    height: row.height,
    duration_ms: row.durationMs,
    captured_at: row.capturedAt ? row.capturedAt.toISOString() : null,
    ingested_at: row.ingestedAt.toISOString(),
    state: row.state,
    metadata: row.metadataJson,
    ...(derivatives ? { derivatives } : {})
  };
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
      const rawToken = crypto.randomBytes(24).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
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
      const { upload, role, deviceId } = await requireUploadAccessForActor(
        opts.db,
        request.params.uploadId,
        actor
      );

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot upload media');
      }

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
      try {
        try {
          storedChunk = await opts.mediaStorage.writeUploadChunk(
            upload.id,
            chunkIndex,
            bodyStream,
            upload.chunkSize
          );
        } catch (err) {
          if (err instanceof ChunkSizeExceededError) {
            throw new AppError(413, 'CHUNK_TOO_LARGE', err.message);
          }
          throw err;
        }
      } finally {
        opts.concurrencyLimiter?.release();
      }

      if (storedChunk.byteSize <= 0) {
        throw new AppError(400, 'EMPTY_CHUNK', 'Chunk payload cannot be empty');
      }

      const expectedChunkSha = request.headers['x-chunk-sha256'];
      if (
        typeof expectedChunkSha === 'string' &&
        expectedChunkSha.trim().toLowerCase() !== storedChunk.sha256
      ) {
        throw new AppError(400, 'CHUNK_HASH_MISMATCH', 'Chunk SHA-256 verification failed');
      }

      const result = await opts.db.transaction(async (tx) => {
        await tx
          .insert(uploadChunks)
          .values({
            uploadId: upload.id,
            chunkIndex,
            byteSize: storedChunk.byteSize,
            sha256: storedChunk.sha256
          })
          .onConflictDoUpdate({
            target: [uploadChunks.uploadId, uploadChunks.chunkIndex],
            set: {
              byteSize: storedChunk.byteSize,
              sha256: storedChunk.sha256,
              receivedAt: new Date()
            }
          });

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

      if (upload.state !== 'open') {
        throw new AppError(409, 'UPLOAD_NOT_OPEN', 'Upload session is not open');
      }

      if (upload.expiresAt.getTime() <= Date.now()) {
        throw new AppError(410, 'UPLOAD_EXPIRED', 'Upload session has expired');
      }

      const chunks = await opts.db
        .select({
          chunkIndex: uploadChunks.chunkIndex,
          byteSize: uploadChunks.byteSize
        })
        .from(uploadChunks)
        .where(eq(uploadChunks.uploadId, upload.id))
        .orderBy(asc(uploadChunks.chunkIndex));

      const totalChunks = getTotalChunks(upload.expectedSize, upload.chunkSize);
      const totalChunkBytes = chunks.reduce((sum, c) => sum + c.byteSize, 0);
      const indicesMatch =
        chunks.length === totalChunks && chunks.every((c, idx) => c.chunkIndex === idx);

      if (!indicesMatch || totalChunkBytes !== upload.expectedSize) {
        throw new AppError(409, 'INCOMPLETE_UPLOAD', 'Missing or incomplete upload chunks');
      }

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

      await opts.db
        .update(uploadSessions)
        .set({ state: 'finalizing' })
        .where(eq(uploadSessions.id, upload.id));

      const assetId = `ast_${crypto.randomUUID()}`;
      const storageKey = opts.mediaStorage.buildOriginalKey(assetId, spec.ext);
      const assembled = await opts.mediaStorage.assembleChunksAtomic(
        upload.id,
        chunks.map((c) => c.chunkIndex),
        storageKey
      );

      const abortUpload = async (code: string, message: string): Promise<never> => {
        await opts.mediaStorage.delete(storageKey).catch(() => undefined);
        await opts.mediaStorage.cleanupUploadStaging(upload.id).catch(() => undefined);
        await opts.db
          .update(uploadSessions)
          .set({ state: 'aborted' })
          .where(eq(uploadSessions.id, upload.id));
        throw new AppError(400, code, message);
      };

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

      const existingAssets = await opts.db
        .select()
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.projectId, upload.projectId),
            eq(mediaAssets.sha256, assembled.sha256),
            eq(mediaAssets.state, 'ready')
          )
        )
        .limit(1);

      const existingAsset = existingAssets[0];
      if (existingAsset) {
        await opts.mediaStorage.delete(storageKey).catch(() => undefined);
        await opts.mediaStorage.cleanupUploadStaging(upload.id).catch(() => undefined);
        await opts.db.transaction(async (tx) => {
          await tx
            .update(uploadSessions)
            .set({ state: 'completed', assetId: existingAsset.id })
            .where(eq(uploadSessions.id, upload.id));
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
        });

        opts.transferHub?.publish(upload.workspaceId, 'upload.completed', existingAsset.id, {
          project_id: upload.projectId,
          asset_id: existingAsset.id,
          duplicate: true,
          sha256: assembled.sha256,
          byte_size: existingAsset.byteSize,
          ...(deviceId ? { device_id: deviceId } : {})
        });

        reply.code(200);
        return {
          asset: serializeAsset(existingAsset),
          duplicate: true
        };
      }

      const capturedAtRaw = request.body?.captured_at;
      const capturedAt =
        capturedAtRaw && !Number.isNaN(Date.parse(capturedAtRaw)) ? new Date(capturedAtRaw) : null;

      const [inserted] = await opts.db.transaction(async (tx) => {
        const rows = await tx
          .insert(mediaAssets)
          .values({
            id: assetId,
            workspaceId: upload.workspaceId,
            projectId: upload.projectId,
            captureSessionId: requestedCaptureSessionId,
            parentAssetId: null,
            assetKind: spec.assetKind,
            storageKey,
            originalFilename: upload.originalFilename,
            mimeType: upload.mimeType,
            byteSize: assembled.byteSize,
            sha256: assembled.sha256,
            width: request.body?.width ?? null,
            height: request.body?.height ?? null,
            durationMs: request.body?.duration_ms ?? null,
            capturedAt,
            state: 'ready',
            metadataJson: request.body?.metadata ?? {}
          })
          .returning();

        await tx
          .update(uploadSessions)
          .set({ state: 'completed', assetId })
          .where(eq(uploadSessions.id, upload.id));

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
            ...(deviceId ? { device_id: deviceId } : {})
          }
        });

        return rows;
      });

      await opts.mediaStorage.cleanupUploadStaging(upload.id).catch(() => undefined);

      opts.transferHub?.publish(upload.workspaceId, 'upload.completed', assetId, {
        project_id: upload.projectId,
        asset_id: assetId,
        duplicate: false,
        sha256: assembled.sha256,
        byte_size: assembled.byteSize,
        ...(deviceId ? { device_id: deviceId } : {})
      });

      reply.code(201);
      return {
        asset: serializeAsset(inserted!),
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

      const rows = await opts.db
        .select()
        .from(mediaAssets)
        .where(and(eq(mediaAssets.projectId, project.id), eq(mediaAssets.state, 'ready')))
        .orderBy(desc(mediaAssets.ingestedAt));

      return {
        assets: rows.map((row) => serializeAsset(row))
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

      return serializeAsset(asset, derivRows.map(serializeDerivative));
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
      const exists = await opts.mediaStorage.exists(asset.storageKey);
      if (!exists) {
        return {
          asset_id: asset.id,
          stored_sha256: asset.sha256,
          computed_sha256: '',
          valid: false,
          byte_size: 0
        };
      }

      const hashed = await opts.mediaStorage.hashStoredFile(asset.storageKey);
      return {
        asset_id: asset.id,
        stored_sha256: asset.sha256,
        computed_sha256: hashed.sha256,
        valid: hashed.sha256 === asset.sha256 && hashed.byteSize === asset.byteSize,
        byte_size: hashed.byteSize
      };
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
      return serializeDerivative(inserted!);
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

      if (!(await opts.mediaStorage.exists(derivative.storageKey))) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Derivative file missing on storage');
      }

      reply.header('Content-Type', derivative.mimeType);
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('ETag', `"${derivative.sha256}"`);
      return reply.send(opts.mediaStorage.createReadStream(derivative.storageKey));
    }
  );

  app.delete(
    '/api/v1/assets/:assetId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        response: {
          200: Type.Object({ ok: Type.Literal(true) }),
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

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot delete media assets');
      }

      const derivRows = await opts.db
        .select()
        .from(mediaDerivatives)
        .where(eq(mediaDerivatives.sourceAssetId, asset.id));

      await opts.db.transaction(async (tx) => {
        await tx.update(mediaAssets).set({ state: 'deleted' }).where(eq(mediaAssets.id, asset.id));

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: asset.workspaceId,
          actorUserId: auth.user.id,
          action: 'media.asset.deleted',
          resourceType: 'media_asset',
          resourceId: asset.id,
          detailsJson: { sha256: asset.sha256 }
        });
      });

      await opts.mediaStorage.delete(asset.storageKey).catch(() => undefined);
      for (const deriv of derivRows) {
        await opts.mediaStorage.delete(deriv.storageKey).catch(() => undefined);
      }

      return { ok: true as const };
    }
  );
};
