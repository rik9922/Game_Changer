import os from 'node:os';
import {
  type CheckResult,
  HealthLiveResponseSchema,
  HealthReadyResponseSchema,
  NodeSummaryResponseSchema
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from 'pg';
import type { AppConfig } from '../../config/env.js';
import { getMigrationStatus } from '../../db/migrations.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';

export interface HealthRoutesOptions {
  config: AppConfig;
  pool: Pool;
  mediaStorage: MediaStorageAdapter;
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
      const storageReport = await opts.mediaStorage.checkHealth(minFreeBytes);
      return {
        node_name: os.hostname(),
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
          vision_worker_connected: false
        },
        timestamp: new Date().toISOString()
      };
    }
  );
};
