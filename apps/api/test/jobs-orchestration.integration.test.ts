import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type AppConfig, findRepoRoot, loadRootEnv } from '../src/config/env.js';
import { type DbContext, createDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrations.js';
import { analysisJobs, users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';
import { makeValidPngBuffer } from './helpers/test-media.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';
const WORKER_HEADER_VALUE = 'worker-test-local-credential-v1';

let dbContext: DbContext;
let app: FastifyInstance;
let tempVarRoot: string;
let mediaStorage: LocalFilesystemMediaStorage;

function makePngBuffer(extraBytes = 64): Buffer {
  return makeValidPngBuffer(0x44, extraBytes);
}

function extractCookieValue(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  if (!first) throw new Error('Missing Set-Cookie header');
  const pair = first.split(';')[0];
  if (!pair) throw new Error('Malformed Set-Cookie header');
  return pair;
}

async function seedUser(email: string, password: string, displayName: string): Promise<string> {
  const id = `usr_${crypto.randomUUID()}`;
  await dbContext.db.insert(users).values({
    id,
    email,
    displayName,
    passwordHash: await hashPassword(password),
    status: 'active'
  });
  return id;
}

async function loginAs(
  targetApp: FastifyInstance,
  email: string,
  password: string
): Promise<{ cookie: string; csrfToken: string }> {
  const res = await targetApp.inject({
    method: 'POST',
    url: '/api/v1/auth/session',
    payload: { email, password }
  });
  expect(res.statusCode).toBe(200);
  const body = res.json<{ csrf_token: string }>();
  return { cookie: extractCookieValue(res.headers['set-cookie']), csrfToken: body.csrf_token };
}

async function setupProjectAndAsset(
  targetApp: FastifyInstance,
  auth: { cookie: string; csrfToken: string },
  wsName = 'Jobs Lab',
  projectName = 'Queue Batch 1'
) {
  const wsRes = await targetApp.inject({
    method: 'POST',
    url: '/api/v1/workspaces',
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: { name: wsName }
  });
  expect(wsRes.statusCode).toBe(201);
  const wsId = wsRes.json<{ id: string }>().id;

  const prjRes = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/workspaces/${wsId}/projects`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: { name: projectName }
  });
  expect(prjRes.statusCode).toBe(201);
  const projectId = prjRes.json<{ id: string }>().id;

  const pngBytes = makePngBuffer(64);
  const initRes = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/projects/${projectId}/uploads`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {
      original_filename: 'sample.png',
      mime_type: 'image/png',
      expected_size: pngBytes.length,
      chunk_size: pngBytes.length
    }
  });
  expect(initRes.statusCode).toBe(201);
  const uploadId = initRes.json<{ id: string }>().id;

  await targetApp.inject({
    method: 'PUT',
    url: `/api/v1/uploads/${uploadId}/chunks/0`,
    headers: {
      cookie: auth.cookie,
      'x-csrf-token': auth.csrfToken,
      'content-type': 'application/octet-stream'
    },
    payload: pngBytes
  });

  const finRes = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/uploads/${uploadId}/finalize`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {}
  });
  expect(finRes.statusCode).toBe(201);
  const assetId = finRes.json<{ asset: { id: string } }>().asset.id;

  return { wsId, projectId, assetId };
}

function makeTestConfig(varRoot: string): AppConfig {
  const repoRoot = findRepoRoot();
  return {
    nodeEnv: 'test',
    apiHost: '127.0.0.1',
    apiPort: 0,
    webOrigin: 'http://localhost:5173',
    databaseUrl: TEST_DB_URL,
    varRoot,
    migrationsDir: path.join(repoRoot, 'database', 'migrations'),
    sessionSecret: 'test-only-p07-secret-'.padEnd(40, 'a'),
    minFreeDiskMb: 1,
    logLevel: 'silent',
    nodeName: 'p07-test-node',
    shutdownTimeoutMs: 3000,
    workerHeartbeatStaleMs: 30000
  };
}

beforeAll(async () => {
  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ci-p07-test-'));
  const config = makeTestConfig(tempVarRoot);
  dbContext = createDb(TEST_DB_URL);
  await runMigrations(dbContext.pool, config.migrationsDir);

  mediaStorage = new LocalFilesystemMediaStorage(tempVarRoot);
  await mediaStorage.ensureLayout();

  app = await buildApp({
    config,
    db: dbContext.db,
    pool: dbContext.pool,
    mediaStorage,
    workerAuthToken: WORKER_HEADER_VALUE,
    jobRetryBaseDelayMs: 20
  });
});

beforeEach(async () => {
  await dbContext.pool.query(
    'TRUNCATE TABLE audit_events, analysis_results, job_events, job_inputs, analysis_jobs, device_sessions, pairing_sessions, devices, media_derivatives, upload_chunks, upload_sessions, media_assets, capture_sessions, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
  );
  await dbContext.pool.query(
    'UPDATE runtime_resource_slots SET owner_job_id = NULL, owner_job_kind = NULL, worker_id = NULL, lease_token = NULL, acquired_at = NULL, heartbeat_at = NULL, lease_expires_at = NULL'
  );
  await fs.rm(path.join(tempVarRoot, 'data'), { recursive: true, force: true });
  await mediaStorage.ensureLayout();
});

afterAll(async () => {
  await app.close();
  await dbContext.close();
  if (tempVarRoot) {
    await fs.rm(tempVarRoot, { recursive: true, force: true });
  }
});

describe('P07 durable job orchestration integration tests', () => {
  it('supports idempotent submission, concurrent SKIP LOCKED claiming, lease fencing, heartbeat, single result completion, and live WS events', async () => {
    await seedUser('alice@local.dev', 'alice-pass-123', 'Alice');
    await seedUser('bob@local.dev', 'bob-pass-1234', 'Bob');
    await seedUser('viewer@local.dev', 'viewer-pass-123', 'Viewer');

    const alice = await loginAs(app, 'alice@local.dev', 'alice-pass-123');
    const bob = await loginAs(app, 'bob@local.dev', 'bob-pass-1234');
    const viewer = await loginAs(app, 'viewer@local.dev', 'viewer-pass-123');

    const { wsId, projectId, assetId } = await setupProjectAndAsset(app, alice);
    const { assetId: bobAssetId } = await setupProjectAndAsset(app, bob, 'Bob WS', 'Bob Proj');

    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/members`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { email: 'viewer@local.dev', role: 'viewer' }
    });

    // Unauth / viewer / cross-workspace asset / bad worker token checks
    const unauthJob = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [assetId]
      }
    });
    expect(unauthJob.statusCode).toBe(401);

    const viewerJob = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: viewer.cookie, 'x-csrf-token': viewer.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [assetId]
      }
    });
    expect(viewerJob.statusCode).toBe(403);

    const crossAssetJob = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [bobAssetId]
      }
    });
    expect(crossAssetJob.statusCode).toBe(400);

    const badWorkerClaim = await app.inject({
      method: 'POST',
      url: '/api/v1/worker/jobs/claim',
      headers: { 'x-worker-token': 'invalid-token' },
      payload: { worker_id: 'w1' }
    });
    expect(badWorkerClaim.statusCode).toBe(401);

    // Subscribe WebSocket before submitting job
    const wsEvents: Array<{ type: string; resource_id: string }> = [];
    const aliceWs = await app.injectWS(`/api/v1/workspaces/${wsId}/events/ws`, {
      headers: { cookie: alice.cookie }
    });
    aliceWs.on('message', (data) => {
      wsEvents.push(JSON.parse(String(data)) as { type: string; resource_id: string });
    });

    // Idempotent job submission (201 then 200 same job.id)
    const submit1 = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [assetId],
        client_request_id: 'idemp-job-001'
      }
    });
    expect(submit1.statusCode).toBe(201);
    const createdJob = submit1.json<{
      id: string;
      state: string;
      input_manifest: Array<{ asset_id: string; sha256: string }>;
    }>();
    expect(createdJob.state).toBe('queued');
    expect(createdJob.input_manifest[0]?.asset_id).toBe(assetId);

    const submit2 = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [assetId],
        client_request_id: 'idemp-job-001'
      }
    });
    expect(submit2.statusCode).toBe(200);
    expect(submit2.json<{ id: string }>().id).toBe(createdJob.id);

    // Concurrent SKIP LOCKED worker claim race: strictly one wins, one gets null
    const [claimA, claimB] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/worker/jobs/claim',
        headers: { 'x-worker-token': WORKER_HEADER_VALUE },
        payload: { worker_id: 'worker-alpha', lease_seconds: 30 }
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/worker/jobs/claim',
        headers: { 'x-worker-token': WORKER_HEADER_VALUE },
        payload: { worker_id: 'worker-beta', lease_seconds: 30 }
      })
    ]);
    expect(claimA.statusCode).toBe(200);
    expect(claimB.statusCode).toBe(200);

    const claimedList = [
      claimA.json<{
        claim: { job: { id: string; worker_id: string }; lease_token: string } | null;
      }>().claim,
      claimB.json<{
        claim: { job: { id: string; worker_id: string }; lease_token: string } | null;
      }>().claim
    ];
    const winners = claimedList.filter((c) => c !== null);
    const losers = claimedList.filter((c) => c === null);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);

    const activeClaim = winners[0]!;
    expect(activeClaim.job.id).toBe(createdJob.id);

    // Wrong lease token fenced out 409 LEASE_LOST
    const badHb = await app.inject({
      method: 'POST',
      url: `/api/v1/worker/jobs/${createdJob.id}/heartbeat`,
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: {
        worker_id: activeClaim.job.worker_id,
        lease_token: 'lease_wrong',
        progress_stage: 'decoding',
        progress_percent: 25
      }
    });
    expect(badHb.statusCode).toBe(409);

    // Valid heartbeat transitions leased -> running and updates progress
    const goodHb = await app.inject({
      method: 'POST',
      url: `/api/v1/worker/jobs/${createdJob.id}/heartbeat`,
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: {
        worker_id: activeClaim.job.worker_id,
        lease_token: activeClaim.lease_token,
        progress_stage: 'segmenting',
        progress_percent: 60
      }
    });
    expect(goodHb.statusCode).toBe(200);
    expect(goodHb.json<{ cancel_requested: boolean }>().cancel_requested).toBe(false);

    // Worker downloads authorized job input asset with lease headers; unauthorized assets/leases rejected
    const badWorkerAsset = await app.inject({
      method: 'GET',
      url: `/api/v1/worker/jobs/${createdJob.id}/assets/${assetId}/content`,
      headers: {
        'x-worker-token': 'wrong-token',
        'x-worker-id': activeClaim.job.worker_id,
        'x-lease-token': activeClaim.lease_token
      }
    });
    expect(badWorkerAsset.statusCode).toBe(401);

    const wrongLeaseAsset = await app.inject({
      method: 'GET',
      url: `/api/v1/worker/jobs/${createdJob.id}/assets/${assetId}/content`,
      headers: {
        'x-worker-token': WORKER_HEADER_VALUE,
        'x-worker-id': activeClaim.job.worker_id,
        'x-lease-token': 'lease_wrong'
      }
    });
    expect(wrongLeaseAsset.statusCode).toBe(409);

    const unrelatedAsset = await app.inject({
      method: 'GET',
      url: `/api/v1/worker/jobs/${createdJob.id}/assets/${bobAssetId}/content`,
      headers: {
        'x-worker-token': WORKER_HEADER_VALUE,
        'x-worker-id': activeClaim.job.worker_id,
        'x-lease-token': activeClaim.lease_token
      }
    });
    expect(unrelatedAsset.statusCode).toBe(404);

    const okAsset = await app.inject({
      method: 'GET',
      url: `/api/v1/worker/jobs/${createdJob.id}/assets/${assetId}/content`,
      headers: {
        'x-worker-token': WORKER_HEADER_VALUE,
        'x-worker-id': activeClaim.job.worker_id,
        'x-lease-token': activeClaim.lease_token
      }
    });
    expect(okAsset.statusCode).toBe(200);
    expect(okAsset.rawPayload).toEqual(makePngBuffer(64));
    expect(okAsset.headers['x-asset-sha256']).toBe(
      crypto.createHash('sha256').update(makePngBuffer(64)).digest('hex')
    );

    // Complete job cleanly & verify single official result + duplicate complete rejected
    const complete1 = await app.inject({
      method: 'POST',
      url: `/api/v1/worker/jobs/${createdJob.id}/complete`,
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: {
        worker_id: activeClaim.job.worker_id,
        lease_token: activeClaim.lease_token,
        result: {
          schema_version: '1.0',
          status: 'complete',
          payload: { particle_count: 14 },
          quality: { flags: [] },
          limitations: ['2D projection only'],
          execution: { runtime: 'contract-test-worker' }
        }
      }
    });
    expect(complete1.statusCode).toBe(200);
    const resultId = complete1.json<{ job: { result_id: string }; result: { id: string } }>().result
      .id;

    const completeDup = await app.inject({
      method: 'POST',
      url: `/api/v1/worker/jobs/${createdJob.id}/complete`,
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: {
        worker_id: activeClaim.job.worker_id,
        lease_token: activeClaim.lease_token,
        result: {
          status: 'complete',
          payload: { particle_count: 99 },
          execution: { runtime: 'duplicate' }
        }
      }
    });
    expect(completeDup.statusCode).toBe(409);

    // Authorized result retrieval works; outsider gets 404
    const resGet = await app.inject({
      method: 'GET',
      url: `/api/v1/analysis-results/${resultId}`,
      headers: { cookie: alice.cookie }
    });
    expect(resGet.statusCode).toBe(200);
    expect(resGet.json<{ payload: { particle_count: number } }>().payload.particle_count).toBe(14);

    const bobResGet = await app.inject({
      method: 'GET',
      url: `/api/v1/analysis-results/${resultId}`,
      headers: { cookie: bob.cookie }
    });
    expect(bobResGet.statusCode).toBe(404);

    // Event history strictly monotonic: 1, 2, 3, 4
    const eventsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/analysis-jobs/${createdJob.id}/events`,
      headers: { cookie: alice.cookie }
    });
    expect(eventsRes.statusCode).toBe(200);
    const events = eventsRes.json<{ events: Array<{ sequence: number; event_type: string }> }>()
      .events;
    expect(events.map((e) => e.sequence)).toEqual([1, 2, 3, 4]);
    expect(events.map((e) => e.event_type)).toEqual([
      'job.queued',
      'job.leased',
      'job.started',
      'job.succeeded'
    ]);

    await new Promise((r) => setTimeout(r, 40));
    aliceWs.close();
    expect(wsEvents.filter((e) => e.type.startsWith('job.')).map((e) => e.type)).toEqual([
      'job.queued',
      'job.progress',
      'job.completed'
    ]);
  });

  it('recovers crashed leases, retries with backoff, exhausts max_attempts to failed, and supports manual retry & cancellation fencing', async () => {
    await seedUser('alice@local.dev', 'alice-pass-123', 'Alice');
    const alice = await loginAs(app, 'alice@local.dev', 'alice-pass-123');
    const { projectId, assetId } = await setupProjectAndAsset(app, alice);

    // 1. Submit job with max_attempts=2
    const createRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [assetId],
        max_attempts: 2
      }
    });
    const jobId = createRes.json<{ id: string }>().id;

    // Attempt 1: claim -> fail retryable
    const claim1 = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/worker/jobs/claim',
        headers: { 'x-worker-token': WORKER_HEADER_VALUE },
        payload: { worker_id: 'w1', lease_seconds: 20 }
      })
    ).json<{ claim: { lease_token: string } }>().claim;

    const fail1 = await app.inject({
      method: 'POST',
      url: `/api/v1/worker/jobs/${jobId}/fail`,
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: {
        worker_id: 'w1',
        lease_token: claim1.lease_token,
        error_code: 'TRANSIENT_DECODE',
        error_message: 'Temporary IO hiccup',
        retryable: true
      }
    });
    expect(fail1.statusCode).toBe(200);
    expect(fail1.json<{ state: string }>().state).toBe('retry_wait');

    // Wait > 20ms retryBaseDelayMs -> reclaim/claim promotes back and claims Attempt 2
    await new Promise((r) => setTimeout(r, 35));
    const claim2Res = await app.inject({
      method: 'POST',
      url: '/api/v1/worker/jobs/claim',
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: { worker_id: 'w2', lease_seconds: 20 }
    });
    const claim2 = claim2Res.json<{ claim: { job: { attempt: number }; lease_token: string } }>()
      .claim;
    expect(claim2.job.attempt).toBe(2);

    // Simulate worker w2 crashing mid-flight by expiring lease_expires_at in DB -> reclaim marks failed since attempt === max_attempts (2)
    await dbContext.db
      .update(analysisJobs)
      .set({ leaseExpiresAt: new Date(Date.now() - 5000) })
      .where(eq(analysisJobs.id, jobId));

    const reclaimRes = await app.inject({
      method: 'POST',
      url: '/api/v1/worker/jobs/reclaim',
      headers: { 'x-worker-token': WORKER_HEADER_VALUE }
    });
    expect(reclaimRes.statusCode).toBe(200);
    expect(reclaimRes.json<{ timed_out_failed_count: number }>().timed_out_failed_count).toBe(1);

    const jobAfterCrash = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/analysis-jobs/${jobId}`,
        headers: { cookie: alice.cookie }
      })
    ).json<{ state: string; error_code: string }>();
    expect(jobAfterCrash.state).toBe('failed');
    expect(jobAfterCrash.error_code).toBe('LEASE_EXPIRED');

    // Operator manually retries failed job -> reset to queued attempt 0
    const manualRetry = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-jobs/${jobId}/retry`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {}
    });
    expect(manualRetry.statusCode).toBe(200);
    expect(manualRetry.json<{ state: string; attempt: number }>().state).toBe('queued');
    expect(manualRetry.json<{ attempt: number }>().attempt).toBe(0);

    // Claim again, then cancel mid-run & confirm worker is fenced out
    const claim3 = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/worker/jobs/claim',
        headers: { 'x-worker-token': WORKER_HEADER_VALUE },
        payload: { worker_id: 'w3', lease_seconds: 20 }
      })
    ).json<{ claim: { lease_token: string } }>().claim;

    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-jobs/${jobId}/cancel`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {}
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(cancelRes.json<{ state: string }>().state).toBe('cancelled');

    const fencedComplete = await app.inject({
      method: 'POST',
      url: `/api/v1/worker/jobs/${jobId}/complete`,
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: {
        worker_id: 'w3',
        lease_token: claim3.lease_token,
        result: {
          status: 'complete',
          payload: { count: 1 },
          execution: { runtime: 'late-worker' }
        }
      }
    });
    expect(fencedComplete.statusCode).toBe(409);
    expect(fencedComplete.json<{ error: { code: string } }>().error.code).toBe('JOB_CANCELLED');
  });

  it('enforces bounded queue capacity (429 QUEUE_FULL) per workspace', async () => {
    const boundedApp = await buildApp({
      config: makeTestConfig(tempVarRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      workerAuthToken: WORKER_HEADER_VALUE,
      maxActiveJobsPerWorkspace: 2
    });

    try {
      await seedUser('alice@local.dev', 'alice-pass-123', 'Alice');
      const alice = await loginAs(boundedApp, 'alice@local.dev', 'alice-pass-123');
      const { projectId, assetId } = await setupProjectAndAsset(boundedApp, alice, 'Bounded WS');

      const submit = (reqId: string) =>
        boundedApp.inject({
          method: 'POST',
          url: `/api/v1/projects/${projectId}/analysis-jobs`,
          headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
          payload: {
            task_pack_id: 'baseline-inspection',
            task_pack_version: '0.1.0',
            input_asset_ids: [assetId],
            client_request_id: reqId
          }
        });

      const j1 = await submit('req-1');
      const j2 = await submit('req-2');
      expect(j1.statusCode).toBe(201);
      expect(j2.statusCode).toBe(201);

      const j3 = await submit('req-3');
      expect(j3.statusCode).toBe(429);
      expect(j3.json<{ error: { code: string } }>().error.code).toBe('QUEUE_FULL');

      // Cancel job 1 -> queue slot opens cleanly
      await boundedApp.inject({
        method: 'POST',
        url: `/api/v1/analysis-jobs/${j1.json<{ id: string }>().id}/cancel`,
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: {}
      });

      const j3Retry = await submit('req-3');
      expect(j3Retry.statusCode).toBe(201);
    } finally {
      await boundedApp.close();
    }
  });
});
