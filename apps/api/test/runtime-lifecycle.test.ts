import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import type { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type AppConfig, findRepoRoot, loadRootEnv } from '../src/config/env.js';
import { type DbContext, createDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrations.js';
import { users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { PortInUseError, startApiServer } from '../src/runtime/lifecycle.js';
import { readWorkerHeartbeat } from '../src/runtime/worker-heartbeat.js';
import {
  LocalFilesystemMediaStorage,
  type MediaStorageAdapter
} from '../src/storage/media-storage.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';

let tempRoot: string;
let migrationsDir: string;
let dbContext: DbContext;

function makeConfig(varRoot: string, port = 0): AppConfig {
  return {
    nodeEnv: 'test',
    apiHost: '127.0.0.1',
    apiPort: port,
    webOrigin: 'http://localhost:5173',
    databaseUrl: TEST_DB_URL,
    varRoot,
    migrationsDir,
    sessionSecret: 'test-only-runtime-secret-'.padEnd(40, 'a'),
    minFreeDiskMb: 1,
    logLevel: 'info',
    nodeName: 'p02-test-node',
    shutdownTimeoutMs: 3000,
    workerHeartbeatStaleMs: 5000
  };
}

const cleanupDirs: string[] = [];

beforeAll(async () => {
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ci-p02-test-'));
  migrationsDir = path.join(findRepoRoot(), 'database', 'migrations');
  dbContext = createDb(TEST_DB_URL);
  await runMigrations(dbContext.pool, migrationsDir);
});

afterEach(async () => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

afterAll(async () => {
  await dbContext.close();
  if (tempRoot) {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

describe('P02 worker heartbeat reader', () => {
  it('classifies not_configured, healthy, stale, and invalid heartbeat files', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ci-hb-'));
    cleanupDirs.push(dir);
    const runDir = path.join(dir, 'run');
    const hbPath = path.join(runDir, 'worker.heartbeat.json');
    const now = Date.parse('2026-12-07T18:00:00.000Z');

    expect(await readWorkerHeartbeat(dir, 5000, now)).toEqual({ status: 'not_configured' });

    await fs.mkdir(runDir, { recursive: true });
    await fs.writeFile(hbPath, JSON.stringify({ timestamp: '2026-12-07T17:59:58.000Z' }), 'utf8');
    expect(await readWorkerHeartbeat(dir, 5000, now)).toEqual({
      status: 'healthy',
      ageMs: 2000
    });

    await fs.writeFile(hbPath, JSON.stringify({ timestamp: '2026-12-07T17:59:40.000Z' }), 'utf8');
    expect(await readWorkerHeartbeat(dir, 5000, now)).toEqual({
      status: 'stale',
      ageMs: 20000
    });

    await fs.writeFile(hbPath, '{not-valid-json', 'utf8');
    expect(await readWorkerHeartbeat(dir, 5000, now)).toEqual({ status: 'invalid' });
  });
});

describe('P02 readiness failure, diagnostics, correlation IDs, redaction, and port conflicts', () => {
  it('returns 503 degraded when database or storage fails', async () => {
    const storage = new LocalFilesystemMediaStorage(tempRoot);
    await storage.ensureLayout();

    const failingPool = {
      query: async () => {
        throw new Error('ECONNREFUSED');
      }
    } as unknown as Pool;

    const appDbFail = await buildApp({
      config: makeConfig(tempRoot),
      db: dbContext.db,
      pool: failingPool,
      mediaStorage: storage
    });
    const dbFailRes = await appDbFail.inject({ method: 'GET', url: '/health/ready' });
    expect(dbFailRes.statusCode).toBe(503);
    expect(dbFailRes.json()).toMatchObject({
      status: 'degraded',
      checks: {
        database: { status: 'fail' }
      }
    });
    await appDbFail.close();

    const failingStorage: MediaStorageAdapter = {
      ensureLayout: async () => undefined,
      buildOriginalKey: () => 'originals/2026/12/x.jpg',
      buildDerivativeKey: () => 'derivatives/thumbnails/d.png',
      writeOriginalAtomic: async () => ({ storageKey: 'x', byteSize: 0, sha256: 'x' }),
      writeDerivativeAtomic: async () => ({ storageKey: 'd', byteSize: 0, sha256: 'x' }),
      writeUploadChunk: async () => ({ byteSize: 0, sha256: 'x' }),
      assembleChunksAtomic: async () => ({
        storageKey: 'x',
        byteSize: 0,
        sha256: 'x',
        headerBytes: Buffer.alloc(0)
      }),
      cleanupUploadStaging: async () => undefined,
      createReadStream: () => createReadStream('/dev/null'),
      hashStoredFile: async () => ({ sha256: 'x', byteSize: 0 }),
      listStoredKeys: async () => [],
      read: async () => Buffer.alloc(0),
      exists: async () => false,
      delete: async () => undefined,
      checkHealth: async () => ({ writable: false, freeBytes: 0, hasEnoughDisk: false })
    };

    const appStorageFail = await buildApp({
      config: makeConfig(tempRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage: failingStorage
    });
    const storageFailRes = await appStorageFail.inject({ method: 'GET', url: '/health/ready' });
    expect(storageFailRes.statusCode).toBe(503);
    expect(storageFailRes.json()).toMatchObject({
      status: 'degraded',
      checks: {
        media_storage: { status: 'fail' },
        disk_space: { status: 'fail' }
      }
    });
    await appStorageFail.close();
  });

  it('includes x-request-id on responses, enforces diagnostics auth, and redacts secrets from logs', async () => {
    await dbContext.pool.query(
      'TRUNCATE TABLE audit_events, upload_chunks, upload_sessions, media_assets, capture_sessions, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
    );

    const userId = `usr_${crypto.randomUUID()}`;
    const testPassword = 'runtime-check-password';
    await dbContext.db.insert(users).values({
      id: userId,
      email: 'diag@local.dev',
      displayName: 'Diag Operator',
      passwordHash: await hashPassword(testPassword),
      status: 'active'
    });

    const logChunks: string[] = [];
    const logStream = new Writable({
      write(chunk, _encoding, callback) {
        logChunks.push(chunk.toString('utf8'));
        callback();
      }
    });

    const storage = new LocalFilesystemMediaStorage(tempRoot);
    await storage.ensureLayout();
    const config = { ...makeConfig(tempRoot), nodeEnv: 'development' as const };
    const app = await buildApp({
      config,
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage: storage,
      loggerStream: logStream
    });

    try {
      // Unauthenticated diagnostics must fail with 401 and correlation header
      const unauthDiag = await app.inject({ method: 'GET', url: '/api/v1/node/diagnostics' });
      expect(unauthDiag.statusCode).toBe(401);
      const reqId401 = unauthDiag.headers['x-request-id'];
      expect(typeof reqId401).toBe('string');
      expect(String(reqId401)).toMatch(/^req_/);
      expect(unauthDiag.json().error.request_id).toBe(reqId401);

      // 404 also matches x-request-id
      const notFoundRes = await app.inject({ method: 'GET', url: '/api/v1/does-not-exist' });
      expect(notFoundRes.statusCode).toBe(404);
      expect(notFoundRes.json().error.request_id).toBe(notFoundRes.headers['x-request-id']);

      // Login and inspect authenticated diagnostics
      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/session',
        payload: { email: 'diag@local.dev', password: testPassword }
      });
      expect(loginRes.statusCode).toBe(200);
      const csrfToken = loginRes.json<{ csrf_token: string }>().csrf_token;
      const cookieHeader = String(
        Array.isArray(loginRes.headers['set-cookie'])
          ? loginRes.headers['set-cookie'][0]
          : loginRes.headers['set-cookie']
      ).split(';')[0]!;
      const rawSessionCookieVal = cookieHeader.split('=')[1]!;

      const diagRes = await app.inject({
        method: 'GET',
        url: '/api/v1/node/diagnostics',
        headers: { cookie: cookieHeader, 'x-csrf-token': csrfToken }
      });
      expect(diagRes.statusCode).toBe(200);
      expect(diagRes.headers['x-request-id']).toMatch(/^req_/);
      expect(diagRes.json()).toMatchObject({
        node_name: 'p02-test-node',
        database: { status: 'ok' },
        migrations: { applied_count: 21, pending_count: 0 },
        storage: { writable: true },
        worker: { status: 'not_configured' }
      });
      expect(diagRes.body).not.toContain(tempRoot);
      expect(diagRes.body).not.toContain('postgres://');
      expect(diagRes.body).not.toContain(config.sessionSecret);

      const allLogs = logChunks.join('\n');
      expect(allLogs.length).toBeGreaterThan(0);
      expect(allLogs).not.toContain(rawSessionCookieVal);
      expect(allLogs).not.toContain(csrfToken);
      expect(allLogs).not.toContain(testPassword);
    } finally {
      await app.close();
    }
  });

  it('rejects port conflict with PortInUseError without killing the occupying process', async () => {
    const occupier = net.createServer();
    await new Promise<void>((resolve) => occupier.listen(0, '127.0.0.1', () => resolve()));
    const address = occupier.address();
    if (!address || typeof address === 'string') {
      occupier.close();
      throw new Error('Failed to bind ephemeral test port');
    }

    const storage = new LocalFilesystemMediaStorage(tempRoot);
    await storage.ensureLayout();
    const isolatedDb = createDb(TEST_DB_URL);

    try {
      await expect(
        startApiServer({
          config: makeConfig(tempRoot, address.port),
          dbContext: isolatedDb,
          mediaStorage: storage
        })
      ).rejects.toBeInstanceOf(PortInUseError);

      expect(occupier.listening).toBe(true);
    } finally {
      await isolatedDb.close();
      await new Promise<void>((resolve) => occupier.close(() => resolve()));
    }
  });
});
