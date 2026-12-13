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
import {
  analysisJobs,
  analysisResults,
  captureSessions,
  devices,
  mediaAssets,
  qualityAssessments,
  qualityProfiles,
  reviewRecords,
  taskPacks,
  users
} from '../src/db/schema.js';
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

describe('P34 physical calibration & measurement validation integration tests', () => {
  beforeAll(async () => {
    const repoRoot = findRepoRoot();
    tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p34-'));
    const config: AppConfig = {
      nodeEnv: 'test',
      apiHost: '127.0.0.1',
      apiPort: 0,
      webOrigin: 'http://localhost:5173',
      databaseUrl: TEST_DB_URL,
      varRoot: tempVarRoot,
      migrationsDir: path.join(repoRoot, 'database', 'migrations'),
      sessionSecret: 'test-only-p34-secret-'.padEnd(40, 'a'),
      minFreeDiskMb: 1,
      logLevel: 'silent',
      nodeName: 'p34-test-node',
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
      'TRUNCATE TABLE measurements, calibration_profiles, review_records, analysis_results, job_events, job_inputs, analysis_jobs, quality_assessments, quality_profiles, device_sessions, pairing_sessions, devices, upload_chunks, upload_sessions, media_derivatives, media_assets, capture_sessions, audit_events, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
    );
  });

  it('enforces server-verified calibration locking, provenance, quality uncertainty inflation, and physical benchmark gate rules', async () => {
    const ownerId = await seedUser('owner-p34@local.dev', 'Password12345!', 'P34 Owner');
    await seedUser('viewer-p34@local.dev', 'Password12345!', 'P34 Viewer');
    const auth = await loginAs(app, 'owner-p34@local.dev', 'Password12345!');

    const wsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { name: 'P34 Metrology Lab' }
    });
    expect(wsRes.statusCode).toBe(201);
    const wsId = wsRes.json<{ id: string }>().id;

    const addViewer = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/members`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { email: 'viewer-p34@local.dev', role: 'viewer' }
    });
    expect(addViewer.statusCode).toBe(201);

    const prjRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/projects`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { name: 'P34 Inspection Line' }
    });
    expect(prjRes.statusCode).toBe(201);
    const projectId = prjRes.json<{ id: string }>().id;

    // Seed two devices + capture sessions + verified assets + quality assessment + review record
    const devAResId = `dev_${crypto.randomUUID()}`;
    const devBResId = `dev_${crypto.randomUUID()}`;
    await dbContext.db.insert(devices).values([
      {
        id: devAResId,
        workspaceId: wsId,
        label: 'Bench Camera A',
        platform: 'macos',
        browser: 'chrome',
        pairedBy: ownerId
      },
      {
        id: devBResId,
        workspaceId: wsId,
        label: 'Mobile Camera B',
        platform: 'ios',
        browser: 'safari',
        pairedBy: ownerId
      }
    ]);

    const capA = `cap_${crypto.randomUUID()}`;
    const capB = `cap_${crypto.randomUUID()}`;
    await dbContext.db.insert(captureSessions).values([
      { id: capA, workspaceId: wsId, projectId, deviceId: devAResId, operatorUserId: ownerId },
      { id: capB, workspaceId: wsId, projectId, deviceId: devBResId, operatorUserId: ownerId }
    ]);

    const assetGoodId = `ast_${crypto.randomUUID()}`;
    const assetWrongResId = `ast_${crypto.randomUUID()}`;
    const assetWrongDevId = `ast_${crypto.randomUUID()}`;
    const now = new Date();
    await dbContext.db.insert(mediaAssets).values([
      {
        id: assetGoodId,
        workspaceId: wsId,
        projectId,
        captureSessionId: capA,
        assetKind: 'image',
        storageKey: `ws/${wsId}/${assetGoodId}.png`,
        originalFilename: 'cal_good.png',
        mimeType: 'image/png',
        byteSize: 1024,
        sha256: 'a'.repeat(64),
        width: 1280,
        height: 720,
        state: 'ready',
        verifiedProbedAt: now
      },
      {
        id: assetWrongResId,
        workspaceId: wsId,
        projectId,
        captureSessionId: capA,
        assetKind: 'image',
        storageKey: `ws/${wsId}/${assetWrongResId}.png`,
        originalFilename: 'cal_wrong_res.png',
        mimeType: 'image/png',
        byteSize: 1024,
        sha256: 'b'.repeat(64),
        width: 640,
        height: 480,
        state: 'ready',
        verifiedProbedAt: now
      },
      {
        id: assetWrongDevId,
        workspaceId: wsId,
        projectId,
        captureSessionId: capB,
        assetKind: 'image',
        storageKey: `ws/${wsId}/${assetWrongDevId}.png`,
        originalFilename: 'cal_wrong_dev.png',
        mimeType: 'image/png',
        byteSize: 1024,
        sha256: 'c'.repeat(64),
        width: 1280,
        height: 720,
        state: 'ready',
        verifiedProbedAt: now
      }
    ]);

    // Ensure taskPack row exists and seed failed quality_assessment + approved review record
    const existingPackRows = await dbContext.db
      .select({ id: taskPacks.id })
      .from(taskPacks)
      .limit(1);
    const taskPackId = existingPackRows[0]?.id ?? 'baseline-inspection';
    if (!existingPackRows[0]) {
      await dbContext.db.insert(taskPacks).values({
        id: taskPackId,
        displayName: 'Baseline Inspection',
        description: 'Baseline inspection task pack',
        domain: 'general_inspection',
        publisher: 'local-platform',
        currentStatus: 'enabled'
      });
    }

    const qProfId = `qprof_${crypto.randomUUID()}`;
    await dbContext.db.insert(qualityProfiles).values({
      id: qProfId,
      workspaceId: wsId,
      taskPackId,
      name: 'P34 Strict Quality Profile',
      version: 1,
      thresholdsJson: { blur_laplacian_min: 50 },
      profileSha256: 'd'.repeat(64),
      createdByUserId: ownerId
    });
    await dbContext.db.insert(qualityAssessments).values({
      id: `qa_${crypto.randomUUID()}`,
      workspaceId: wsId,
      projectId,
      assetId: assetGoodId,
      qualityProfileId: qProfId,
      qualityProfileVersion: 1,
      qualityProfileSha256: 'd'.repeat(64),
      verdict: 'fail',
      metricsJson: { blur_laplacian: 8.4 },
      assessmentVersion: 'p34-qa-1'
    });

    const seedJobId = `job_${crypto.randomUUID()}`;
    const seedResultId = `res_${crypto.randomUUID()}`;
    await dbContext.db.insert(analysisJobs).values({
      id: seedJobId,
      workspaceId: wsId,
      projectId,
      taskPackId: 'baseline-inspection',
      taskPackVersion: '0.1.0',
      state: 'succeeded',
      priority: 5,
      idempotencyKey: `idem-${seedJobId}`,
      requestedBy: ownerId
    });
    await dbContext.db.insert(analysisResults).values({
      id: seedResultId,
      jobId: seedJobId,
      workspaceId: wsId,
      projectId,
      status: 'complete',
      payloadJson: { detected_region_count: 1 }
    });
    await dbContext.db.insert(reviewRecords).values({
      id: `rev_${crypto.randomUUID()}`,
      resultId: seedResultId,
      workspaceId: wsId,
      projectId,
      reviewerUserId: ownerId,
      decision: 'approved',
      rationale: 'Verified for P34 measurement test',
      provenanceSnapshotSha256: 'e'.repeat(64),
      revision: 1
    });

    // 1. Degenerate negative reference_target rejected with 422 INVALID_CALIBRATION
    const badTargetRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/calibration-profiles`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        name: 'Bad Target Scale',
        device_id: devAResId,
        method: 'reference_scale',
        parameters: { pixels_per_mm: 10 },
        reference_target: { known_length_mm: -20 }
      }
    });
    expect(badTargetRes.statusCode).toBe(422);
    expect(badTargetRes.json<{ error: { code: string } }>().error.code).toBe('INVALID_CALIBRATION');

    // 2. Create active calibration locked to devA + 1280x720 and expired calibration
    const activeCalRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/calibration-profiles`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        name: 'DevA 1080/720 Calibrated Planar',
        device_id: devAResId,
        method: 'reference_scale',
        camera_mode: '720p-bench',
        parameters: {
          pixels_per_mm: 10,
          image_size: { width: 1280, height: 720 }
        },
        reference_target: { known_length_mm: 50, working_distance_mm: 320 }
      }
    });
    expect(activeCalRes.statusCode).toBe(201);
    const activeCalId = activeCalRes.json<{ id: string }>().id;

    const expiredCalRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/calibration-profiles`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        name: 'Expired Scale',
        method: 'reference_scale',
        parameters: { pixels_per_mm: 10 },
        reference_target: { known_length_mm: 20 },
        valid_until: '2020-01-01T00:00:00.000Z'
      }
    });
    expect(expiredCalRes.statusCode).toBe(201);
    const expiredCalId = expiredCalRes.json<{ id: string }>().id;

    // 3. Reject device mismatch and resolution mismatch on measurements and jobs
    const wrongDevMeas = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/measurements`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        measurement_kind: 'distance',
        points_px: [
          { x: 100, y: 100 },
          { x: 300, y: 100 }
        ],
        media_asset_id: assetWrongDevId,
        calibration_profile_id: activeCalId
      }
    });
    expect(wrongDevMeas.statusCode).toBe(422);

    const wrongResMeas = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/measurements`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        measurement_kind: 'distance',
        points_px: [
          { x: 100, y: 100 },
          { x: 300, y: 100 }
        ],
        media_asset_id: assetWrongResId,
        calibration_profile_id: activeCalId
      }
    });
    expect(wrongResMeas.statusCode).toBe(422);

    // 4. Measurement on assetGoodId with failed quality assessment & approved review record
    const measRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/measurements`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        measurement_kind: 'distance',
        points_px: [
          { x: 100, y: 100 },
          { x: 300, y: 100 }
        ],
        media_asset_id: assetGoodId,
        result_id: seedResultId,
        calibration_profile_id: activeCalId,
        coplanar_verified: true,
        working_distance_mm: 320,
        viewing_angle_deg: 0
      }
    });
    expect(measRes.statusCode).toBe(201);
    const measBody = measRes.json<{
      value: number;
      coordinate_space: string;
      uncertainty: { quality_inflation_factor: number; pixel_localization_sigma_px: number };
      provenance: {
        measurement_coordinate_system: string;
        quality_flags: string[];
        review_status: string;
        capture_geometry: { working_distance_mm: number; viewing_angle_deg: number };
      };
    }>();
    expect(measBody.value).toBe(20);
    expect(measBody.coordinate_space).toBe('planar_mm');
    expect(measBody.uncertainty.quality_inflation_factor).toBe(2);
    expect(measBody.uncertainty.pixel_localization_sigma_px).toBe(1);
    expect(measBody.provenance.measurement_coordinate_system).toBe('calibrated_planar');
    expect(measBody.provenance.quality_flags).toContain('capture_quality_failed');
    expect(measBody.provenance.review_status).toBe('approved');
    expect(measBody.provenance.capture_geometry.working_distance_mm).toBe(320);

    // 5. Job submission strips unverified raw client scales & rejects expired/mismatched profiles
    const rawJobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [assetGoodId],
        idempotency_key: `req_${crypto.randomUUID()}`,
        parameters: { calibration: { scale_mm_per_px: 0.05, pixels_per_mm: 20 } }
      }
    });
    expect(rawJobRes.statusCode).toBe(201);
    expect(
      rawJobRes.json<{ parameters: Record<string, unknown> }>().parameters.calibration
    ).toBeUndefined();

    const expiredJobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [assetGoodId],
        calibration_profile_id: expiredCalId,
        idempotency_key: `req_${crypto.randomUUID()}`
      }
    });
    expect(expiredJobRes.statusCode).toBe(409);

    const wrongDevJobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [assetWrongDevId],
        calibration_profile_id: activeCalId,
        idempotency_key: `req_${crypto.randomUUID()}`
      }
    });
    expect(wrongDevJobRes.statusCode).toBe(422);

    const verifiedJobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [assetGoodId],
        calibration_profile_id: activeCalId,
        idempotency_key: `req_${crypto.randomUUID()}`
      }
    });
    expect(verifiedJobRes.statusCode).toBe(201);
    const verifiedJob = verifiedJobRes.json<{
      parameters: { calibration?: { calibration_verified_server?: boolean; device_id?: string } };
    }>();
    expect(verifiedJob.parameters.calibration?.calibration_verified_server).toBe(true);
    expect(verifiedJob.parameters.calibration?.device_id).toBe(devAResId);

    // 6. Physical benchmark endpoint enforces synthetic_only gate and RBAC
    const benchRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/calibration-benchmark`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        calibration_profile_id: activeCalId,
        synthetic_only: true,
        samples: [
          {
            sample_id: 'syn-1',
            condition: 'center',
            repeat_group: 'rg-1',
            measured_mm: 25.02,
            ground_truth_caliper_mm: 25.0,
            uncertainty_mm: 0.12
          },
          {
            sample_id: 'syn-2',
            condition: 'center',
            repeat_group: 'rg-1',
            measured_mm: 25.06,
            ground_truth_caliper_mm: 25.0,
            uncertainty_mm: 0.12
          },
          {
            sample_id: 'syn-oop',
            condition: 'out_of_plane',
            invalid_calibration_expected: true,
            invalid_calibration_rejected: true
          }
        ]
      }
    });
    expect(benchRes.statusCode).toBe(200);
    const bench = benchRes.json<{
      synthetic_only: boolean;
      qualifies_p34_physical_gate: boolean;
      classification: string;
      within_tolerance: boolean;
      invalid_calibration_rejection_rate: number;
    }>();
    expect(bench.synthetic_only).toBe(true);
    expect(bench.qualifies_p34_physical_gate).toBe(false);
    expect(bench.classification).toBe('SYNTHETIC_DEBUG_ONLY');
    expect(bench.within_tolerance).toBe(true);
    expect(bench.invalid_calibration_rejection_rate).toBe(1);

    const expiredPhysicalBenchRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/calibration-benchmark`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        calibration_profile_id: expiredCalId,
        synthetic_only: false,
        samples: [
          {
            sample_id: 'phys-exp-1',
            condition: 'center',
            measured_mm: 25.0,
            ground_truth_caliper_mm: 25.0
          }
        ]
      }
    });
    expect(expiredPhysicalBenchRes.statusCode).toBe(422);
    expect(expiredPhysicalBenchRes.json<{ error: { code: string } }>().error.code).toBe(
      'INVALID_CALIBRATION'
    );

    const viewerAuth = await loginAs(app, 'viewer-p34@local.dev', 'Password12345!');
    const viewerBenchRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/calibration-benchmark`,
      headers: { cookie: viewerAuth.cookie, 'x-csrf-token': viewerAuth.csrfToken },
      payload: {
        synthetic_only: true,
        samples: [{ sample_id: 'x', condition: 'center' }]
      }
    });
    expect(viewerBenchRes.statusCode).toBe(403);
  });
});
