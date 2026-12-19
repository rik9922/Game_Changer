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
import { deviceSessions, devices, mediaAssets, users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';
import { makeValidPngBuffer } from './helpers/test-media.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';

let dbContext: DbContext;
let app: FastifyInstance;
let mediaStorage: LocalFilesystemMediaStorage;
let tempVarRoot: string;

function extractCookieValue(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  if (!first) throw new Error('Missing Set-Cookie header');
  const pair = first.split(';')[0];
  if (!pair) throw new Error('Malformed Set-Cookie header');
  return pair;
}

describe('P69 frame suitability advisor & A/B version comparison integration tests', () => {
  beforeAll(async () => {
    const repoRoot = findRepoRoot();
    tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p69-'));
    const config: AppConfig = {
      nodeEnv: 'test',
      apiHost: '127.0.0.1',
      apiPort: 0,
      webOrigin: 'http://localhost:5173',
      databaseUrl: TEST_DB_URL,
      varRoot: tempVarRoot,
      migrationsDir: path.join(repoRoot, 'database', 'migrations'),
      sessionSecret: 'test-only-p69-secret-'.padEnd(40, 'b'),
      minFreeDiskMb: 1,
      logLevel: 'silent',
      nodeName: 'p69-test-node',
      shutdownTimeoutMs: 3000,
      workerHeartbeatStaleMs: 30000
    };
    dbContext = createDb(TEST_DB_URL);
    await runMigrations(dbContext.pool, config.migrationsDir);
    mediaStorage = new LocalFilesystemMediaStorage(tempVarRoot);
    await mediaStorage.ensureLayout();
    app = await buildApp({
      config,
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      workerAuthToken: 'worker-p69-local-credential-v1'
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

  it('enforces auth & workspace isolation and runs real advise + compare-versions on microscopy@0.1.0 vs 0.2.0', async () => {
    const ownerEmail = `p69-owner-${crypto.randomUUID().slice(0, 8)}@local.dev`;
    const otherEmail = `p69-other-${crypto.randomUUID().slice(0, 8)}@local.dev`;
    const ownerId = `usr_${crypto.randomUUID()}`;
    const otherId = `usr_${crypto.randomUUID()}`;
    const pwHash = await hashPassword('Password12345!');
    await dbContext.db.insert(users).values([
      {
        id: ownerId,
        email: ownerEmail,
        displayName: 'P69 Owner',
        passwordHash: pwHash,
        status: 'active'
      },
      {
        id: otherId,
        email: otherEmail,
        displayName: 'P69 Outsider',
        passwordHash: pwHash,
        status: 'active'
      }
    ]);

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/session',
      payload: { email: ownerEmail, password: 'Password12345!' }
    });
    expect(loginRes.statusCode).toBe(200);
    const cookie = extractCookieValue(loginRes.headers['set-cookie']);
    const csrf = loginRes.json<{ csrf_token: string }>().csrf_token;

    const otherLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/session',
      payload: { email: otherEmail, password: 'Password12345!' }
    });
    expect(otherLogin.statusCode).toBe(200);
    const otherCookie = extractCookieValue(otherLogin.headers['set-cookie']);
    const otherCsrf = otherLogin.json<{ csrf_token: string }>().csrf_token;

    const wsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie, 'x-csrf-token': csrf },
      payload: { name: 'P69 Advisor Lab' }
    });
    expect(wsRes.statusCode).toBe(201);
    const wsId = wsRes.json().id as string;

    const projRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/projects`,
      headers: { cookie, 'x-csrf-token': csrf },
      payload: { name: 'P69 Morphology Project' }
    });
    expect(projRes.statusCode).toBe(201);
    const projectId = projRes.json().id as string;

    const assetId = `ast_${crypto.randomUUID()}`;
    const pngBuf = makeValidPngBuffer(160, 120);
    const sha256 = crypto.createHash('sha256').update(pngBuf).digest('hex');
    const storageKey = mediaStorage.buildOriginalKey(assetId, 'png');
    await fs.mkdir(path.dirname(mediaStorage.resolveAbsolutePath(storageKey)), { recursive: true });
    await fs.writeFile(mediaStorage.resolveAbsolutePath(storageKey), pngBuf);

    await dbContext.db.insert(mediaAssets).values({
      id: assetId,
      workspaceId: wsId,
      projectId,
      state: 'ready',
      assetKind: 'image',
      mimeType: 'image/png',
      originalFilename: 'sample_frame.png',
      storageKey,
      byteSize: pngBuf.length,
      sha256,
      width: 160,
      height: 120
    });

    // Unauthenticated rejected
    const unauth = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/task-packs/advise`,
      payload: { asset_id: assetId }
    });
    expect(unauth.statusCode).toBe(401);

    // Cross-workspace outsider denied (non-enumerating 404)
    const denied = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/task-packs/advise`,
      headers: { cookie: otherCookie, 'x-csrf-token': otherCsrf },
      payload: { asset_id: assetId }
    });
    expect(denied.statusCode).toBe(404);

    // Real advise call
    const advRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/task-packs/advise`,
      headers: { cookie, 'x-csrf-token': csrf },
      payload: { asset_id: assetId, task_pack_id: 'microscopy-materials-morphology' }
    });
    expect(advRes.statusCode).toBe(200);
    const adv = advRes.json();
    expect(adv.schema_version).toBe('p69.frame_suitability_advisory.v1');
    expect(adv.evidence_type).toBe('heuristic_capture_advisory');
    expect(adv.recommendations[0].task_pack_id).toBe('microscopy-materials-morphology');

    // Non-existent version returns 404
    const missingVer = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/task-packs/compare-versions`,
      headers: { cookie, 'x-csrf-token': csrf },
      payload: {
        asset_id: assetId,
        task_pack_id: 'microscopy-materials-morphology',
        version_a: '0.1.0',
        version_b: '9.9.9'
      }
    });
    expect(missingVer.statusCode).toBe(404);

    // Real read-only A/B version comparison
    const cmpRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/task-packs/compare-versions`,
      headers: { cookie, 'x-csrf-token': csrf },
      payload: {
        asset_id: assetId,
        task_pack_id: 'microscopy-materials-morphology',
        version_a: '0.1.0',
        version_b: '0.2.0'
      }
    });
    expect(cmpRes.statusCode).toBe(200);
    const cmp = cmpRes.json();
    expect(cmp.schema_version).toBe('p69.task_pack_version_comparison.v1');
    expect(cmp.version_a.task_pack_version).toBe('0.1.0');
    expect(cmp.version_b.task_pack_version).toBe('0.2.0');

    // P71 live-frame suitability endpoint checks
    const liveUnauth = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/live/advise-frame`,
      payload: { image_base64: pngBuf.toString('base64') }
    });
    expect(liveUnauth.statusCode).toBe(401);

    const liveOutsider = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/live/advise-frame`,
      headers: { cookie: otherCookie, 'x-csrf-token': otherCsrf },
      payload: { image_base64: pngBuf.toString('base64') }
    });
    expect(liveOutsider.statusCode).toBe(404);

    const liveBadMime = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/live/advise-frame`,
      headers: { cookie, 'x-csrf-token': csrf },
      payload: { image_base64: Buffer.from('not-an-image-payload-bytes').toString('base64') }
    });
    expect(liveBadMime.statusCode).toBe(422);

    const liveOk = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/live/advise-frame`,
      headers: { cookie, 'x-csrf-token': csrf },
      payload: {
        image_base64: pngBuf.toString('base64'),
        task_pack_id: 'microscopy-materials-morphology'
      }
    });
    expect(liveOk.statusCode).toBe(200);
    expect(liveOk.json().schema_version).toBe('p69.frame_suitability_advisory.v1');
    expect(liveOk.json().evidence_type).toBe('heuristic_capture_advisory');

    // P73 paired mobile device Bearer auth on /live/advise-frame
    const devId = `dev_${crypto.randomUUID()}`;
    const otherDevId = `dev_${crypto.randomUUID()}`;
    const rawDevToken = `tok_${crypto.randomBytes(24).toString('hex')}`;
    const rawOtherDevToken = `tok_${crypto.randomBytes(24).toString('hex')}`;
    const tokHash = crypto.createHash('sha256').update(rawDevToken).digest('hex');
    const otherTokHash = crypto.createHash('sha256').update(rawOtherDevToken).digest('hex');
    const otherWsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: otherCookie, 'x-csrf-token': otherCsrf },
      payload: { name: 'P73 Other Workspace' }
    });
    const otherWsId = otherWsRes.json().id as string;

    await dbContext.db.insert(devices).values([
      {
        id: devId,
        workspaceId: wsId,
        pairedBy: ownerId,
        label: 'P73 Phone',
        platform: 'mobile-web',
        status: 'active'
      },
      {
        id: otherDevId,
        workspaceId: otherWsId,
        pairedBy: otherId,
        label: 'P73 Outsider Phone',
        platform: 'mobile-web',
        status: 'active'
      }
    ]);
    await dbContext.db.insert(deviceSessions).values([
      {
        id: `dvs_${crypto.randomUUID()}`,
        deviceId: devId,
        workspaceId: wsId,
        sessionHash: tokHash,
        expiresAt: new Date(Date.now() + 3_600_000)
      },
      {
        id: `dvs_${crypto.randomUUID()}`,
        deviceId: otherDevId,
        workspaceId: otherWsId,
        sessionHash: otherTokHash,
        expiresAt: new Date(Date.now() + 3_600_000)
      }
    ]);

    const devOk = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/live/advise-frame`,
      headers: { authorization: `Bearer ${rawDevToken}` },
      payload: {
        image_base64: pngBuf.toString('base64'),
        task_pack_id: 'microscopy-materials-morphology'
      }
    });
    expect(devOk.statusCode).toBe(200);
    expect(devOk.json().evidence_type).toBe('heuristic_capture_advisory');

    const devCrossWs = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/live/advise-frame`,
      headers: { authorization: `Bearer ${rawOtherDevToken}` },
      payload: { image_base64: pngBuf.toString('base64') }
    });
    expect(devCrossWs.statusCode).toBe(404);
  });
});
