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

let dbContext: DbContext;
let app: FastifyInstance;
let tempVarRoot: string;

function extractCookieValue(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  if (!first) throw new Error('Missing Set-Cookie header');
  const pair = first.split(';')[0];
  if (!pair) throw new Error('Malformed Set-Cookie header');
  return pair;
}

describe('P66 microscopy & materials lab morphology Task Pack integration tests', () => {
  beforeAll(async () => {
    const repoRoot = findRepoRoot();
    tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p66-'));
    const config: AppConfig = {
      nodeEnv: 'test',
      apiHost: '127.0.0.1',
      apiPort: 0,
      webOrigin: 'http://localhost:5173',
      databaseUrl: TEST_DB_URL,
      varRoot: tempVarRoot,
      migrationsDir: path.join(repoRoot, 'database', 'migrations'),
      sessionSecret: 'test-only-p66-secret-'.padEnd(40, 'a'),
      minFreeDiskMb: 1,
      logLevel: 'silent',
      nodeName: 'p66-test-node',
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
      workerAuthToken: 'worker-p66-local-credential-v1'
    });
  });

  afterAll(async () => {
    if (app) await app.close();
    if (dbContext) await dbContext.pool.end();
    if (tempVarRoot) await fs.rm(tempVarRoot, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await dbContext.pool.query(
      'TRUNCATE TABLE measurements, calibration_profiles, analysis_results, job_events, job_inputs, analysis_jobs, device_sessions, pairing_sessions, devices, upload_chunks, upload_sessions, media_derivatives, media_assets, capture_sessions, audit_events, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
    );
  });

  it('syncs microscopy-materials-morphology@0.1.0, validates schema, queues batch job, and launches live session', async () => {
    const email = `p66-owner-${crypto.randomUUID().slice(0, 8)}@local.dev`;
    const userId = `usr_${crypto.randomUUID()}`;
    await dbContext.db.insert(users).values({
      id: userId,
      email,
      displayName: 'P66 Lab Owner',
      passwordHash: await hashPassword('Password12345!'),
      status: 'active'
    });

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/session',
      payload: { email, password: 'Password12345!' }
    });
    expect(loginRes.statusCode).toBe(200);
    const cookie = extractCookieValue(loginRes.headers['set-cookie']);
    const csrf = loginRes.json<{ csrf_token: string }>().csrf_token;

    const wsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie, 'x-csrf-token': csrf },
      payload: { name: 'P66 Materials Microscopy Lab' }
    });
    expect(wsRes.statusCode).toBe(201);
    const wsId = wsRes.json<{ id: string }>().id;

    const prjRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/projects`,
      headers: { cookie, 'x-csrf-token': csrf },
      payload: { name: 'Zenodo SEM & Optical Morphology' }
    });
    expect(prjRes.statusCode).toBe(201);
    const projectId = prjRes.json<{ id: string }>().id;

    const packsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/task-packs',
      headers: { cookie }
    });
    expect(packsRes.statusCode).toBe(200);
    const packs = packsRes.json<{
      task_packs: Array<{
        id: string;
        domain: string;
        latest_version: {
          id: string;
          version: string;
          manifest_sha256: string;
          manifest: { execution: { adapter: string } };
        };
      }>;
    }>().task_packs;
    const morphPack = packs.find((p) => p.id === 'microscopy-materials-morphology');
    expect(morphPack).toBeDefined();
    expect(morphPack?.domain).toBe('materials');
    expect(morphPack?.latest_version.version).toBe('0.2.0');
    expect(morphPack?.latest_version.manifest.execution.adapter).toBe(
      'opencv_microscopy_morphology_v2'
    );

    const versionsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/task-packs/microscopy-materials-morphology/versions',
      headers: { cookie }
    });
    expect(versionsRes.statusCode).toBe(200);
    const versions = versionsRes.json<{
      versions: Array<{
        id: string;
        version: string;
        manifest_sha256: string;
        manifest: { execution: { adapter: string } };
      }>;
    }>().versions;
    const v010 = versions.find((v) => v.version === '0.1.0');
    const v020 = versions.find((v) => v.version === '0.2.0');
    expect(v010?.manifest.execution.adapter).toBe('opencv_microscopy_morphology');
    expect(v020?.manifest.execution.adapter).toBe('opencv_microscopy_morphology_v2');

    const bytes = makeValidPngBuffer(0x41, 64);
    const initRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/uploads`,
      headers: { cookie, 'x-csrf-token': csrf },
      payload: {
        original_filename: 'sem_micrograph.png',
        mime_type: 'image/png',
        expected_size: bytes.length,
        chunk_size: bytes.length
      }
    });
    expect(initRes.statusCode).toBe(201);
    const uploadId = initRes.json<{ id: string }>().id;

    const chunkRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/uploads/${uploadId}/chunks/0`,
      headers: { cookie, 'x-csrf-token': csrf, 'content-type': 'application/octet-stream' },
      payload: bytes
    });
    expect(chunkRes.statusCode).toBe(200);

    const finRes = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${uploadId}/finalize`,
      headers: { cookie, 'x-csrf-token': csrf },
      payload: {}
    });
    expect(finRes.statusCode).toBe(201);
    const assetId = finRes.json<{ asset: { id: string } }>().asset.id;

    // Invalid parameter rejected with 422
    const badJobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie, 'x-csrf-token': csrf },
      payload: {
        task_pack_id: 'microscopy-materials-morphology',
        task_pack_version: '0.2.0',
        input_asset_ids: [assetId],
        parameters: { stage_micrometer_um_per_px: -1 }
      }
    });
    expect(badJobRes.statusCode).toBe(422);

    // Valid batch job pinned to immutable 0.1.0 rollback returns 201
    const okJobV1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie, 'x-csrf-token': csrf },
      payload: {
        task_pack_id: 'microscopy-materials-morphology',
        task_pack_version: '0.1.0',
        input_asset_ids: [assetId],
        parameters: {
          background_polarity: 'auto',
          stage_micrometer_um_per_px: 0.5,
          stage_micrometer_verified: true
        }
      }
    });
    expect(okJobV1Res.statusCode).toBe(201);
    expect(okJobV1Res.json<{ task_pack_version_id: string }>().task_pack_version_id).toBe(v010?.id);

    // Valid batch job pinned to 0.2.0 latest returns 201
    const okJobV2Res = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie, 'x-csrf-token': csrf },
      payload: {
        task_pack_id: 'microscopy-materials-morphology',
        task_pack_version: '0.2.0',
        input_asset_ids: [assetId],
        parameters: {
          background_polarity: 'auto',
          illumination_flatten: true,
          fill_internal_holes: true,
          auto_min_area: true,
          stage_micrometer_um_per_px: 0.5,
          stage_micrometer_verified: true
        }
      }
    });
    expect(okJobV2Res.statusCode).toBe(201);
    expect(okJobV2Res.json<{ task_pack_version_id: string }>().task_pack_version_id).toBe(v020?.id);

    // Live session accepted on 0.2.0
    const liveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/live-sessions`,
      headers: { cookie, 'x-csrf-token': csrf },
      payload: {
        task_pack_id: 'microscopy-materials-morphology',
        task_pack_version: '0.2.0',
        source_label: 'Optical Microscope Stage Cam',
        config: {
          parameters: {
            background_polarity: 'auto',
            stage_micrometer_um_per_px: 0.5,
            stage_micrometer_verified: true,
            stage_micrometer_uncertainty_pct: 2.5
          }
        }
      }
    });
    expect(liveRes.statusCode).toBe(201);
    expect(liveRes.json<{ task_pack_id: string }>().task_pack_id).toBe(
      'microscopy-materials-morphology'
    );
  });
});
