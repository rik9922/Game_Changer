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
import { mediaAssets, users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';
import { makeValidPngBuffer } from './helpers/test-media.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';
const WORKER_HEADER_VALUE = 'worker-p16-local-credential-v1';

let dbContext: DbContext;
let app: FastifyInstance;
let tempVarRoot: string;
let mediaStorage: LocalFilesystemMediaStorage;

function makeTestConfig(varRoot: string): AppConfig {
  const repoRoot = findRepoRoot();
  return {
    nodeEnv: 'test',
    host: '127.0.0.1',
    port: 0,
    databaseUrl: TEST_DB_URL,
    varRoot,
    webOrigin: 'http://127.0.0.1:5173',
    sessionSecret: 'test-session-secret-0123456789abcdef',
    logLevel: 'silent',
    nodeName: 'p16-test-node',
    repoRoot,
    migrationsDir: path.join(repoRoot, 'database', 'migrations')
  };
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

async function uploadImage(
  targetApp: FastifyInstance,
  auth: { cookie: string; csrfToken: string },
  projectId: string,
  filename: string,
  bytes: Buffer
): Promise<{ id: string; sha256: string }> {
  const initRes = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/projects/${projectId}/uploads`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {
      original_filename: filename,
      mime_type: 'image/png',
      expected_size: bytes.byteLength,
      chunk_size: bytes.byteLength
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
    payload: bytes
  });

  const fin = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/uploads/${uploadId}/finalize`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {}
  });
  expect(fin.statusCode).toBe(201);
  return fin.json<{ asset: { id: string; sha256: string } }>().asset;
}

beforeAll(async () => {
  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p16-'));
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
    workerAuthToken: WORKER_HEADER_VALUE
  });
});

