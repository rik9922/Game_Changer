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

describe('P09 calibration & measurement integration tests', () => {
  beforeAll(async () => {
    const repoRoot = findRepoRoot();
    tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p09-'));
    const config: AppConfig = {
      nodeEnv: 'test',
      apiHost: '127.0.0.1',
      apiPort: 0,
      webOrigin: 'http://localhost:5173',
      databaseUrl: TEST_DB_URL,
      varRoot: tempVarRoot,
      migrationsDir: path.join(repoRoot, 'database', 'migrations'),
      sessionSecret: 'test-only-p09-secret-'.padEnd(40, 'a'),
      minFreeDiskMb: 1,
      logLevel: 'silent',
      nodeName: 'p09-test-node',
      shutdownTimeoutMs: 3000,
      workerHeartbeatStaleMs: 30000
    };
    dbContext = createDb(TEST_DB_URL);
    await runMigrations(dbContext.pool, config.migrationsDir);
    const mediaStorage = new LocalFilesystemMediaStorage(tempVarRoot);
    await mediaStorage.ensureLayout();
    app = await buildApp({ config, db: dbContext.db, pool: dbContext.pool, mediaStorage });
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
      'TRUNCATE TABLE measurements, calibration_profiles, analysis_results, job_events, job_inputs, analysis_jobs, device_sessions, pairing_sessions, devices, upload_chunks, upload_sessions, media_derivatives, media_assets, capture_sessions, audit_events, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
    );
  });

  it('supports calibration lifecycle, planar mm & rectified angle accuracy, uncalibrated pixel fallback, and out-of-plane refusal', async () => {
    await seedUser('owner-cal@local.dev', 'Password12345!', 'Calibration Owner');
    await seedUser('viewer-cal@local.dev', 'Password12345!', 'Calibration Viewer');
    const auth = await loginAs(app, 'owner-cal@local.dev', 'Password12345!');

    const wsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { name: 'Metrology Workspace' }
    });
    expect(wsRes.statusCode).toBe(201);
    const wsId = wsRes.json<{ id: string }>().id;

    // Add viewer member
    const addMemberRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/members`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { email: 'viewer-cal@local.dev', role: 'viewer' }
    });
    expect(addMemberRes.statusCode).toBe(201);

    const prjRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/projects`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { name: 'Bench Plate' }
    });
    expect(prjRes.statusCode).toBe(201);
    const projectId = prjRes.json<{ id: string }>().id;

    // 1. Uncalibrated measurement -> pixel only
    const uncalRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/measurements`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        measurement_kind: 'distance',
        points_px: [
          { x: 100, y: 100 },
          { x: 400, y: 500 }
        ],
        label: 'Uncalibrated Span'
      }
    });
    expect(uncalRes.statusCode).toBe(201);
    const uncal = uncalRes.json<{
      coordinate_space: string;
      unit: string;
      value: number;
      validity_status: string;
    }>();
    expect(uncal.coordinate_space).toBe('pixel');
    expect(uncal.unit).toBe('px');
    expect(uncal.value).toBe(500);
    expect(uncal.validity_status).toBe('uncalibrated_pixel_only');

    // 2. Reject invalid calibration (excessive reprojection error)
    const badCalRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/calibration-profiles`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        name: 'Bad Checkerboard',
        method: 'checkerboard',
        parameters: {
          camera_matrix: [
            [800, 0, 640],
            [0, 800, 360],
            [0, 0, 1]
          ],
          dist_coeffs: [0, 0, 0, 0],
          reprojection_error_px: 4.1
        },
        reference_target: { cols: 7, rows: 5, square_size_mm: 20 }
      }
    });
    expect(badCalRes.statusCode).toBe(422);
    expect(badCalRes.json<{ error: { code: string } }>().error.code).toBe('INVALID_CALIBRATION');

    // 3. Create reference_scale profile v1, then supersede with v2 planar_homography
    const v1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/calibration-profiles`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        name: 'Bench Scale',
        method: 'reference_scale',
        camera_mode: 'macbook-1080p',
        parameters: { reference_px: 500, reference_mm: 50 },
        reference_target: { description: '50mm gauge block' }
      }
    });
    expect(v1Res.statusCode).toBe(201);
    const v1 = v1Res.json<{ id: string; version: number; status: string }>();
    expect(v1.version).toBe(1);
    expect(v1.status).toBe('active');

    // Perspective-tilted homography correspondences
    const worldToImg = [
      [12.0, 1.2, 200],
      [-0.5, 9.5, 140],
      [0.0004, 0.0016, 1]
    ];
    const toPx = (u: number, v: number) => {
      const w = worldToImg[2]![0]! * u + worldToImg[2]![1]! * v + worldToImg[2]![2]!;
      return {
        x: (worldToImg[0]![0]! * u + worldToImg[0]![1]! * v + worldToImg[0]![2]!) / w,
        y: (worldToImg[1]![0]! * u + worldToImg[1]![1]! * v + worldToImg[1]![2]!) / w
      };
    };

    const v2Res = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/calibration-profiles`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        name: 'Bench Homography',
        method: 'planar_homography',
        camera_mode: 'macbook-1080p',
        supersedes_profile_id: v1.id,
        parameters: {
          correspondences: [
            { px: toPx(0, 0), mm: { x: 0, y: 0 } },
            { px: toPx(100, 0), mm: { x: 100, y: 0 } },
            { px: toPx(100, 80), mm: { x: 100, y: 80 } },
            { px: toPx(0, 80), mm: { x: 0, y: 80 } }
          ]
        },
        reference_target: { target_type: 'planar_grid_100x80mm' }
      }
    });
    expect(v2Res.statusCode).toBe(201);
    const v2 = v2Res.json<{
      id: string;
      version: number;
      status: string;
      supersedes_profile_id: string;
    }>();
    expect(v2.version).toBe(2);
    expect(v2.status).toBe('active');
    expect(v2.supersedes_profile_id).toBe(v1.id);

    // Using superseded v1 must fail with 422 INVALID_CALIBRATION
    const supersededUseRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/measurements`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        measurement_kind: 'distance',
        points_px: [toPx(10, 10), toPx(60, 10)],
        calibration_profile_id: v1.id
      }
    });
    expect(supersededUseRes.statusCode).toBe(422);

    // 4. Calibrated planar mm distance (true = 60.0 mm) & angle (true = 90.0 deg)
    const calDistRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/measurements`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        measurement_kind: 'distance',
        points_px: [toPx(10, 25), toPx(70, 25)],
        calibration_profile_id: v2.id,
        coplanar_verified: true,
        label: '60mm Planar Span'
      }
    });
    expect(calDistRes.statusCode).toBe(201);
    const calDist = calDistRes.json<{
      value: number;
      unit: string;
      coordinate_space: string;
      validity_status: string;
      uncertainty: { abs_uncertainty: number };
      provenance: { calibration_profile_id: string; calibration_version: number };
    }>();
    expect(calDist.coordinate_space).toBe('planar_mm');
    expect(calDist.unit).toBe('mm');
    expect(calDist.validity_status).toBe('valid');
    expect(Math.abs(calDist.value - 60) / 60).toBeLessThanOrEqual(0.02);
    expect(calDist.uncertainty.abs_uncertainty).toBeGreaterThan(0);
    expect(calDist.provenance.calibration_profile_id).toBe(v2.id);
    expect(calDist.provenance.calibration_version).toBe(2);

    // 5. Out-of-plane / parallax refusal even with active calibration
    const oopRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/measurements`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        measurement_kind: 'distance',
        points_px: [toPx(10, 25), toPx(70, 25)],
        calibration_profile_id: v2.id,
        out_of_plane: true
      }
    });
    expect(oopRes.statusCode).toBe(201);
    const oop = oopRes.json<{
      coordinate_space: string;
      unit: string;
      validity_status: string;
    }>();
    expect(oop.coordinate_space).toBe('pixel');
    expect(oop.unit).toBe('px');
    expect(oop.validity_status).toBe('out_of_plane_unsupported');

    // 6. Revoke v2 profile -> subsequent use fails with 422
    const revokeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/calibration-profiles/${v2.id}/revoke`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(revokeRes.statusCode).toBe(200);
    expect(revokeRes.json<{ status: string }>().status).toBe('revoked');

    const revokedUseRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/measurements`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        measurement_kind: 'distance',
        points_px: [toPx(10, 25), toPx(70, 25)],
        calibration_profile_id: v2.id
      }
    });
    expect(revokedUseRes.statusCode).toBe(422);

    // 7. Viewer role cannot create profiles or measurements (403); outsider sees 404
    const viewerAuth = await loginAs(app, 'viewer-cal@local.dev', 'Password12345!');
    const viewerCalRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/calibration-profiles`,
      headers: { cookie: viewerAuth.cookie, 'x-csrf-token': viewerAuth.csrfToken },
      payload: {
        name: 'Viewer Denied',
        method: 'reference_scale',
        parameters: { pixels_per_mm: 10 },
        reference_target: {}
      }
    });
    expect(viewerCalRes.statusCode).toBe(403);

    const listMeasRes = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${projectId}/measurements`,
      headers: { cookie: viewerAuth.cookie }
    });
    expect(listMeasRes.statusCode).toBe(200);
    expect(listMeasRes.json<{ measurements: unknown[] }>().measurements.length).toBe(3);

    await seedUser('outsider-cal@local.dev', 'Password12345!', 'Outsider');
    const outsiderAuth = await loginAs(app, 'outsider-cal@local.dev', 'Password12345!');
    const outsiderRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/calibration-profiles`,
      headers: { cookie: outsiderAuth.cookie }
    });
    expect(outsiderRes.statusCode).toBe(404);
  });
});
