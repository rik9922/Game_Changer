import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type AppConfig, findRepoRoot, loadRootEnv } from '../src/config/env.js';
import { type DbContext, createDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrations.js';
import { memberships, users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { LocalTraceSink } from '../src/runtime/trace-sink.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';
const WORKER_HEADER_VALUE = 'worker-p30-chaos-v1';

let dbContext: DbContext;
let tempRoot: string;

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crc]);
}

function makeSamplePng(): Buffer {
  const width = 32;
  const height = 32;
  const raw = Buffer.alloc((width * 3 + 1) * height, 128);
  for (let y = 0; y < height; y += 1) raw[y * (width * 3 + 1)] = 0;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function makeConfig(varRoot: string, minFreeDiskMb = 1): AppConfig {
  return {
    nodeEnv: 'test',
    apiHost: '127.0.0.1',
    apiPort: 0,
    webOrigin: 'http://127.0.0.1:5173',
    databaseUrl: TEST_DB_URL,
    varRoot,
    migrationsDir: path.join(findRepoRoot(), 'database', 'migrations'),
    sessionSecret: 'p30-chaos-test-secret-0123456789abcdef',
    minFreeDiskMb,
    logLevel: 'silent',
    nodeName: 'p30-chaos-node',
    shutdownTimeoutMs: 3000,
    workerHeartbeatStaleMs: 30000
  };
}

async function seedAndLogin(
  app: Awaited<ReturnType<typeof buildApp>>,
  email: string,
  roleName = 'ChaosAdmin'
) {
  const userId = `usr_${crypto.randomUUID()}`;
  const pass = 'chaos-pass-123';
  await dbContext.db.insert(users).values({
    id: userId,
    email,
    displayName: roleName,
    passwordHash: await hashPassword(pass),
    status: 'active'
  });

  const loginRes = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/session',
    payload: { email, password: pass }
  });
  if (loginRes.statusCode !== 200) {
    throw new Error(`Login failed (${loginRes.statusCode}): ${loginRes.body}`);
  }
  expect(loginRes.statusCode).toBe(200);
  const rawSetCookie = loginRes.headers['set-cookie'];
  const cookieHeader = (Array.isArray(rawSetCookie) ? rawSetCookie[0]! : rawSetCookie!).split(
    ';'
  )[0]!;
  const csrfToken = loginRes.json<{ csrf_token: string }>().csrf_token;
  return { userId, cookie: cookieHeader, csrfToken };
}

beforeAll(async () => {
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p30-'));
  dbContext = createDb(TEST_DB_URL);
  await runMigrations(dbContext.pool, path.join(findRepoRoot(), 'database', 'migrations'));
});

beforeEach(async () => {
  await dbContext.pool.query(
    'TRUNCATE TABLE user_sessions, analysis_results, job_inputs, job_events, analysis_jobs, upload_chunks, upload_sessions, media_assets, projects, memberships, workspaces, audit_events, users RESTART IDENTITY CASCADE'
  );
  await dbContext.pool.query(
    'UPDATE runtime_resource_slots SET owner_job_id = NULL, owner_job_kind = NULL, worker_id = NULL, lease_token = NULL, acquired_at = NULL, heartbeat_at = NULL, lease_expires_at = NULL'
  );
});

