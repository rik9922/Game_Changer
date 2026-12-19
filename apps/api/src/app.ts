import crypto from 'node:crypto';
import type { Writable } from 'node:stream';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { AppError, buildErrorEnvelope } from './common/errors.js';
import { isOriginAllowedForLocalApp } from './common/origin.js';
import type { AppConfig } from './config/env.js';
import type { AppDb } from './db/client.js';
import { adminRoutes } from './modules/admin/admin.routes.js';
import { createRequireAuth } from './modules/auth/auth.plugin.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { AuthService } from './modules/auth/auth.service.js';
import { calibrationRoutes } from './modules/calibration/calibration.routes.js';
import { CollaborationHub } from './modules/collaboration/collaboration.hub.js';
import { collaborationRoutes } from './modules/collaboration/collaboration.routes.js';
import { datasetsRoutes } from './modules/datasets/datasets.routes.js';
import { DatasetsService } from './modules/datasets/datasets.service.js';
import type { PerceptualHashRunner } from './modules/datasets/perceptual-hash.runner.js';
import { deploymentsRoutes } from './modules/deployments/deployments.routes.js';
import { DeploymentsService } from './modules/deployments/deployments.service.js';
import {
  createRequireDeviceAuth,
  createRequireUserOrDeviceAuth
} from './modules/devices/device-auth.js';
import { devicesRoutes } from './modules/devices/devices.routes.js';
import { TransferEventHub } from './modules/devices/transfer-events.js';
import { healthRoutes } from './modules/health/health.routes.js';
import { correctionsRoutes } from './modules/jobs/corrections.routes.js';
import { jobsRoutes } from './modules/jobs/jobs.routes.js';
import { JobOrchestrationService } from './modules/jobs/jobs.service.js';
import { LiveEventHub } from './modules/live/live-event-hub.js';
import {
  type LiveFrameProcessor,
  PythonLoopbackLiveProcessor
} from './modules/live/live-frame-bridge.js';
import { LiveSessionsService } from './modules/live/live-sessions.service.js';
import { liveRoutes } from './modules/live/live.routes.js';
import { captureSessionRoutes } from './modules/media/capture-sessions.routes.js';
import {
  type DeletionBlockerProvider,
  MediaLifecycleService
} from './modules/media/media-lifecycle.service.js';
import type { MediaProbeRunner } from './modules/media/media-probe.runner.js';
import { mediaRoutes } from './modules/media/media.routes.js';
import { UploadConcurrencyLimiter } from './modules/media/upload-concurrency.js';
import { projectRoutes } from './modules/projects/projects.routes.js';
import type { QualityRestorationRunner } from './modules/quality/quality-restoration.runner.js';
import { qualityRoutes } from './modules/quality/quality.routes.js';
import { QualityService } from './modules/quality/quality.service.js';
import { reviewsExportsRoutes } from './modules/reviews/reviews-exports.routes.js';
import { ResourceSlotsService } from './modules/runtime/resource-slots.service.js';
import { taskPackRoutes } from './modules/task-packs/task-packs.routes.js';
import { TaskPackService } from './modules/task-packs/task-packs.service.js';
import { trainingRoutes } from './modules/training/training.routes.js';
import type { TrainingEngineRunner } from './modules/training/training.runner.js';
import { TrainingService } from './modules/training/training.service.js';
import { workspaceRoutes } from './modules/workspaces/workspaces.routes.js';
import { LocalTraceSink } from './runtime/trace-sink.js';
import type { MediaStorageAdapter } from './storage/media-storage.js';

export interface BuildAppDeps {
  config: AppConfig;
  db: AppDb;
  pool: Pool;
  mediaStorage: MediaStorageAdapter;
  loggerStream?: Writable;
  maxConcurrentChunkWrites?: number;
  workerAuthToken?: string;
  maxActiveJobsPerWorkspace?: number;
  maxActiveJobsTotal?: number;
  jobRetryBaseDelayMs?: number;
  autoVerifyOnFinalize?: boolean;
  autoProcessDerivativesOnVerify?: boolean;
  softDeleteGraceSeconds?: number;
  deletionBlockerProviders?: DeletionBlockerProvider[];
  mediaProbeRunner?: MediaProbeRunner;
  qualityRestorationRunner?: QualityRestorationRunner;
  perceptualHashRunner?: PerceptualHashRunner;
  trainingRunner?: TrainingEngineRunner;
  requireSignedModelDeployments?: boolean;
  liveFrameProcessor?: LiveFrameProcessor;
  liveHeartbeatTimeoutSeconds?: number;
}

