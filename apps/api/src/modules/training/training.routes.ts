import crypto from 'node:crypto';
import {
  AttachModelSignatureRequestSchema,
  CreateEvaluationProtocolRequestSchema,
  CreateTrainingJobRequestSchema,
  ErrorEnvelopeSchema,
  ModelCardSchema,
  ModelEvaluationProtocolSchema,
  ModelQualificationReportSchema,
  RegisterSigningKeyRequestSchema,
  RunIndependentQualificationRequestSchema,
  TrainedModelDetailResponseSchema,
  TrainedModelSummarySchema,
  TrainingJobDetailResponseSchema,
  TrainingJobSchema,
  TrustedSigningKeySchema,
  WorkerClaimTrainingJobRequestSchema,
  WorkerClaimTrainingJobResponseSchema,
  WorkerCompleteTrainingJobRequestSchema,
  WorkerFailTrainingJobRequestSchema,
  WorkerTrainingHeartbeatRequestSchema,
  type WorkspaceRole
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import { memberships, projects } from '../../db/schema.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import { canCreateProject } from '../workspaces/workspaces.policy.js';
import { normalizeRole } from '../workspaces/workspaces.routes.js';
import type { TrainingService } from './training.service.js';

export interface TrainingRoutesOptions {
  db: AppDb;
  trainingService: TrainingService;
  requireAuth: (request: FastifyRequest) => Promise<void>;
  workerAuthToken: string;
}

async function requireProjectAccess(
  db: AppDb,
  projectId: string,
  userId: string
): Promise<{ project: typeof projects.$inferSelect; role: WorkspaceRole }> {
  const rows = await db
    .select({ project: projects, role: memberships.role })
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
  if (!rows[0]) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Project not found');
  }
  return { project: rows[0].project, role: normalizeRole(rows[0].role) };
}

async function getMemberWorkspaceIds(
  db: AppDb,
  userId: string,
  opts?: { adminOnly?: boolean }
): Promise<Set<string>> {
  const rows = await db
    .select({ workspaceId: memberships.workspaceId, role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.status, 'active')));
  const allowed = new Set<string>();
  for (const r of rows) {
    const role = normalizeRole(r.role);
    if (opts?.adminOnly) {
      if (role === 'owner' || role === 'admin') allowed.add(r.workspaceId);
    } else {
      allowed.add(r.workspaceId);
    }
  }
  return allowed;
}

function assertWorkerAuth(request: FastifyRequest, expectedToken: string): void {
  const provided = request.headers['x-worker-token'];
  if (typeof provided !== 'string' || !provided) {
    throw new AppError(401, 'UNAUTHORIZED_WORKER', 'Missing worker authentication token');
  }
  const a = Buffer.from(provided);
  const b = Buffer.from(expectedToken);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new AppError(401, 'UNAUTHORIZED_WORKER', 'Invalid worker authentication token');
  }
}

