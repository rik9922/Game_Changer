import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import {
  AnalysisJobListResponseSchema,
  AnalysisJobSchema,
  AnalysisResultSchema,
  CreateAnalysisJobRequestSchema,
  ErrorEnvelopeSchema,
  JobEventListResponseSchema,
  ReclaimJobsResponseSchema,
  WorkerClaimJobRequestSchema,
  WorkerClaimJobResponseSchema,
  WorkerCompleteJobRequestSchema,
  WorkerFailJobRequestSchema,
  WorkerHeartbeatRequestSchema,
  WorkerHeartbeatResponseSchema,
  type WorkspaceRole
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import {
  analysisJobs,
  analysisResults,
  jobInputs,
  mediaAssets,
  memberships,
  projects
} from '../../db/schema.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import type { DeploymentsService } from '../deployments/deployments.service.js';
import type { TaskPackService } from '../task-packs/task-packs.service.js';
import { canCreateProject } from '../workspaces/workspaces.policy.js';
import { normalizeRole } from '../workspaces/workspaces.routes.js';
import { type JobOrchestrationService, serializeAnalysisResult } from './jobs.service.js';

export interface JobsRoutesOptions {
  db: AppDb;
  mediaStorage: MediaStorageAdapter;
  jobService: JobOrchestrationService;
  deploymentsService?: DeploymentsService;
  taskPackService?: TaskPackService;
  requireAuth: (request: FastifyRequest) => Promise<void>;
  workerAuthToken: string;
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

async function requireProjectMembership(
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

async function requireJobMembership(
  db: AppDb,
  jobId: string,
  userId: string
): Promise<{ job: typeof analysisJobs.$inferSelect; role: WorkspaceRole }> {
  const rows = await db
    .select({
      job: analysisJobs,
      role: memberships.role
    })
    .from(analysisJobs)
    .innerJoin(
      memberships,
      and(
        eq(memberships.workspaceId, analysisJobs.workspaceId),
        eq(memberships.userId, userId),
        eq(memberships.status, 'active')
      )
    )
    .where(eq(analysisJobs.id, jobId))
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis job not found');
  }
  return { job: row.job, role: normalizeRole(row.role) };
}

export const jobsRoutes: FastifyPluginAsync<JobsRoutesOptions> = async (fastify, opts) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  const requireWorkerAuth = async (request: FastifyRequest): Promise<void> => {
    const header = request.headers['x-worker-token'];
    const token = typeof header === 'string' ? header.trim() : '';
    if (!token || !safeEqualString(token, opts.workerAuthToken)) {
      throw new AppError(401, 'WORKER_UNAUTHORIZED', 'Valid x-worker-token is required');
    }
  };

  // Operator API routes
  app.post(
    '/api/v1/projects/:projectId/analysis-jobs',
    {
      preHandler: opts.requireAuth,
      config: {
        rateLimit: { max: 60, timeWindow: '1 minute' }
      },
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        body: CreateAnalysisJobRequestSchema,
        response: {
          200: AnalysisJobSchema,
          201: AnalysisJobSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema,
          429: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { project, role } = await requireProjectMembership(
        opts.db,
        request.params.projectId,
        auth.user.id
      );

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot submit analysis jobs');
      }

      const { job, deduplicated } = await opts.jobService.createJob({
        workspaceId: project.workspaceId,
        projectId: project.id,
        requestedBy: auth.user.id,
        body: request.body
      });

      reply.code(deduplicated ? 200 : 201);
      return job;
    }
  );

  app.get(
    '/api/v1/projects/:projectId/analysis-jobs',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        response: {
          200: AnalysisJobListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { project } = await requireProjectMembership(
        opts.db,
        request.params.projectId,
        auth.user.id
      );
      const jobs = await opts.jobService.listProjectJobs(project.id);
      return { jobs };
    }
  );

  app.get(
    '/api/v1/analysis-jobs/:jobId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        response: {
          200: AnalysisJobSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { job: row } = await requireJobMembership(opts.db, request.params.jobId, auth.user.id);
      const hydrated = await opts.jobService.getJobById(row.id);
      if (!hydrated) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis job not found');
      }
      return hydrated;
    }
  );

  app.get(
    '/api/v1/analysis-jobs/:jobId/events',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        response: {
          200: JobEventListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { job } = await requireJobMembership(opts.db, request.params.jobId, auth.user.id);
      const events = await opts.jobService.listJobEvents(job.id);
      return { events };
    }
  );

  app.post(
    '/api/v1/analysis-jobs/:jobId/cancel',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        response: {
          200: AnalysisJobSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { job, role } = await requireJobMembership(opts.db, request.params.jobId, auth.user.id);
      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot cancel analysis jobs');
      }
      return opts.jobService.cancelJob(job.id, auth.user.id);
    }
  );

  app.post(
    '/api/v1/analysis-jobs/:jobId/retry',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        response: {
          200: AnalysisJobSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          429: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { job, role } = await requireJobMembership(opts.db, request.params.jobId, auth.user.id);
      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot retry analysis jobs');
      }
      return opts.jobService.retryJob(job.id, auth.user.id);
    }
  );

  app.get(
    '/api/v1/analysis-results/:resultId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ resultId: Type.String({ minLength: 1 }) }),
        response: {
          200: AnalysisResultSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const rows = await opts.db
        .select({ result: analysisResults })
        .from(analysisResults)
        .innerJoin(
          memberships,
          and(
            eq(memberships.workspaceId, analysisResults.workspaceId),
            eq(memberships.userId, auth.user.id),
            eq(memberships.status, 'active')
          )
        )
        .where(eq(analysisResults.id, request.params.resultId))
        .limit(1);

      const row = rows[0];
      if (!row) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis result not found');
      }
      return serializeAnalysisResult(row.result);
    }
  );

  // Worker Lease & Execution Protocol routes
  app.post(
    '/api/v1/worker/jobs/claim',
    {
      preHandler: requireWorkerAuth,
      schema: {
        body: WorkerClaimJobRequestSchema,
        response: {
          200: WorkerClaimJobResponseSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const workerId = request.body.worker_id.trim();
      const claim = await opts.jobService.claimNextJob(workerId, request.body.lease_seconds ?? 60);
      if (!claim) {
        return { claim: null };
      }

      const taskPackSpec = opts.taskPackService
        ? await opts.taskPackService.resolveWorkerExecutionSpec(
            claim.job.task_pack_version_id ?? null
          )
        : null;

      if (!opts.deploymentsService || !claim.job.task_pack_version_id) {
        return { claim: { ...claim, deployed_model: null, task_pack_spec: taskPackSpec } };
      }

      try {
        const resolved = await opts.deploymentsService.resolveAndVerifyActiveDeployment(
          claim.job.workspace_id,
          claim.job.task_pack_version_id
        );
        return {
          claim: {
            ...claim,
            deployed_model: resolved ? resolved.spec : null,
            task_pack_spec: taskPackSpec
          }
        };
      } catch (err) {
        await opts.jobService
          .failJob(claim.job.id, {
            workerId,
            leaseToken: claim.lease_token,
            errorCode: err instanceof AppError ? err.code : 'DEPLOYED_MODEL_VERIFICATION_FAILED',
            errorMessage:
              err instanceof Error
                ? err.message
                : 'Active deployed model failed verification before worker execution',
            retryable: false
          })
          .catch(() => undefined);
        return { claim: null };
      }
    }
  );

  app.post(
    '/api/v1/worker/jobs/:jobId/heartbeat',
    {
      preHandler: requireWorkerAuth,
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        body: WorkerHeartbeatRequestSchema,
        response: {
          200: WorkerHeartbeatResponseSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      return opts.jobService.heartbeatJob(
        request.params.jobId,
        request.body.worker_id.trim(),
        request.body.lease_token.trim(),
        {
          leaseSeconds: request.body.lease_seconds,
          progressStage: request.body.progress_stage,
          progressPercent: request.body.progress_percent
        }
      );
    }
  );

  app.post(
    '/api/v1/worker/jobs/:jobId/complete',
    {
      preHandler: requireWorkerAuth,
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        body: WorkerCompleteJobRequestSchema,
        response: {
          200: Type.Object({
            job: AnalysisJobSchema,
            result: AnalysisResultSchema
          }),
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      return opts.jobService.completeJob(request.params.jobId, request.body);
    }
  );

  app.post(
    '/api/v1/worker/jobs/:jobId/fail',
    {
      preHandler: requireWorkerAuth,
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) }),
        body: WorkerFailJobRequestSchema,
        response: {
          200: AnalysisJobSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      return opts.jobService.failJob(request.params.jobId, {
        workerId: request.body.worker_id.trim(),
        leaseToken: request.body.lease_token.trim(),
        errorCode: request.body.error_code.trim(),
        errorMessage: request.body.error_message.trim(),
        retryable: request.body.retryable ?? false
      });
    }
  );

  app.post(
    '/api/v1/worker/jobs/reclaim',
    {
      preHandler: requireWorkerAuth,
      schema: {
        response: {
          200: ReclaimJobsResponseSchema,
          401: ErrorEnvelopeSchema
        }
      }
    },
    async () => {
      return opts.jobService.reclaimExpiredAndPromoteDue();
    }
  );

  app.get(
    '/api/v1/worker/jobs/:jobId/assets/:assetId/content',
    {
      preHandler: requireWorkerAuth,
      schema: {
        params: Type.Object({
          jobId: Type.String({ minLength: 1 }),
          assetId: Type.String({ minLength: 1 })
        })
      }
    },
    async (request, reply) => {
      const workerIdHeader = request.headers['x-worker-id'];
      const leaseTokenHeader = request.headers['x-lease-token'];
      const workerId = typeof workerIdHeader === 'string' ? workerIdHeader.trim() : '';
      const leaseToken = typeof leaseTokenHeader === 'string' ? leaseTokenHeader.trim() : '';

      if (!workerId || !leaseToken) {
        throw new AppError(
          401,
          'WORKER_UNAUTHORIZED',
          'x-worker-id and x-lease-token headers are required'
        );
      }

      const jobRows = await opts.db
        .select()
        .from(analysisJobs)
        .where(eq(analysisJobs.id, request.params.jobId))
        .limit(1);
      const job = jobRows[0];
      if (!job) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis job not found');
      }

      if (job.state === 'cancelled' || job.cancelRequestedAt !== null) {
        throw new AppError(409, 'JOB_CANCELLED', 'Job was cancelled');
      }

      const nowMs = Date.now();
      if (
        (job.state !== 'leased' && job.state !== 'running') ||
        job.workerId !== workerId ||
        job.leaseToken !== leaseToken ||
        (job.leaseExpiresAt && job.leaseExpiresAt.getTime() <= nowMs)
      ) {
        throw new AppError(409, 'LEASE_LOST', 'Worker does not hold an active lease for this job');
      }

      const assetRows = await opts.db
        .select({ asset: mediaAssets })
        .from(jobInputs)
        .innerJoin(mediaAssets, eq(mediaAssets.id, jobInputs.mediaAssetId))
        .where(
          and(
            eq(jobInputs.jobId, job.id),
            eq(jobInputs.mediaAssetId, request.params.assetId),
            eq(mediaAssets.workspaceId, job.workspaceId),
            eq(mediaAssets.state, 'ready')
          )
        )
        .limit(1);

      const asset = assetRows[0]?.asset;
      if (!asset) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Authorized job input asset not found');
      }

      if (!(await opts.mediaStorage.exists(asset.storageKey))) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Media asset bytes missing from storage');
      }

      reply.header('Content-Type', asset.mimeType);
      reply.header('Content-Length', String(asset.byteSize));
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('X-Asset-Sha256', asset.sha256);
      reply.header('X-Asset-Byte-Size', String(asset.byteSize));
      return reply.send(opts.mediaStorage.createReadStream(asset.storageKey));
    }
  );

  app.get(
    '/api/v1/worker/jobs/:jobId/model-weights',
    {
      preHandler: requireWorkerAuth,
      schema: {
        params: Type.Object({ jobId: Type.String({ minLength: 1 }) })
      }
    },
    async (request, reply) => {
      const workerIdHeader = request.headers['x-worker-id'];
      const leaseTokenHeader = request.headers['x-lease-token'];
      const workerId = typeof workerIdHeader === 'string' ? workerIdHeader.trim() : '';
      const leaseToken = typeof leaseTokenHeader === 'string' ? leaseTokenHeader.trim() : '';

      if (!workerId || !leaseToken) {
        throw new AppError(
          401,
          'WORKER_UNAUTHORIZED',
          'x-worker-id and x-lease-token headers are required'
        );
      }

      const jobRows = await opts.db
        .select()
        .from(analysisJobs)
        .where(eq(analysisJobs.id, request.params.jobId))
        .limit(1);
      const job = jobRows[0];
      if (!job) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis job not found');
      }
      if (job.state === 'cancelled' || job.cancelRequestedAt !== null) {
        throw new AppError(409, 'JOB_CANCELLED', 'Job was cancelled');
      }

      const nowMs = Date.now();
      if (
        (job.state !== 'leased' && job.state !== 'running') ||
        job.workerId !== workerId ||
        job.leaseToken !== leaseToken ||
        (job.leaseExpiresAt && job.leaseExpiresAt.getTime() <= nowMs)
      ) {
        throw new AppError(409, 'LEASE_LOST', 'Worker does not hold an active lease for this job');
      }

      if (!opts.deploymentsService || !job.taskPackVersionId) {
        throw new AppError(409, 'NO_ACTIVE_DEPLOYMENT', 'No active deployment bound to this job');
      }
      const resolved = await opts.deploymentsService.resolveAndVerifyActiveDeployment(
        job.workspaceId,
        job.taskPackVersionId
      );
      if (!resolved || !resolved.modelRow.storageKey) {
        throw new AppError(409, 'NO_ACTIVE_DEPLOYMENT', 'No active deployed weights found');
      }
      if (!(await opts.mediaStorage.exists(resolved.modelRow.storageKey))) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Deployed model weights missing on disk');
      }

      const weightsStat = await fs.stat(
        opts.mediaStorage.resolveAbsolutePath(resolved.modelRow.storageKey)
      );
      const isOnnxWeights = resolved.modelRow.storageKey.toLowerCase().endsWith('.onnx');
      reply.header(
        'Content-Type',
        isOnnxWeights ? 'application/octet-stream' : 'application/json; charset=utf-8'
      );
      reply.header('Content-Length', String(weightsStat.size));
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('X-Model-Sha256', resolved.deploymentRow.modelSha256);
      reply.header('X-Model-Byte-Size', String(weightsStat.size));
      return reply.send(opts.mediaStorage.createReadStream(resolved.modelRow.storageKey));
    }
  );

  app.get(
    '/api/v1/worker/jobs/:jobId/model-artifacts/:modelArtifactId/weights',
    {
      preHandler: requireWorkerAuth,
      schema: {
        params: Type.Object({
          jobId: Type.String({ minLength: 1 }),
          modelArtifactId: Type.String({ minLength: 1 })
        })
      }
    },
    async (request, reply) => {
      const workerIdHeader = request.headers['x-worker-id'];
      const leaseTokenHeader = request.headers['x-lease-token'];
      const workerId = typeof workerIdHeader === 'string' ? workerIdHeader.trim() : '';
      const leaseToken = typeof leaseTokenHeader === 'string' ? leaseTokenHeader.trim() : '';

      if (!workerId || !leaseToken) {
        throw new AppError(
          401,
          'WORKER_UNAUTHORIZED',
          'x-worker-id and x-lease-token headers are required'
        );
      }

      const jobRows = await opts.db
        .select()
        .from(analysisJobs)
        .where(eq(analysisJobs.id, request.params.jobId))
        .limit(1);
      const job = jobRows[0];
      if (!job) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis job not found');
      }
      if (job.state === 'cancelled' || job.cancelRequestedAt !== null) {
        throw new AppError(409, 'JOB_CANCELLED', 'Job was cancelled');
      }

      const nowMs = Date.now();
      if (
        (job.state !== 'leased' && job.state !== 'running') ||
        job.workerId !== workerId ||
        job.leaseToken !== leaseToken ||
        (job.leaseExpiresAt && job.leaseExpiresAt.getTime() <= nowMs)
      ) {
        throw new AppError(409, 'LEASE_LOST', 'Worker does not hold an active lease for this job');
      }

      if (!opts.taskPackService || !job.taskPackVersionId) {
        throw new AppError(409, 'TASK_PACK_NOT_FOUND', 'Job is not bound to a Task Pack version');
      }

      const art = await opts.taskPackService.resolveTaskPackModelArtifactForJob(
        job.taskPackVersionId,
        request.params.modelArtifactId
      );
      if (!art.storageKey || !(await opts.mediaStorage.exists(art.storageKey))) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Task Pack model weights missing on disk');
      }

      const artStat = await fs.stat(opts.mediaStorage.resolveAbsolutePath(art.storageKey));
      reply.header('Content-Type', 'application/octet-stream');
      reply.header('Content-Length', String(artStat.size));
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('X-Model-Sha256', art.sha256);
      reply.header('X-Model-Byte-Size', String(artStat.size));
      return reply.send(opts.mediaStorage.createReadStream(art.storageKey));
    }
  );
};