afterAll(async () => {
  await dbContext.close();
  if (tempRoot) {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

describe('P30 Chaos, Recovery & Ring-Buffered Trace Observability integration tests', () => {
  it('survives API restart mid-chunked upload, worker crash mid-job lease reclaim, low-disk alert, and trace correlation lookup', async () => {
    const varRoot = path.join(tempRoot, `run_${crypto.randomUUID().slice(0, 8)}`);
    const mediaStorage = new LocalFilesystemMediaStorage(varRoot);
    await mediaStorage.ensureLayout();

    // 1. Boot API #1, authenticate, create workspace & project, and start chunked PNG upload (write chunk 0 only)
    const app1 = await buildApp({
      config: makeConfig(varRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      workerAuthToken: WORKER_HEADER_VALUE
    });

    const owner = await seedAndLogin(app1, 'p30-owner@local.dev', 'Owner');
    const ws = await app1
      .inject({
        method: 'POST',
        url: '/api/v1/workspaces',
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { name: 'P30 Chaos WS' }
      })
      .then((r) => r.json<{ id: string }>());
    const prj = await app1
      .inject({
        method: 'POST',
        url: `/api/v1/workspaces/${ws.id}/projects`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { name: 'P30 Chaos Project' }
      })
      .then((r) => r.json<{ id: string }>());

    const pngBytes = makeSamplePng();
    const mid = Math.ceil(pngBytes.length / 2);
    const c0 = pngBytes.subarray(0, mid);
    const c1 = pngBytes.subarray(mid);

    const initUp = await app1
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${prj.id}/uploads`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {
          original_filename: 'chaos-sample.png',
          mime_type: 'image/png',
          expected_size: pngBytes.length,
          chunk_size: c0.length
        }
      })
      .then((r) => {
        expect(r.statusCode).toBe(201);
        return r.json<{ id: string }>();
      });

    const putChunk0 = await app1.inject({
      method: 'PUT',
      url: `/api/v1/uploads/${initUp.id}/chunks/0`,
      headers: {
        cookie: owner.cookie,
        'x-csrf-token': owner.csrfToken,
        'content-type': 'application/octet-stream'
      },
      payload: c0
    });
    expect(putChunk0.statusCode).toBe(200);

    // Simulate hard API process restart mid-upload
    await app1.close();

    const app2 = await buildApp({
      config: makeConfig(varRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      autoVerifyOnFinalize: true,
      jobRetryBaseDelayMs: 0,
      workerAuthToken: WORKER_HEADER_VALUE
    });

    try {
      const statusAfterRestart = await app2
        .inject({
          method: 'GET',
          url: `/api/v1/uploads/${initUp.id}`,
          headers: { cookie: owner.cookie }
        })
        .then((r) => r.json<{ received_chunks: number[] }>());
      expect(statusAfterRestart.received_chunks).toEqual([0]);

      // Resume & finalize on restarted API instance
      const putChunk1 = await app2.inject({
        method: 'PUT',
        url: `/api/v1/uploads/${initUp.id}/chunks/1`,
        headers: {
          cookie: owner.cookie,
          'x-csrf-token': owner.csrfToken,
          'content-type': 'application/octet-stream'
        },
        payload: c1
      });
      expect(putChunk1.statusCode).toBe(200);

      const finalized = await app2.inject({
        method: 'POST',
        url: `/api/v1/uploads/${initUp.id}/finalize`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {}
      });
      expect([200, 201]).toContain(finalized.statusCode);
      const assetId = finalized.json<{ asset: { id: string } }>().asset.id;

      const packVers = await app2
        .inject({
          method: 'GET',
          url: '/api/v1/task-packs/baseline-inspection/versions',
          headers: { cookie: owner.cookie }
        })
        .then((r) => r.json<{ versions: Array<{ version: string }> }>());
      const baselineVersion = packVers.versions[0]!.version;

      // 2. Submit analysis job -> worker 1 claims with short 1s lease & crashes (never completes) -> worker 2 reclaims after expiry
      const jobRes = await app2.inject({
        method: 'POST',
        url: `/api/v1/projects/${prj.id}/analysis-jobs`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {
          task_pack_id: 'baseline-inspection',
          task_pack_version: baselineVersion,
          input_asset_ids: [assetId]
        }
      });
      expect(jobRes.statusCode).toBe(201);
      const jobId = jobRes.json<{ id: string }>().id;

      const crashClaim = await app2.inject({
        method: 'POST',
        url: '/api/v1/worker/jobs/claim',
        headers: { 'x-worker-token': WORKER_HEADER_VALUE },
        payload: { worker_id: 'wrk-crashed-sigkill', lease_seconds: 5 }
      });
      expect(crashClaim.statusCode).toBe(200);
      const claim1 = crashClaim.json<{ claim: { lease_token: string } | null }>().claim;
      expect(claim1).not.toBeNull();

      // Force-expire lease in PostgreSQL to simulate time passing after SIGKILL/sleep
      await dbContext.pool.query(
        "UPDATE analysis_jobs SET lease_expires_at = NOW() - INTERVAL '2 seconds' WHERE id = $1",
        [jobId]
      );
      await dbContext.pool.query(
        "UPDATE runtime_resource_slots SET lease_expires_at = NOW() - INTERVAL '2 seconds' WHERE owner_job_id = $1",
        [jobId]
      );

      // Poll 1 after expiry reclaims leased job -> retry_wait; Poll 2 promotes retry_wait -> queued & claims
      await app2.inject({
        method: 'POST',
        url: '/api/v1/worker/jobs/claim',
        headers: { 'x-worker-token': WORKER_HEADER_VALUE },
        payload: { worker_id: 'wrk-recovered-2', lease_seconds: 30 }
      });
      await new Promise((resolve) => setTimeout(resolve, 25));
      const recoverClaim = await app2.inject({
        method: 'POST',
        url: '/api/v1/worker/jobs/claim',
        headers: { 'x-worker-token': WORKER_HEADER_VALUE },
        payload: { worker_id: 'wrk-recovered-2', lease_seconds: 30 }
      });
      const claim2 = recoverClaim.json<{ claim: { lease_token: string } | null }>().claim;
      expect(claim2).not.toBeNull();
      expect(claim2!.lease_token).not.toBe(claim1!.lease_token);

      const finishRes = await app2.inject({
        method: 'POST',
        url: `/api/v1/worker/jobs/${jobId}/complete`,
        headers: { 'x-worker-token': WORKER_HEADER_VALUE },
        payload: {
          worker_id: 'wrk-recovered-2',
          lease_token: claim2!.lease_token,
          result: {
            schema_version: '1.0',
            status: 'complete',
            payload: { summary: { ok: true } },
            execution: { worker_id: 'wrk-recovered-2' }
          }
        }
      });
      expect(finishRes.statusCode).toBe(200);

      // 3. Query Trace Explorer as owner -> sees correlated spans tagged with jobId
      const traceRes = await app2.inject({
        method: 'GET',
        url: `/api/v1/admin/diagnostics/traces?job_id=${jobId}`,
        headers: { cookie: owner.cookie }
      });
      expect(traceRes.statusCode).toBe(200);
      const traceBody = traceRes.json<{
        retention_policy: { max_days: number; max_bytes: number; span_count: number };
        spans: Array<{ service: string; job_id: string | null }>;
      }>();
      expect(traceBody.retention_policy.max_days).toBe(7);
      expect(traceBody.retention_policy.max_bytes).toBe(100 * 1024 * 1024);
      expect(traceBody.spans.some((s) => s.job_id === jobId && s.service === 'api')).toBe(true);

      // Non-admin member cannot query /api/v1/admin/diagnostics/traces -> 403
      const member = await seedAndLogin(app2, 'p30-member@local.dev', 'Member');
      await dbContext.db.insert(memberships).values({
        workspaceId: ws.id,
        userId: member.userId,
        role: 'member',
        status: 'active'
      });
      const deniedTrace = await app2.inject({
        method: 'GET',
        url: '/api/v1/admin/diagnostics/traces',
        headers: { cookie: member.cookie }
      });
      expect(deniedTrace.statusCode).toBe(403);
    } finally {
      await app2.close();
    }

    // 4. Low-disk protection triggers 503 degraded when free disk < minFreeDiskMb threshold
    const lowDiskApp = await buildApp({
      config: makeConfig(varRoot, 100_000_000),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      workerAuthToken: WORKER_HEADER_VALUE
    });
    try {
      const readyRes = await lowDiskApp.inject({ method: 'GET', url: '/health/ready' });
      expect(readyRes.statusCode).toBe(503);
      expect(readyRes.json<{ status: string }>().status).toBe('degraded');
    } finally {
      await lowDiskApp.close();
    }

    // 5. Ring buffer prunes spans when maxBytes threshold is exceeded
    const smallSink = new LocalTraceSink(path.join(tempRoot, 'ring-test'), { maxBytes: 1024 });
    for (let i = 0; i < 30; i += 1) {
      smallSink.recordSpan({
        trace_id: `trc_${i}`,
        span_id: `spn_${i}`,
        parent_span_id: null,
        service: 'api',
        span_name: 'GET /api/v1/test',
        correlation_id: `req_${i}`,
        job_id: `job_${i}`,
        status: 'ok',
        duration_ms: 1.2,
        attributes: {},
        timestamp: new Date().toISOString()
      });
    }
    await smallSink.flush();
    const stat = await fs.stat(smallSink.getTraceFilePath());
    expect(stat.size).toBeLessThanOrEqual(1024);
  });
});