export const trainingRoutes: FastifyPluginAsync<TrainingRoutesOptions> = async (fastify, opts) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.get(
    '/api/v1/projects/:projectId/training-jobs',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        response: {
          200: Type.Object({ jobs: Type.Array(TrainingJobSchema) }),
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
      return {
        jobs: await opts.trainingService.listProjectTrainingJobs(project.workspaceId, project.id)
      };
    }
  );

  app.post(
    '/api/v1/projects/:projectId/training-jobs',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        body: CreateTrainingJobRequestSchema,
        response: {
          201: TrainingJobSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          429: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { project, role } = await requireProjectAccess(
        opts.db,
        request.params.projectId,
        auth.user.id
      );
      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot submit training jobs');
      }
      const created = await opts.trainingService.submitTrainingJob(
        project.workspaceId,
        project.id,
        request.body,
        auth.user.id,
        role === 'owner' || role === 'admin'
      );
      reply.code(201);
      return created;
    }
  );

  app.get(
    '/api/v1/training-jobs/:jobId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        response: {
          200: TrainingJobDetailResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const ws = await getMemberWorkspaceIds(opts.db, auth.user.id);
      return opts.trainingService.getTrainingJobDetail(request.params.jobId, ws);
    }
  );

  app.post(
    '/api/v1/training-jobs/:jobId/run-local',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        response: {
          200: TrainingJobDetailResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const membershipsRows = await opts.db
        .select({ workspaceId: memberships.workspaceId, role: memberships.role })
        .from(memberships)
        .where(and(eq(memberships.userId, auth.user.id), eq(memberships.status, 'active')));
      const writableWs = new Set<string>();
      for (const m of membershipsRows) {
        if (canCreateProject(normalizeRole(m.role))) writableWs.add(m.workspaceId);
      }
      if (membershipsRows.length > 0 && writableWs.size === 0) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot execute training jobs');
      }
      return opts.trainingService.runTrainingJobLocally(request.params.jobId, writableWs);
    }
  );

  app.post(
    '/api/v1/training-jobs/:jobId/cancel',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        response: {
          200: TrainingJobSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const membershipsRows = await opts.db
        .select({ workspaceId: memberships.workspaceId, role: memberships.role })
        .from(memberships)
        .where(and(eq(memberships.userId, auth.user.id), eq(memberships.status, 'active')));
      const writableWs = new Set<string>();
      for (const m of membershipsRows) {
        if (canCreateProject(normalizeRole(m.role))) writableWs.add(m.workspaceId);
      }
      if (membershipsRows.length > 0 && writableWs.size === 0) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot cancel training jobs');
      }
      return opts.trainingService.cancelTrainingJob(request.params.jobId, writableWs, auth.user.id);
    }
  );

  app.post(
    '/api/v1/training-jobs/:jobId/resume',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        response: {
          201: TrainingJobSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const membershipsRows = await opts.db
        .select({ workspaceId: memberships.workspaceId, role: memberships.role })
        .from(memberships)
        .where(and(eq(memberships.userId, auth.user.id), eq(memberships.status, 'active')));
      const writableWs = new Set<string>();
      let isAdminOrOwner = false;
      for (const m of membershipsRows) {
        const normalized = normalizeRole(m.role);
        if (canCreateProject(normalized)) {
          writableWs.add(m.workspaceId);
          if (normalized === 'owner' || normalized === 'admin') {
            isAdminOrOwner = true;
          }
        }
      }
      if (membershipsRows.length > 0 && writableWs.size === 0) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot resume training jobs');
      }
      const created = await opts.trainingService.resumeTrainingJob(
        request.params.jobId,
        writableWs,
        auth.user.id,
        isAdminOrOwner
      );
      reply.code(201);
      return created;
    }
  );

  app.get(
    '/api/v1/trained-models',
    {
      preHandler: opts.requireAuth,
      schema: {
        querystring: Type.Object({ include_builtin: Type.Optional(Type.Boolean()) }),
        response: {
          200: Type.Object({ models: Type.Array(TrainedModelSummarySchema) }),
          401: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const ws = await getMemberWorkspaceIds(opts.db, auth.user.id);
      return {
        models: await opts.trainingService.listTrainedModels({
          workspaceIds: ws,
          includeBuiltin: request.query.include_builtin
        })
      };
    }
  );

  app.get(
    '/api/v1/trained-models/:modelId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ modelId: Type.String({ minLength: 1 }) }),
        response: {
          200: TrainedModelDetailResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const ws = await getMemberWorkspaceIds(opts.db, auth.user.id);
      return opts.trainingService.getTrainedModelDetail(request.params.modelId, ws);
    }
  );

  app.get(
    '/api/v1/workspaces/:workspaceId/evaluation-protocols',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ workspaceId: Type.String({ minLength: 1 }) }),
        response: {
          200: Type.Object({ protocols: Type.Array(ModelEvaluationProtocolSchema) }),
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const ws = await getMemberWorkspaceIds(opts.db, auth.user.id);
      if (!ws.has(request.params.workspaceId)) {
        throw new AppError(403, 'FORBIDDEN', 'Workspace access required');
      }
      return {
        protocols: await opts.trainingService.listEvaluationProtocols(
          new Set([request.params.workspaceId])
        )
      };
    }
  );

  app.post(
    '/api/v1/workspaces/:workspaceId/evaluation-protocols',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ workspaceId: Type.String({ minLength: 1 }) }),
        body: CreateEvaluationProtocolRequestSchema,
        response: {
          201: ModelEvaluationProtocolSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const writableRows = await opts.db
        .select({ workspaceId: memberships.workspaceId, role: memberships.role })
        .from(memberships)
        .where(
          and(
            eq(memberships.userId, auth.user.id),
            eq(memberships.workspaceId, request.params.workspaceId),
            eq(memberships.status, 'active')
          )
        )
        .limit(1);
      const member = writableRows[0];
      if (!member || !canCreateProject(normalizeRole(member.role))) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Viewers cannot declare evaluation qualification protocols'
        );
      }
      const created = await opts.trainingService.createEvaluationProtocol(
        request.params.workspaceId,
        request.body,
        auth.user.id
      );
      reply.code(201);
      return created;
    }
  );

  app.post(
    '/api/v1/trained-models/:modelId/qualify',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ modelId: Type.String({ minLength: 1 }) }),
        body: RunIndependentQualificationRequestSchema,
        response: {
          200: ModelQualificationReportSchema,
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
      const writableWs = new Set<string>();
      const rows = await opts.db
        .select({ workspaceId: memberships.workspaceId, role: memberships.role })
        .from(memberships)
        .where(and(eq(memberships.userId, auth.user.id), eq(memberships.status, 'active')));
      for (const r of rows) {
        if (canCreateProject(normalizeRole(r.role))) writableWs.add(r.workspaceId);
      }
      if (writableWs.size === 0) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Viewers cannot execute independent model qualification'
        );
      }
      return opts.trainingService.runIndependentQualification(
        request.params.modelId,
        writableWs,
        request.body,
        auth.user.id
      );
    }
  );

  app.get(
    '/api/v1/trained-models/:modelId/model-card',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ modelId: Type.String({ minLength: 1 }) }),
        response: {
          200: ModelCardSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const ws = await getMemberWorkspaceIds(opts.db, auth.user.id);
      return opts.trainingService.getModelCard(request.params.modelId, ws);
    }
  );

  app.get(
    '/api/v1/trained-models/:modelId/qualification-reports',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ modelId: Type.String({ minLength: 1 }) }),
        response: {
          200: Type.Object({ reports: Type.Array(ModelQualificationReportSchema) }),
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const ws = await getMemberWorkspaceIds(opts.db, auth.user.id);
      return {
        reports: await opts.trainingService.listModelQualificationReports(
          request.params.modelId,
          ws
        )
      };
    }
  );

  app.get(
    '/api/v1/signing-keys',
    {
      preHandler: opts.requireAuth,
      schema: {
        response: {
          200: Type.Object({ keys: Type.Array(TrustedSigningKeySchema) }),
          401: ErrorEnvelopeSchema
        }
      }
    },
    async () => {
      return { keys: await opts.trainingService.listSigningKeys() };
    }
  );

  app.post(
    '/api/v1/signing-keys',
    {
      preHandler: opts.requireAuth,
      schema: {
        body: RegisterSigningKeyRequestSchema,
        response: {
          201: TrustedSigningKeySchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const adminWs = await getMemberWorkspaceIds(opts.db, auth.user.id, { adminOnly: true });
      if (adminWs.size === 0) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only workspace owners/admins can register signing keys'
        );
      }
      const created = await opts.trainingService.registerSigningKey(request.body, auth.user.id);
      reply.code(201);
      return created;
    }
  );

  app.post(
    '/api/v1/signing-keys/:keyId/revoke',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ keyId: Type.String({ minLength: 1 }) }),
        response: {
          200: TrustedSigningKeySchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const adminWs = await getMemberWorkspaceIds(opts.db, auth.user.id, { adminOnly: true });
      if (adminWs.size === 0) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only workspace owners/admins can revoke signing keys'
        );
      }
      return opts.trainingService.revokeSigningKey(request.params.keyId);
    }
  );

  app.post(
    '/api/v1/trained-models/:modelId/signature',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ modelId: Type.String({ minLength: 1 }) }),
        body: AttachModelSignatureRequestSchema,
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
      const adminWs = await getMemberWorkspaceIds(opts.db, auth.user.id, { adminOnly: true });
      if (adminWs.size === 0) {
        throw new AppError(403, 'FORBIDDEN', 'Only workspace owners/admins can sign model weights');
      }
      return opts.trainingService.attachModelSignature(request.params.modelId, request.body);
    }
  );

  // Worker training endpoints sharing runtime_resource_slots (heavy_compute_slot_0)
  app.post(
    '/api/v1/worker/training-jobs/claim',
    {
      schema: {
        body: WorkerClaimTrainingJobRequestSchema,
        response: {
          200: WorkerClaimTrainingJobResponseSchema,
          204: Type.Null(),
          401: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      assertWorkerAuth(request, opts.workerAuthToken);
      const claimed = await opts.trainingService.claimNextTrainingJob(
        request.body.worker_id,
        request.body.lease_seconds ?? 120
      );
      if (!claimed) {
        reply.code(204);
        return null;
      }
      return claimed;
    }
  );

  app.post(
    '/api/v1/worker/training-jobs/:jobId/heartbeat',
    {
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        body: WorkerTrainingHeartbeatRequestSchema,
        response: {
          200: Type.Object({
            lease_expires_at: Type.String({ format: 'date-time' }),
            cancel_requested: Type.Boolean()
          }),
          401: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      assertWorkerAuth(request, opts.workerAuthToken);
      return opts.trainingService.heartbeatTrainingJob(
        request.params.jobId,
        request.body.worker_id,
        request.body.lease_token,
        {
          progressStage: request.body.progress_stage,
          progressPercent: request.body.progress_percent,
          leaseSeconds: request.body.lease_seconds
        }
      );
    }
  );

  app.post(
    '/api/v1/worker/training-jobs/:jobId/complete',
    {
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        body: WorkerCompleteTrainingJobRequestSchema,
        response: {
          200: TrainingJobDetailResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      assertWorkerAuth(request, opts.workerAuthToken);
      return opts.trainingService.completeTrainingJob(request.params.jobId, request.body);
    }
  );

  app.post(
    '/api/v1/worker/training-jobs/:jobId/fail',
    {
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        body: WorkerFailTrainingJobRequestSchema,
        response: {
          200: TrainingJobSchema,
          401: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      assertWorkerAuth(request, opts.workerAuthToken);
      return opts.trainingService.failOrCancelTrainingJob(request.params.jobId, request.body);
    }
  );
};
