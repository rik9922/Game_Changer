import {
  AnalysisJobSchema,
  AnalysisResultSchema,
  CreateModelDeploymentRequestSchema,
  EndToEndLineageResponseSchema,
  ErrorEnvelopeSchema,
  ModelDeploymentEventSchema,
  ModelDeploymentSchema,
  ModelLifecycleDecisionRequestSchema,
  RollbackDeploymentRequestSchema,
  TrainedModelSummarySchema
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import { memberships } from '../../db/schema.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import { canCreateProject } from '../workspaces/workspaces.policy.js';
import { normalizeRole } from '../workspaces/workspaces.routes.js';
import type { DeploymentsService } from './deployments.service.js';

export interface DeploymentsRoutesOptions {
  db: AppDb;
  deploymentsService: DeploymentsService;
  requireAuth: (request: FastifyRequest) => Promise<void>;
}

async function getMemberWorkspaces(
  db: AppDb,
  userId: string,
  opts?: { adminOnly?: boolean; writableOnly?: boolean }
): Promise<Set<string>> {
  const rows = await db
    .select({ workspaceId: memberships.workspaceId, role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.status, 'active')));
  const set = new Set<string>();
  for (const r of rows) {
    const role = normalizeRole(r.role);
    if (opts?.adminOnly) {
      if (role === 'owner' || role === 'admin') set.add(r.workspaceId);
    } else if (opts?.writableOnly) {
      if (canCreateProject(role)) set.add(r.workspaceId);
    } else {
      set.add(r.workspaceId);
    }
  }
  return set;
}

export const deploymentsRoutes: FastifyPluginAsync<DeploymentsRoutesOptions> = async (
  fastify,
  opts
) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.post(
    '/api/v1/trained-models/:modelId/lifecycle',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ modelId: Type.String({ minLength: 1 }) }),
        body: ModelLifecycleDecisionRequestSchema,
        response: {
          200: TrainedModelSummarySchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const adminWs = await getMemberWorkspaces(opts.db, auth.user.id, { adminOnly: true });
      if (adminWs.size === 0) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only workspace owners or admins can approve, reject, or deprecate models'
        );
      }
      return opts.deploymentsService.transitionModelLifecycle(
        request.params.modelId,
        adminWs,
        request.body,
        auth.user.id
      );
    }
  );

  app.get(
    '/api/v1/model-deployments',
    {
      preHandler: opts.requireAuth,
      schema: {
        response: {
          200: Type.Object({
            deployments: Type.Array(ModelDeploymentSchema),
            events: Type.Array(ModelDeploymentEventSchema)
          }),
          401: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const ws = await getMemberWorkspaces(opts.db, auth.user.id);
      return opts.deploymentsService.listDeployments(ws);
    }
  );

  app.post(
    '/api/v1/model-deployments',
    {
      preHandler: opts.requireAuth,
      schema: {
        body: CreateModelDeploymentRequestSchema,
        response: {
          201: Type.Object({
            deployment: ModelDeploymentSchema,
            model: TrainedModelSummarySchema
          }),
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
      const adminWs = await getMemberWorkspaces(opts.db, auth.user.id, { adminOnly: true });
      if (adminWs.size === 0) {
        throw new AppError(403, 'FORBIDDEN', 'Only workspace owners or admins can deploy models');
      }
      const created = await opts.deploymentsService.deployModelToTaskPack(
        request.body,
        adminWs,
        auth.user.id
      );
      reply.code(201);
      return created;
    }
  );

  app.post(
    '/api/v1/model-deployments/:deploymentId/rollback',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ deploymentId: Type.String({ minLength: 1 }) }),
        body: RollbackDeploymentRequestSchema,
        response: {
          200: Type.Object({
            deployment: ModelDeploymentSchema,
            rolled_back_deployment: ModelDeploymentSchema
          }),
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const adminWs = await getMemberWorkspaces(opts.db, auth.user.id, { adminOnly: true });
      if (adminWs.size === 0) {
        throw new AppError(403, 'FORBIDDEN', 'Only workspace owners or admins can rollback models');
      }
      return opts.deploymentsService.rollbackDeployment(
        request.params.deploymentId,
        adminWs,
        request.body,
        auth.user.id
      );
    }
  );

  app.post(
    '/api/v1/analysis-jobs/:jobId/run-deployed',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        response: {
          200: Type.Object({
            job: AnalysisJobSchema,
            result: AnalysisResultSchema,
            deployment: ModelDeploymentSchema
          }),
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const writableWs = await getMemberWorkspaces(opts.db, auth.user.id, { writableOnly: true });
      if (writableWs.size === 0) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot execute deployed model inference');
      }
      return opts.deploymentsService.runDeployedInferenceForJob(request.params.jobId, writableWs);
    }
  );

  app.get(
    '/api/v1/results/:resultId/lineage',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ resultId: Type.String({ minLength: 1 }) }),
        response: {
          200: EndToEndLineageResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const ws = await getMemberWorkspaces(opts.db, auth.user.id);
      return opts.deploymentsService.getResultLineage(request.params.resultId, ws);
    }
  );
};
