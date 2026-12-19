import {
  ErrorEnvelopeSchema,
  FrameSuitabilityAdviseRequestSchema,
  FrameSuitabilityAdvisoryResponseSchema,
  LiveFrameSuitabilityAdviseRequestSchema,
  ModelArtifactListResponseSchema,
  ModelArtifactSchema,
  RegisterModelArtifactRequestSchema,
  RegisterTaskPackRequestSchema,
  TaskPackListResponseSchema,
  TaskPackSummarySchema,
  TaskPackVersionCompareRequestSchema,
  TaskPackVersionCompareResponseSchema,
  TaskPackVersionListResponseSchema,
  TaskPackVersionSchema,
  UpdateTaskPackStatusRequestSchema
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import { mediaAssets, projects } from '../../db/schema.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import { canManageMembers } from '../workspaces/workspaces.policy.js';
import { requireWorkspaceMembership } from '../workspaces/workspaces.routes.js';
import {
  runFrameSuitabilityAdvisory,
  runTaskPackVersionComparison
} from './frame-advisor.runner.js';
import type { TaskPackService } from './task-packs.service.js';

export interface TaskPackRoutesOptions {
  db: AppDb;
  taskPackService: TaskPackService;
  mediaStorage?: MediaStorageAdapter;
  requireAuth: (request: FastifyRequest) => Promise<void>;
  requireUserOrDeviceAuth?: (request: FastifyRequest) => Promise<void>;
}

export const taskPackRoutes: FastifyPluginAsync<TaskPackRoutesOptions> = async (fastify, opts) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.get(
    '/api/v1/task-packs',
    {
      preHandler: opts.requireAuth,
      schema: {
        response: {
          200: TaskPackListResponseSchema,
          401: ErrorEnvelopeSchema
        }
      }
    },
    async () => {
      const packs = await opts.taskPackService.listTaskPacks();
      return { task_packs: packs };
    }
  );

  app.get(
    '/api/v1/task-packs/:taskPackId/versions',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ taskPackId: Type.String({ minLength: 1 }) }),
        response: {
          200: TaskPackVersionListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const versions = await opts.taskPackService.listTaskPackVersions(request.params.taskPackId);
      return { versions };
    }
  );

  app.get(
    '/api/v1/task-pack-versions/:versionId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ versionId: Type.String({ minLength: 1 }) }),
        response: {
          200: TaskPackVersionSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      return opts.taskPackService.getTaskPackVersion(request.params.versionId);
    }
  );

  app.get(
    '/api/v1/models',
    {
      preHandler: opts.requireAuth,
      schema: {
        response: {
          200: ModelArtifactListResponseSchema,
          401: ErrorEnvelopeSchema
        }
      }
    },
    async () => {
      const models = await opts.taskPackService.listModelArtifacts();
      return { models };
    }
  );

  app.post(
    '/api/v1/workspaces/:workspaceId/task-packs',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ workspaceId: Type.String({ minLength: 1 }) }),
        body: RegisterTaskPackRequestSchema,
        response: {
          201: TaskPackVersionSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { role } = await requireWorkspaceMembership(
        opts.db,
        request.params.workspaceId,
        auth.user.id
      );
      if (!canManageMembers(role)) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only workspace owners or admins can register Task Packs'
        );
      }

      const created = await opts.taskPackService.registerTaskPack({
        workspaceId: request.params.workspaceId,
        actorUserId: auth.user.id,
        rawManifest: request.body.manifest
      });
      return reply.code(201).send(created);
    }
  );

  app.patch(
    '/api/v1/workspaces/:workspaceId/task-packs/:taskPackId/status',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({
          workspaceId: Type.String({ minLength: 1 }),
          taskPackId: Type.String({ minLength: 1 })
        }),
        body: UpdateTaskPackStatusRequestSchema,
        response: {
          200: TaskPackSummarySchema,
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
      const { role } = await requireWorkspaceMembership(
        opts.db,
        request.params.workspaceId,
        auth.user.id
      );
      if (!canManageMembers(role)) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only workspace owners or admins can update Task Pack status'
        );
      }

      return opts.taskPackService.updatePackStatus({
        workspaceId: request.params.workspaceId,
        actorUserId: auth.user.id,
        taskPackId: request.params.taskPackId,
        status: request.body.status
      });
    }
  );

  app.patch(
    '/api/v1/workspaces/:workspaceId/task-pack-versions/:versionId/status',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({
          workspaceId: Type.String({ minLength: 1 }),
          versionId: Type.String({ minLength: 1 })
        }),
        body: UpdateTaskPackStatusRequestSchema,
        response: {
          200: TaskPackVersionSchema,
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
      const { role } = await requireWorkspaceMembership(
        opts.db,
        request.params.workspaceId,
        auth.user.id
      );
      if (!canManageMembers(role)) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only workspace owners or admins can update Task Pack versions'
        );
      }

      return opts.taskPackService.updateVersionStatus({
        workspaceId: request.params.workspaceId,
        actorUserId: auth.user.id,
        versionId: request.params.versionId,
        status: request.body.status
      });
    }
  );

  app.post(
    '/api/v1/workspaces/:workspaceId/models',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ workspaceId: Type.String({ minLength: 1 }) }),
        body: RegisterModelArtifactRequestSchema,
        response: {
          201: ModelArtifactSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { role } = await requireWorkspaceMembership(
        opts.db,
        request.params.workspaceId,
        auth.user.id
      );
      if (!canManageMembers(role)) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only workspace owners or admins can register model artifacts'
        );
      }

      const created = await opts.taskPackService.registerModelArtifact({
        workspaceId: request.params.workspaceId,
        actorUserId: auth.user.id,
        body: request.body
      });
      return reply.code(201).send(created);
    }
  );

  async function loadVerifiedProjectAsset(projectId: string, assetId: string, userId: string) {
    if (!opts.mediaStorage) {
      throw new AppError(503, 'STORAGE_UNAVAILABLE', 'Media storage adapter unavailable');
    }
    const [project] = await opts.db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    if (!project) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Project not found');
    }
    await requireWorkspaceMembership(opts.db, project.workspaceId, userId);

    const [asset] = await opts.db
      .select()
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.id, assetId),
          eq(mediaAssets.projectId, project.id),
          eq(mediaAssets.workspaceId, project.workspaceId)
        )
      )
      .limit(1);
    if (!asset || asset.state !== 'ready') {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Media asset not found in project');
    }
    if (!asset.mimeType.startsWith('image/')) {
      throw new AppError(
        422,
        'UNSUPPORTED_INPUT_MIME',
        'Frame suitability and version comparison support image/* assets only'
      );
    }
    const exists = await opts.mediaStorage.exists(asset.storageKey);
    if (!exists) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Media asset file missing on storage');
    }
    const imageBytes = await opts.mediaStorage.read(asset.storageKey);
    return { asset, imageBytes };
  }

  app.post(
    '/api/v1/projects/:projectId/task-packs/advise',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        body: FrameSuitabilityAdviseRequestSchema,
        response: {
          200: FrameSuitabilityAdvisoryResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema,
          500: ErrorEnvelopeSchema,
          503: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { imageBytes } = await loadVerifiedProjectAsset(
        request.params.projectId,
        request.body.asset_id,
        auth.user.id
      );
      return runFrameSuitabilityAdvisory({
        imageBytes,
        ...(request.body.task_pack_id ? { taskPackId: request.body.task_pack_id } : {})
      });
    }
  );

  app.post(
    '/api/v1/projects/:projectId/live/advise-frame',
    {
      preHandler: opts.requireUserOrDeviceAuth ?? opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        body: LiveFrameSuitabilityAdviseRequestSchema,
        response: {
          200: FrameSuitabilityAdvisoryResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema,
          500: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const [project] = await opts.db
        .select()
        .from(projects)
        .where(eq(projects.id, request.params.projectId))
        .limit(1);
      if (!project) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Project not found');
      }
      if (request.deviceContext) {
        if (request.deviceContext.workspaceId !== project.workspaceId) {
          throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Project not found');
        }
      } else {
        const auth = getAuthContext(request);
        await requireWorkspaceMembership(opts.db, project.workspaceId, auth.user.id);
      }

      const imageBytes = Buffer.from(request.body.image_base64, 'base64');
      const maxLiveBytes = 5 * 1024 * 1024;
      if (imageBytes.length < 12 || imageBytes.length > maxLiveBytes) {
        throw new AppError(
          422,
          'ADVISOR_IMAGE_SIZE_INVALID',
          'Live frame must decode to between 12 bytes and 5 MiB'
        );
      }
      const isPng =
        imageBytes[0] === 0x89 &&
        imageBytes[1] === 0x50 &&
        imageBytes[2] === 0x4e &&
        imageBytes[3] === 0x47;
      const isJpeg = imageBytes[0] === 0xff && imageBytes[1] === 0xd8 && imageBytes[2] === 0xff;
      const isWebp =
        imageBytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
        imageBytes.subarray(8, 12).toString('ascii') === 'WEBP';
      if (!isPng && !isJpeg && !isWebp) {
        throw new AppError(
          422,
          'UNSUPPORTED_INPUT_MIME',
          'Live frame pre-flight accepts PNG, JPEG, or WebP images only'
        );
      }

      return runFrameSuitabilityAdvisory({
        imageBytes,
        ...(request.body.task_pack_id ? { taskPackId: request.body.task_pack_id } : {})
      });
    }
  );

  app.post(
    '/api/v1/projects/:projectId/task-packs/compare-versions',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        body: TaskPackVersionCompareRequestSchema,
        response: {
          200: TaskPackVersionCompareResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema,
          500: ErrorEnvelopeSchema,
          503: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset, imageBytes } = await loadVerifiedProjectAsset(
        request.params.projectId,
        request.body.asset_id,
        auth.user.id
      );
      const versions = await opts.taskPackService.listTaskPackVersions(request.body.task_pack_id);
      const hasA = versions.some((v) => v.version === request.body.version_a);
      const hasB = versions.some((v) => v.version === request.body.version_b);
      if (!hasA || !hasB) {
        throw new AppError(
          404,
          'TASK_PACK_VERSION_NOT_FOUND',
          'Requested Task Pack version(s) not found in registry'
        );
      }
      return runTaskPackVersionComparison({
        assetId: asset.id,
        mimeType: asset.mimeType,
        imageBytes,
        taskPackId: request.body.task_pack_id,
        versionA: request.body.version_a,
        versionB: request.body.version_b,
        ...(request.body.parameters ? { parameters: request.body.parameters } : {})
      });
    }
  );
};