export async function buildApp(deps: BuildAppDeps): Promise<FastifyInstance> {
  const loggerOptions = {
    level: deps.config.logLevel,
    redact: [
      'req.headers.cookie',
      'req.headers["x-csrf-token"]',
      'req.headers["x-worker-token"]',
      'req.headers["x-lease-token"]',
      'req.headers.authorization',
      '*.password',
      '*.passwordHash',
      '*.token',
      '*.device_token',
      '*.pairing_token',
      '*.lease_token',
      '*.stream_token',
      '*.csrfToken',
      '*.sessionSecret',
      '*.databaseUrl'
    ],
    ...(deps.loggerStream ? { stream: deps.loggerStream } : {})
  };

  const traceSink = new LocalTraceSink(deps.config.varRoot);
  const app = Fastify({
    genReqId: () => `req_${crypto.randomUUID()}`,
    logger: deps.config.nodeEnv === 'test' && !deps.loggerStream ? false : loggerOptions
  }).withTypeProvider<TypeBoxTypeProvider>();

  const reqStartById = new WeakMap<object, number>();
  app.addHook('onRequest', async (request) => {
    reqStartById.set(request, performance.now());
  });

  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
    reply.header('x-trace-id', request.id);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('permissions-policy', 'camera=(self), microphone=(), geolocation=()');
    reply.header('cross-origin-resource-policy', 'same-site');
  });

  app.addHook('onResponse', async (request, reply) => {
    const urlPath = request.url.split('?')[0] ?? request.url;
    if (
      urlPath === '/health/live' ||
      urlPath === '/health/ready' ||
      (urlPath === '/api/v1/worker/jobs/claim' && reply.statusCode === 200)
    ) {
      return;
    }
    const startMs = reqStartById.get(request) ?? performance.now();
    const durationMs = Number(Math.max(0, performance.now() - startMs).toFixed(3));
    const jobMatch =
      /(?:analysis-jobs|training-jobs|worker\/jobs)\/((?:job|tjob)_[a-f0-9-]+)/i.exec(urlPath);
    traceSink.recordSpan({
      trace_id: crypto.createHash('sha256').update(request.id).digest('hex').slice(0, 32),
      span_id: crypto.randomBytes(8).toString('hex'),
      parent_span_id: null,
      service: 'api',
      span_name: `${request.method} ${urlPath}`,
      correlation_id: request.id,
      job_id: jobMatch ? jobMatch[1]! : null,
      status: reply.statusCode >= 500 ? 'error' : 'ok',
      duration_ms: durationMs,
      attributes: {
        status_code: reply.statusCode,
        method: request.method
      },
      timestamp: new Date().toISOString()
    });
  });

  await app.register(cookie);
  await app.register(cors, {
    origin: (origin, cb) => {
      if (isOriginAllowedForLocalApp(origin, deps.config.webOrigin)) {
        cb(null, true);
        return;
      }
      cb(null, false);
    },
    credentials: true
  });
  await app.register(rateLimit, {
    global: false
  });
  await app.register(websocket);

  app.addContentTypeParser('application/octet-stream', (_request, payload, done) => {
    done(null, payload);
  });

  app.setErrorHandler((err: FastifyError | AppError | Error, request, reply) => {
    if (err instanceof AppError) {
      reply
        .code(err.statusCode)
        .send(buildErrorEnvelope(err.code, err.message, request.id, err.details));
      return;
    }

    const fastifyErr = err as FastifyError;
    if (fastifyErr.validation) {
      reply
        .code(400)
        .send(buildErrorEnvelope('VALIDATION_ERROR', 'Request validation failed', request.id));
      return;
    }

    if (fastifyErr.statusCode && fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 500) {
      reply
        .code(fastifyErr.statusCode)
        .send(
          buildErrorEnvelope(
            fastifyErr.code || 'BAD_REQUEST',
            fastifyErr.statusCode === 429 ? 'Rate limit exceeded' : 'Invalid request',
            request.id
          )
        );
      return;
    }

    request.log.error({ err: { name: err.name, message: err.message } }, 'Unhandled server error');
    reply.code(500).send(buildErrorEnvelope('INTERNAL_ERROR', 'Internal server error', request.id));
  });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send(buildErrorEnvelope('NOT_FOUND', 'Route not found', request.id));
  });

  const authService = new AuthService(deps.db);
  const requireAuth = createRequireAuth(authService);
  const requireDeviceAuth = createRequireDeviceAuth(deps.db);
  const requireUserOrDeviceAuth = createRequireUserOrDeviceAuth(requireAuth, requireDeviceAuth);
  const transferHub = new TransferEventHub();
  const collabHub = new CollaborationHub();
  const liveHub = new LiveEventHub();
  const liveFrameProcessor = deps.liveFrameProcessor ?? new PythonLoopbackLiveProcessor();
  const concurrencyLimiter = new UploadConcurrencyLimiter(deps.maxConcurrentChunkWrites ?? 4);
  const taskPackService = new TaskPackService(deps.db, undefined, deps.mediaStorage);
  await taskPackService.syncBuiltInPacks();
  const resourceSlots = new ResourceSlotsService(deps.db);
  const mediaLifecycle = new MediaLifecycleService(
    deps.db,
    deps.mediaStorage,
    resourceSlots,
    transferHub,
    {
      mediaProbeRunner: deps.mediaProbeRunner,
      deletionBlockerProviders: deps.deletionBlockerProviders,
      softDeleteGraceSeconds: deps.softDeleteGraceSeconds,
      autoProcessDerivativesOnVerify: deps.autoProcessDerivativesOnVerify
    }
  );
  const liveSessionsService = new LiveSessionsService(
    deps.db,
    deps.mediaStorage,
    mediaLifecycle,
    taskPackService,
    resourceSlots,
    liveHub,
    deps.config.sessionSecret,
    {
      autoVerifyOnFinalize: deps.autoVerifyOnFinalize,
      heartbeatTimeoutSeconds: deps.liveHeartbeatTimeoutSeconds,
      liveFrameProcessor
    }
  );
  mediaLifecycle.registerDeletionBlockerProvider(liveSessionsService.getDeletionBlockerProvider());
  const qualityService = new QualityService(
    deps.db,
    deps.mediaStorage,
    mediaLifecycle,
    resourceSlots,
    deps.qualityRestorationRunner,
    taskPackService
  );
  await qualityService.syncBuiltInProfiles();
  const datasetsService = new DatasetsService(
    deps.db,
    deps.mediaStorage,
    deps.perceptualHashRunner
  );
  for (const provider of datasetsService.getDeletionBlockerProviders()) {
    mediaLifecycle.registerDeletionBlockerProvider(provider);
  }
  mediaLifecycle.registerPurgeExceptionHook(datasetsService.getPurgeExceptionHook());
  const trainingService = new TrainingService(
    deps.db,
    deps.mediaStorage,
    resourceSlots,
    deps.trainingRunner
  );
  const jobService = new JobOrchestrationService(
    deps.db,
    transferHub,
    {
      maxActivePerWorkspace: deps.maxActiveJobsPerWorkspace,
      maxActiveTotal: deps.maxActiveJobsTotal,
      retryBaseDelayMs: deps.jobRetryBaseDelayMs
    },
    taskPackService,
    resourceSlots,
    mediaLifecycle,
    qualityService
  );
  const deploymentsService = new DeploymentsService(
    deps.db,
    deps.mediaStorage,
    trainingService,
    jobService,
    {
      trainingRunner: deps.trainingRunner,
      requireSignedModelDeployments:
        deps.requireSignedModelDeployments ??
        process.env.REQUIRE_SIGNED_MODEL_DEPLOYMENTS === 'true'
    }
  );
  const envWorkerToken = process.env.WORKER_AUTH_TOKEN?.trim();
  const workerAuthToken =
    deps.workerAuthToken ??
    (envWorkerToken && envWorkerToken.length > 0
      ? envWorkerToken
      : crypto
          .createHmac('sha256', deps.config.sessionSecret)
          .update('local-worker-auth-v1')
          .digest('hex'));

  await app.register(healthRoutes, {
    config: deps.config,
    pool: deps.pool,
    db: deps.db,
    traceSink,
    mediaStorage: deps.mediaStorage,
    requireAuth
  });

  await app.register(authRoutes, {
    db: deps.db,
    authService,
    requireAuth,
    isProduction: deps.config.nodeEnv === 'production',
    nodeEnv: deps.config.nodeEnv
  });

  await app.register(workspaceRoutes, {
    db: deps.db,
    requireAuth
  });

  await app.register(projectRoutes, {
    db: deps.db,
    requireAuth
  });

  await app.register(mediaRoutes, {
    db: deps.db,
    mediaStorage: deps.mediaStorage,
    mediaLifecycle,
    resourceSlots,
    requireAuth,
    requireUserOrDeviceAuth,
    transferHub,
    concurrencyLimiter,
    workerAuthToken,
    autoVerifyOnFinalize: deps.autoVerifyOnFinalize
  });

  await app.register(captureSessionRoutes, {
    db: deps.db,
    requireAuth,
    requireUserOrDeviceAuth
  });

  await app.register(devicesRoutes, {
    db: deps.db,
    authService,
    webOrigin: deps.config.webOrigin,
    requireAuth,
    requireDeviceAuth,
    transferHub,
    onDeviceRevoked: async (deviceId) => {
      await liveSessionsService.handleDeviceRevoked(deviceId);
    }
  });

  await app.register(liveRoutes, {
    authService,
    webOrigin: deps.config.webOrigin,
    requireAuth,
    requireUserOrDeviceAuth,
    liveSessionsService
  });

  await app.register(jobsRoutes, {
    db: deps.db,
    mediaStorage: deps.mediaStorage,
    jobService,
    deploymentsService,
    taskPackService,
    requireAuth,
    workerAuthToken
  });

  await app.register(calibrationRoutes, {
    db: deps.db,
    requireAuth,
    qualityService
  });

  await app.register(qualityRoutes, {
    db: deps.db,
    qualityService,
    requireAuth
  });

  await app.register(datasetsRoutes, {
    db: deps.db,
    datasetsService,
    requireAuth
  });

  await app.register(trainingRoutes, {
    db: deps.db,
    trainingService,
    requireAuth,
    workerAuthToken
  });

  await app.register(deploymentsRoutes, {
    db: deps.db,
    deploymentsService,
    requireAuth
  });

  await app.register(taskPackRoutes, {
    db: deps.db,
    taskPackService,
    mediaStorage: deps.mediaStorage,
    requireAuth,
    requireUserOrDeviceAuth
  });

  await app.register(correctionsRoutes, {
    db: deps.db,
    requireAuth
  });

  await app.register(reviewsExportsRoutes, {
    db: deps.db,
    mediaStorage: deps.mediaStorage,
    requireAuth,
    collabHub
  });

  await app.register(collaborationRoutes, {
    db: deps.db,
    authService,
    webOrigin: deps.config.webOrigin,
    requireAuth,
    collabHub
  });

  await app.register(adminRoutes, {
    db: deps.db,
    requireAuth,
    liveSessionsService
  });

  app.addHook('onClose', async () => {
    await liveFrameProcessor.close?.();
  });

  if (deps.config.nodeEnv !== 'test') {
    const reclaimTimer = setInterval(() => {
      void jobService.reclaimExpiredAndPromoteDue().catch(() => undefined);
      void trainingService.reclaimExpiredTrainingJobs().catch(() => undefined);
      void liveSessionsService.expireStaleSessions().catch(() => undefined);
    }, 5000);
    reclaimTimer.unref();
    app.addHook('onClose', async () => {
      clearInterval(reclaimTimer);
    });
  }

  return app;
}