beforeEach(async () => {
  await dbContext.pool.query(
    'TRUNCATE TABLE restoration_runs, quality_assessments, media_retention_events, media_retention_holds, media_verification_jobs, sync_operation_receipts, annotation_drafts, export_artifacts, review_records, annotations, result_corrections, measurements, calibration_profiles, analysis_results, job_events, job_inputs, analysis_jobs, device_sessions, pairing_sessions, devices, media_derivatives, upload_chunks, upload_sessions, media_assets, capture_sessions, audit_events, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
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

describe('P16 Quality Assessment & Controlled Restoration integration tests', () => {
  it('enforces immutable versioned profiles via DB triggers, runs classical quality assessments & controlled restorations, blocks unvalidated planar_mm measurements, and links P12 provenance', async () => {
    await seedUser('q-owner@local.dev', 'owner-pass-123', 'QualityOwner');
    await seedUser('q-member@local.dev', 'member-pass-123', 'QualityMember');
    const owner = await loginAs(app, 'q-owner@local.dev', 'owner-pass-123');
    const member = await loginAs(app, 'q-member@local.dev', 'member-pass-123');

    const wsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: { name: 'Quality Lab WS' }
    });
    expect(wsRes.statusCode).toBe(201);
    const workspaceId = wsRes.json<{ id: string }>().id;

    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${workspaceId}/members`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: { email: 'q-member@local.dev', role: 'member' }
    });

    const prjRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${workspaceId}/projects`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: { name: 'Optics Project' }
    });
    const projectId = prjRes.json<{ id: string }>().id;

    // 1. Verify built-in global profiles exist & cannot be deprecated by workspace admins
    const builtinQps = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/quality-profiles?workspace_id=${workspaceId}`,
        headers: { cookie: owner.cookie }
      })
    ).json<{ profiles: Array<{ id: string; name: string; version: number; status: string }> }>()
      .profiles;
    expect(builtinQps.some((p) => p.id === 'qp_builtin_general_v1')).toBe(true);

    const depBuiltin = await app.inject({
      method: 'POST',
      url: '/api/v1/quality-profiles/qp_builtin_general_v1/deprecate',
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: {}
    });
    expect(depBuiltin.statusCode).toBe(403);

    // 2. Publish workspace quality profile v1 & v2 (members get 403)
    const memberPublish = await app.inject({
      method: 'POST',
      url: '/api/v1/quality-profiles',
      headers: { cookie: member.cookie, 'x-csrf-token': member.csrfToken },
      payload: {
        workspace_id: workspaceId,
        task_pack_id: 'baseline-inspection',
        name: 'custom-focus-gate',
        thresholds: { min_laplacian_var_warn: 50 }
      }
    });
    expect(memberPublish.statusCode).toBe(403);

    const qpV1 = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/quality-profiles',
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {
          workspace_id: workspaceId,
          task_pack_id: 'baseline-inspection',
          name: 'custom-focus-gate',
          thresholds: { min_laplacian_var_warn: 50, min_luminance_fail: 15 }
        }
      })
    ).json<{ id: string; version: number; profile_sha256: string }>();
    expect(qpV1.version).toBe(1);

    const qpV2 = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/quality-profiles',
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {
          workspace_id: workspaceId,
          task_pack_id: 'baseline-inspection',
          name: 'custom-focus-gate',
          thresholds: { min_laplacian_var_warn: 120, min_luminance_fail: 20 }
        }
      })
    ).json<{ id: string; version: number; profile_sha256: string }>();
    expect(qpV2.version).toBe(2);
    expect(qpV2.profile_sha256).not.toBe(qpV1.profile_sha256);

    // Direct SQL mutation/delete on quality_profiles & restoration_profiles blocked by triggers
    await expect(
      dbContext.pool.query(
        `UPDATE quality_profiles SET thresholds_json = '{"tampered":true}'::jsonb WHERE id = $1`,
        [qpV1.id]
      )
    ).rejects.toThrow(/immutable/i);
    await expect(
      dbContext.pool.query('DELETE FROM quality_profiles WHERE id = $1', [qpV1.id])
    ).rejects.toThrow(/immutable/i);

    // 3. Upload crisp checkerboard PNG vs uniform dark PNG and assess both
    const sharpAsset = await uploadImage(
      app,
      owner,
      projectId,
      'sharp_checker.png',
      makeValidPngBuffer(0x80, 0x80, { width: 128, height: 128, pattern: 'checker' })
    );
    const darkAsset = await uploadImage(
      app,
      owner,
      projectId,
      'dark_flat.png',
      makeValidPngBuffer(0x04, 0x04, { width: 96, height: 96, pattern: 'flat' })
    );

    const qaSharpRes = await app.inject({
      method: 'POST',
      url: `/api/v1/assets/${sharpAsset.id}/quality-assessments`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: { quality_profile_id: qpV1.id }
    });
    expect(qaSharpRes.statusCode).toBe(201);
    const qaSharp = qaSharpRes.json<{
      id: string;
      verdict: string;
      quality_profile_version: number;
      quality_profile_sha256: string;
      metrics: { laplacian_var: number };
    }>();
    expect(qaSharp.verdict).toBe('pass');
    expect(qaSharp.quality_profile_version).toBe(1);
    expect(qaSharp.metrics.laplacian_var).toBeGreaterThan(50);

    const qaDarkRes = await app.inject({
      method: 'POST',
      url: `/api/v1/assets/${darkAsset.id}/quality-assessments`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: { quality_profile_id: qpV1.id }
    });
    expect(qaDarkRes.statusCode).toBe(201);
    expect(qaDarkRes.json<{ verdict: string }>().verdict).toBe('fail');

    // Legacy unverified asset blocked from quality assessment (409 ASSET_REQUIRES_VERIFICATION)
    const legacyKey = mediaStorage.buildOriginalKey('ast_p16_legacy_001', 'png');
    const legacyStored = await mediaStorage.writeOriginalAtomic(
      legacyKey,
      makeValidPngBuffer(0x20, 0x20, { width: 64, height: 64 })
    );
    await dbContext.db.insert(mediaAssets).values({
      id: 'ast_p16_legacy_001',
      workspaceId,
      projectId,
      assetKind: 'image',
      storageKey: legacyKey,
      originalFilename: 'legacy_p16.png',
      mimeType: 'image/png',
      byteSize: legacyStored.byteSize,
      sha256: legacyStored.sha256,
      state: 'ready',
      verifiedProbedAt: null
    });
    const blockedLegacyQa = await app.inject({
      method: 'POST',
      url: '/api/v1/assets/ast_p16_legacy_001/quality-assessments',
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: { quality_profile_id: qpV1.id }
    });
    expect(blockedLegacyQa.statusCode).toBe(409);
    expect(blockedLegacyQa.json<{ error: { code: string } }>().error.code).toBe(
      'ASSET_REQUIRES_VERIFICATION'
    );

    // Deprecate qpV1 -> new assessment on qpV1 rejected (409), qpV2 still active, historical qaSharp intact
    const depV1 = await app.inject({
      method: 'POST',
      url: `/api/v1/quality-profiles/${qpV1.id}/deprecate`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: {}
    });
    expect(depV1.statusCode).toBe(200);
    expect(depV1.json<{ status: string }>().status).toBe('deprecated');

    const deprecatedUse = await app.inject({
      method: 'POST',
      url: `/api/v1/assets/${sharpAsset.id}/quality-assessments`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: { quality_profile_id: qpV1.id }
    });
    expect(deprecatedUse.statusCode).toBe(409);
    expect(deprecatedUse.json<{ error: { code: string } }>().error.code).toBe('PROFILE_DEPRECATED');

    // 4. Publish workspace restoration profile (unvalidated default=false AND validated version)
    const rpUnval = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/restoration-profiles',
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {
          workspace_id: workspaceId,
          name: 'custom-clahe-preview',
          operations: ['clahe_contrast'],
          allowed_for_quantitative_measurement: false
        }
      })
    ).json<{ id: string; version: number; allowed_for_quantitative_measurement: boolean }>();
    expect(rpUnval.allowed_for_quantitative_measurement).toBe(false);

    await expect(
      dbContext.pool.query(
        'UPDATE restoration_profiles SET allowed_for_quantitative_measurement = true WHERE id = $1',
        [rpUnval.id]
      )
    ).rejects.toThrow(/immutable/i);

    // Attempting allowed_for_quantitative_measurement=true without validation_evidence returns 400
    const missingEvidenceRp = await app.inject({
      method: 'POST',
      url: '/api/v1/restoration-profiles',
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: {
        workspace_id: workspaceId,
        name: 'validated-denoise',
        operations: ['denoise_bilateral'],
        allowed_for_quantitative_measurement: true
      }
    });
    expect(missingEvidenceRp.statusCode).toBe(400);

    const rpVal = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/restoration-profiles',
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {
          workspace_id: workspaceId,
          name: 'validated-denoise',
          operations: ['denoise_bilateral'],
          allowed_for_quantitative_measurement: true,
          validation_evidence: { benchmark: 'charuco-subpixel-2026', max_bias_mm: 0.015 }
        }
      })
    ).json<{ id: string }>();

    // Run unvalidated restoration on sharpAsset -> derivative ready & original SHA-256 untouched
    const restRes = await app.inject({
      method: 'POST',
      url: `/api/v1/assets/${sharpAsset.id}/restorations`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: { restoration_profile_id: rpUnval.id }
    });
    expect(restRes.statusCode).toBe(201);
    const restored = restRes.json<{
      run: {
        id: string;
        allowed_for_quantitative_measurement: boolean;
        caution_flags: string[];
        restoration_profile_sha256: string;
      };
      derivative: { id: string; derivative_kind: string; status: string };
    }>();
    expect(restored.derivative.derivative_kind).toBe('enhanced');
    expect(restored.derivative.status).toBe('ready');
    expect(restored.run.allowed_for_quantitative_measurement).toBe(false);
    expect(restored.run.caution_flags).toContain(
      'not_validated_for_quantitative_planar_mm_measurement'
    );

    const origVerify = await app.inject({
      method: 'GET',
      url: `/api/v1/assets/${sharpAsset.id}/verify`,
      headers: { cookie: owner.cookie }
    });
    expect(origVerify.json<{ valid: boolean; stored_sha256: string }>().stored_sha256).toBe(
      sharpAsset.sha256
    );
    expect(origVerify.json<{ valid: boolean }>().valid).toBe(true);

    // 5. Metrology safety gate: calibrated planar_mm measurement BLOCKED on unvalidated restoration derivative (422)
    const calRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${workspaceId}/calibration-profiles`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: {
        name: 'Scale 10px/mm',
        method: 'reference_scale',
        parameters: { pixels_per_mm: 10 },
        reference_target: { length_mm: 10 },
        uncertainty: { pixels_per_mm_sigma: 0.1 }
      }
    });
    expect(calRes.statusCode).toBe(201);
    const calProfileId = calRes.json<{ id: string }>().id;

    const blockedMeas = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/measurements`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: {
        measurement_kind: 'distance',
        points_px: [
          { x: 10, y: 10 },
          { x: 60, y: 10 }
        ],
        media_asset_id: sharpAsset.id,
        derivative_id: restored.derivative.id,
        restoration_run_id: restored.run.id,
        calibration_profile_id: calProfileId
      }
    });
    expect(blockedMeas.statusCode).toBe(422);
    expect(blockedMeas.json<{ error: { code: string } }>().error.code).toBe(
      'INVALID_UNVALIDATED_RESTORATION'
    );

    // Pixel-only measurement without calibration succeeds on unvalidated restoration
    const pixelMeas = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/measurements`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: {
        measurement_kind: 'distance',
        points_px: [
          { x: 10, y: 10 },
          { x: 60, y: 10 }
        ],
        media_asset_id: sharpAsset.id,
        derivative_id: restored.derivative.id,
        restoration_run_id: restored.run.id
      }
    });
    expect(pixelMeas.statusCode).toBe(201);
    expect(pixelMeas.json<{ coordinate_space: string }>().coordinate_space).toBe('pixel');

    // Validated restoration profile permits calibrated planar_mm measurement
    const valRest = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/assets/${sharpAsset.id}/restorations`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { restoration_profile_id: rpVal.id }
      })
    ).json<{ run: { id: string }; derivative: { id: string } }>();

    const allowedMeas = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/measurements`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: {
        measurement_kind: 'distance',
        points_px: [
          { x: 10, y: 10 },
          { x: 60, y: 10 }
        ],
        media_asset_id: sharpAsset.id,
        derivative_id: valRest.derivative.id,
        restoration_run_id: valRest.run.id,
        calibration_profile_id: calProfileId,
        coplanar_verified: true
      }
    });
    expect(allowedMeas.statusCode).toBe(201);
    expect(allowedMeas.json<{ coordinate_space: string }>().coordinate_space).toBe('planar_mm');

    // 6. Analysis job linked to quality_assessment_id & restoration_run_id surfaces lineage in P12 provenance
    const blockedCalJob = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [sharpAsset.id],
        input_derivative_id: restored.derivative.id,
        restoration_run_id: restored.run.id,
        parameters: { calibration_profile_id: calProfileId }
      }
    });
    expect(blockedCalJob.statusCode).toBe(422);

    const jobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [sharpAsset.id],
        quality_assessment_id: qaSharp.id,
        input_derivative_id: restored.derivative.id,
        restoration_run_id: restored.run.id
      }
    });
    expect(jobRes.statusCode).toBe(201);
    const jobId = jobRes.json<{ id: string }>().id;

    const claim = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/worker/jobs/claim',
        headers: { 'x-worker-token': WORKER_HEADER_VALUE },
        payload: { worker_id: 'p16-w', lease_seconds: 30 }
      })
    ).json<{ claim: { lease_token: string } }>().claim;

    const complete = await app.inject({
      method: 'POST',
      url: `/api/v1/worker/jobs/${jobId}/complete`,
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: {
        worker_id: 'p16-w',
        lease_token: claim.lease_token,
        result: {
          status: 'complete',
          payload: { particle_count: 8 },
          execution: { runtime: 'p16-test' }
        }
      }
    });
    const resultId = complete.json<{ result: { id: string } }>().result.id;

    const prov = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/results/${resultId}/provenance`,
        headers: { cookie: owner.cookie }
      })
    ).json<{
      source_media: Array<{
        quality_assessment?: { quality_profile_sha256: string; verdict: string } | null;
        restoration_run?: {
          restoration_profile_sha256: string;
          allowed_for_quantitative_measurement: boolean;
        } | null;
      }>;
    }>();

    expect(prov.source_media[0]?.quality_assessment?.quality_profile_sha256).toBe(
      qaSharp.quality_profile_sha256
    );
    expect(prov.source_media[0]?.restoration_run?.restoration_profile_sha256).toBe(
      restored.run.restoration_profile_sha256
    );
    expect(prov.source_media[0]?.restoration_run?.allowed_for_quantitative_measurement).toBe(false);

    // Allowed quantitative job with calibration_profile_id + validated restoration derivative
    const allowedCalJob = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [sharpAsset.id],
        input_derivative_id: valRest.derivative.id,
        restoration_run_id: valRest.run.id,
        calibration_profile_id: calProfileId,
        parameters: { minimum_object_area_px: 20 }
      }
    });
    expect(allowedCalJob.statusCode).toBe(201);
    const allowedJobData = allowedCalJob.json<{
      parameters: {
        minimum_object_area_px?: number;
        calibration?: { calibration_profile_id?: string };
      };
    }>();
    expect(allowedJobData.parameters.minimum_object_area_px).toBe(20);
    expect(allowedJobData.parameters.calibration?.calibration_profile_id).toBe(calProfileId);
  });
});
