import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type AppConfig, findRepoRoot, loadRootEnv } from '../src/config/env.js';
import { type DbContext, createDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrations.js';
import { users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';
import { makeValidPngBuffer } from './helpers/test-media.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';
const WORKER_HEADER_VALUE = 'worker-p11-local-credential-v1';

let dbContext: DbContext;
let app: FastifyInstance;
let tempVarRoot: string;

function makePngBuffer(extraBytes = 64): Buffer {
  return makeValidPngBuffer(0x46, extraBytes);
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

async function loginAs(targetApp: FastifyInstance, email: string, password: string) {
  const res = await targetApp.inject({
    method: 'POST',
    url: '/api/v1/auth/session',
    payload: { email, password }
  });
  expect(res.statusCode).toBe(200);
  return {
    cookie: extractCookieValue(res.headers['set-cookie']),
    csrfToken: res.json<{ csrf_token: string }>().csrf_token
  };
}

describe('P11 particle & material inspection integration tests', () => {
  beforeAll(async () => {
    const repoRoot = findRepoRoot();
    tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p11-'));
    const config: AppConfig = {
      nodeEnv: 'test',
      apiHost: '127.0.0.1',
      apiPort: 0,
      webOrigin: 'http://localhost:5173',
      databaseUrl: TEST_DB_URL,
      varRoot: tempVarRoot,
      migrationsDir: path.join(repoRoot, 'database', 'migrations'),
      sessionSecret: 'test-only-p11-secret-'.padEnd(40, 'a'),
      minFreeDiskMb: 1,
      logLevel: 'silent',
      nodeName: 'p11-test-node',
      shutdownTimeoutMs: 3000,
      workerHeartbeatStaleMs: 30000
    };
    dbContext = createDb(TEST_DB_URL);
    await runMigrations(dbContext.pool, config.migrationsDir);
    const mediaStorage = new LocalFilesystemMediaStorage(tempVarRoot);
    await mediaStorage.ensureLayout();
    app = await buildApp({
      config,
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      workerAuthToken: WORKER_HEADER_VALUE
    });
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (dbContext) {
      await dbContext.pool.end();
    }
    if (tempVarRoot) {
      await fs.rm(tempVarRoot, { recursive: true, force: true });
    }
  });

  beforeEach(async () => {
    await dbContext.pool.query(
      'TRUNCATE TABLE result_corrections, measurements, calibration_profiles, analysis_results, job_events, job_inputs, analysis_jobs, device_sessions, pairing_sessions, devices, upload_chunks, upload_sessions, media_derivatives, media_assets, capture_sessions, audit_events, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
    );
    await dbContext.pool.query(
      'UPDATE runtime_resource_slots SET owner_job_id = NULL, owner_job_kind = NULL, worker_id = NULL, lease_token = NULL, acquired_at = NULL, heartbeat_at = NULL, lease_expires_at = NULL'
    );
  });

  it('registers particle-inspection pack, enforces parameter/result schemas, preserves immutable AI result, and records human corrections with RBAC', async () => {
    await seedUser('owner-p11@local.dev', 'Password12345!', 'Particle Owner');
    await seedUser('viewer-p11@local.dev', 'Password12345!', 'Particle Viewer');
    await seedUser('outsider-p11@local.dev', 'Password12345!', 'Outsider');
    const auth = await loginAs(app, 'owner-p11@local.dev', 'Password12345!');

    const wsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { name: 'Granular Material Lab' }
    });
    expect(wsRes.statusCode).toBe(201);
    const wsId = wsRes.json<{ id: string }>().id;

    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/members`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { email: 'viewer-p11@local.dev', role: 'viewer' }
    });

    const prjRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/projects`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { name: 'Tray Batch A' }
    });
    const projectId = prjRes.json<{ id: string }>().id;

    // Verify particle-inspection pack and opencv-particle-watershed-baseline model artifact exist
    const packsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/task-packs',
      headers: { cookie: auth.cookie }
    });
    const packIds = packsRes
      .json<{ task_packs: Array<{ id: string }> }>()
      .task_packs.map((p) => p.id);
    expect(packIds).toContain('particle-inspection');

    const modelsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/models',
      headers: { cookie: auth.cookie }
    });
    const modelNames = modelsRes
      .json<{ models: Array<{ name: string }> }>()
      .models.map((m) => m.name);
    expect(modelNames).toContain('opencv-particle-watershed-baseline');

    // Upload sample PNG asset
    const bytes = makePngBuffer(64);
    const initRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/uploads`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        original_filename: 'tray.png',
        mime_type: 'image/png',
        expected_size: bytes.length,
        chunk_size: bytes.length
      }
    });
    const uploadId = initRes.json<{ id: string }>().id;
    await app.inject({
      method: 'PUT',
      url: `/api/v1/uploads/${uploadId}/chunks/0`,
      headers: {
        cookie: auth.cookie,
        'x-csrf-token': auth.csrfToken,
        'content-type': 'application/octet-stream'
      },
      payload: bytes
    });
    const finRes = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${uploadId}/finalize`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    const assetId = finRes.json<{ asset: { id: string } }>().asset.id;

    // Reject invalid particle parameter
    const badJobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        task_pack_id: 'particle-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [assetId],
        parameters: { min_particle_area_px: 2 }
      }
    });
    expect(badJobRes.statusCode).toBe(422);

    // Queue valid particle-inspection job
    const jobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        task_pack_id: 'particle-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [assetId],
        parameters: { min_particle_area_px: 25 }
      }
    });
    expect(jobRes.statusCode).toBe(201);
    const jobId = jobRes.json<{ id: string }>().id;

    const claimRes = await app.inject({
      method: 'POST',
      url: '/api/v1/worker/jobs/claim',
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: { worker_id: 'worker-p11', lease_seconds: 30 }
    });
    const leaseToken = claimRes.json<{ claim: { lease_token: string } }>().claim.lease_token;

    const completeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/worker/jobs/${jobId}/complete`,
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: {
        worker_id: 'worker-p11',
        lease_token: leaseToken,
        result: {
          status: 'complete',
          payload: {
            coordinate_space: 'pixel',
            evidence_category: 'detected_segmented',
            abstained: false,
            visible_particle_count: 18,
            foreign_object_count: 1,
            size_distribution: { unit: 'px', count: 18 },
            items: [{ asset_id: assetId, visible_particle_count: 18, abstained: false }]
          },
          limitations: ['Visible surface grains only'],
          execution: { algorithm_version: 'opencv-particle-watershed-0.1' }
        }
      }
    });
    expect(completeRes.statusCode).toBe(200);
    const resultId = completeRes.json<{ result: { id: string } }>().result.id;

    // Submit append-only human corrections
    const corr1 = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-results/${resultId}/corrections`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        correction_type: 'add_particle',
        count_delta: 2,
        foreign_count_delta: 0,
        rationale: 'Two touching grains near border needed manual split'
      }
    });
    expect(corr1.statusCode).toBe(201);

    const corr2 = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-results/${resultId}/corrections`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        correction_type: 'reclassify_foreign_object',
        target_instance_id: 'pt_4',
        original_label: 'granular_particle',
        corrected_label: 'foreign_object',
        count_delta: 0,
        foreign_count_delta: 1,
        rationale: 'Confirmed elongated rice hull fragment'
      }
    });
    expect(corr2.statusCode).toBe(201);

    // Fetch corrections summary & verify original AI result remains 100% immutable
    const listCorr = await app.inject({
      method: 'GET',
      url: `/api/v1/analysis-results/${resultId}/corrections`,
      headers: { cookie: auth.cookie }
    });
    expect(listCorr.statusCode).toBe(200);
    expect(
      listCorr.json<{
        corrections: unknown[];
        net_count_delta: number;
        net_foreign_count_delta: number;
        original_result_immutable: boolean;
      }>()
    ).toMatchObject({
      net_count_delta: 2,
      net_foreign_count_delta: 1,
      original_result_immutable: true
    });

    const origResult = await app.inject({
      method: 'GET',
      url: `/api/v1/analysis-results/${resultId}`,
      headers: { cookie: auth.cookie }
    });
    expect(
      origResult.json<{
        payload: { visible_particle_count: number; foreign_object_count: number };
      }>().payload
    ).toMatchObject({
      visible_particle_count: 18,
      foreign_object_count: 1
    });

    // Viewer can read corrections (200) but cannot create (403); outsider gets 404
    const viewerAuth = await loginAs(app, 'viewer-p11@local.dev', 'Password12345!');
    const viewerGet = await app.inject({
      method: 'GET',
      url: `/api/v1/analysis-results/${resultId}/corrections`,
      headers: { cookie: viewerAuth.cookie }
    });
    expect(viewerGet.statusCode).toBe(200);

    const viewerPost = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-results/${resultId}/corrections`,
      headers: { cookie: viewerAuth.cookie, 'x-csrf-token': viewerAuth.csrfToken },
      payload: {
        correction_type: 'adjust_count_note',
        count_delta: -1,
        rationale: 'Viewer denied'
      }
    });
    expect(viewerPost.statusCode).toBe(403);

    const outsiderAuth = await loginAs(app, 'outsider-p11@local.dev', 'Password12345!');
    const outsiderGet = await app.inject({
      method: 'GET',
      url: `/api/v1/analysis-results/${resultId}/corrections`,
      headers: { cookie: outsiderAuth.cookie }
    });
    expect(outsiderGet.statusCode).toBe(404);
  });
});
