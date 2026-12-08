import {
  ErrorEnvelopeSchema,
  ModelArtifactListResponseSchema,
  ModelArtifactSchema,
  RegisterModelArtifactRequestSchema,
  RegisterTaskPackRequestSchema,
  TaskPackListResponseSchema,
  TaskPackSummarySchema,
  TaskPackVersionListResponseSchema,
  TaskPackVersionSchema,
  UpdateTaskPackStatusRequestSchema
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import { canManageMembers } from '../workspaces/workspaces.policy.js';
import { requireWorkspaceMembership } from '../workspaces/workspaces.routes.js';
import type { TaskPackService } from './task-packs.service.js';

export interface TaskPackRoutesOptions {
  db: AppDb;
  taskPackService: TaskPackService;
  requireAuth: (request: FastifyRequest) => Promise<void>;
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
};
