import {
  type CheckResult,
  ErrorEnvelopeSchema,
  HealthLiveResponseSchema,
  HealthReadyResponseSchema,
  NodeDiagnosticsResponseSchema,
  NodeSummaryResponseSchema
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import type { AppConfig } from '../../config/env.js';
import { getMigrationStatus } from '../../db/migrations.js';
import { readWorkerHeartbeat } from '../../runtime/worker-heartbeat.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';

export interface HealthRoutesOptions {
  config: AppConfig;
  pool: Pool;
  mediaStorage: MediaStorageAdapter;
  requireAuth: (request: FastifyRequest) => Promise<void>;
}

export const healthRoutes: FastifyPluginAsync<HealthRoutesOptions> = async (fastify, opts) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();
  const minFreeBytes = opts.config.minFreeDiskMb * 1024 * 1024;

  app.get(
    '/health/live',
    {
      schema: {
        response: {
          200: HealthLiveResponseSchema
        }
      }
    },
    async () => ({
      status: 'ok' as const,
      timestamp: new Date().toISOString()
    })
  );

  app.get(
    '/health/ready',
    {
      schema: {
        response: {
          200: HealthReadyResponseSchema,
          503: HealthReadyResponseSchema
        }
      }
    },
    async (_request, reply) => {
      let dbCheck: CheckResult = { status: 'ok' };
      let migrationsCheck: CheckResult = { status: 'ok' };

      try {
        await opts.pool.query('SELECT 1');
      } catch {
        dbCheck = { status: 'fail', message: 'Database unavailable' };
      }

      if (dbCheck.status === 'ok') {
        try {
          const migStatus = await getMigrationStatus(opts.pool, opts.config.migrationsDir);
          if (migStatus.pending.length > 0) {
            migrationsCheck = {
              status: 'fail',
              message: `${migStatus.pending.length} pending migration(s)`
            };
          }
        } catch {
          migrationsCheck = { status: 'fail', message: 'Migration check failed' };
        }
      } else {
        migrationsCheck = { status: 'fail', message: 'Skipped due to database failure' };
      }

      const storageReport = await opts.mediaStorage.checkHealth(minFreeBytes);
      const mediaStorageCheck: CheckResult = storageReport.writable
        ? { status: 'ok' }
        : { status: 'fail', message: 'Media storage is not writable' };
      const diskCheck: CheckResult = storageReport.hasEnoughDisk
        ? { status: 'ok' }
        : { status: 'fail', message: 'Free disk below configured threshold' };

      const allOk =
        dbCheck.status === 'ok' &&
        migrationsCheck.status === 'ok' &&
        mediaStorageCheck.status === 'ok' &&
        diskCheck.status === 'ok';

      const payload = {
        status: allOk ? ('ready' as const) : ('degraded' as const),
        checks: {
          database: dbCheck,
          migrations: migrationsCheck,
          media_storage: mediaStorageCheck,
          disk_space: diskCheck
        },
        timestamp: new Date().toISOString()
      };

      reply.code(allOk ? 200 : 503);
      return payload;
    }
  );

  app.get(
    '/api/v1/node',
    {
      schema: {
        response: {
          200: NodeSummaryResponseSchema
        }
      }
    },
    async () => {
      const [storageReport, worker] = await Promise.all([
        opts.mediaStorage.checkHealth(minFreeBytes),
        readWorkerHeartbeat(opts.config.varRoot, opts.config.workerHeartbeatStaleMs)
      ]);
      return {
        node_name: opts.config.nodeName,
        version: '0.1.0',
        environment: opts.config.nodeEnv,
        storage: {
          writable: storageReport.writable,
          free_bytes: storageReport.freeBytes,
          threshold_bytes: minFreeBytes
        },
        capabilities: {
          media_ingest: true,
          local_auth: true,
          vision_worker_connected: worker.status === 'healthy'
        },
        timestamp: new Date().toISOString()
      };
    }
  );

  app.get(
    '/api/v1/node/diagnostics',
    {
      preHandler: opts.requireAuth,
      schema: {
        response: {
          200: NodeDiagnosticsResponseSchema,
          401: ErrorEnvelopeSchema
        }
      }
    },
    async () => {
      const dbStart = performance.now();
      let dbStatus: 'ok' | 'fail' = 'ok';
      try {
        await opts.pool.query('SELECT 1');
      } catch {
        dbStatus = 'fail';
      }
      const dbLatencyMs = Number((performance.now() - dbStart).toFixed(2));

      let appliedCount = 0;
      let pendingCount = 0;
      if (dbStatus === 'ok') {
        try {
          const migStatus = await getMigrationStatus(opts.pool, opts.config.migrationsDir);
          appliedCount = migStatus.applied.length;
          pendingCount = migStatus.pending.length;
        } catch {
          pendingCount = -1;
        }
      }

      const [storageReport, worker] = await Promise.all([
        opts.mediaStorage.checkHealth(minFreeBytes),
        readWorkerHeartbeat(opts.config.varRoot, opts.config.workerHeartbeatStaleMs)
      ]);
      const mem = process.memoryUsage();

      return {
        node_name: opts.config.nodeName,
        version: '0.1.0',
        environment: opts.config.nodeEnv,
        uptime_seconds: Number(process.uptime().toFixed(2)),
        node_version: process.version,
        memory: {
          rss_bytes: mem.rss,
          heap_used_bytes: mem.heapUsed
        },
        database: {
          status: dbStatus,
          latency_ms: dbLatencyMs
        },
        migrations: {
          applied_count: appliedCount,
          pending_count: pendingCount
        },
        storage: {
          writable: storageReport.writable,
          free_bytes: storageReport.freeBytes,
          threshold_bytes: minFreeBytes
        },
        worker: {
          status: worker.status,
          ...(worker.ageMs !== undefined ? { age_ms: worker.ageMs } : {})
        },
        security_policy: {
          require_signed_model_deployments: process.env.REQUIRE_SIGNED_MODEL_DEPLOYMENTS === 'true'
        },
        timestamp: new Date().toISOString()
      };
    }
  );
};
