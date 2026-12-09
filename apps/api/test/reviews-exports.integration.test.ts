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
const WORKER_HEADER_VALUE = 'worker-p12-local-credential-v1';

let dbContext: DbContext;
let app: FastifyInstance;
let tempVarRoot: string;
let mediaStorage: LocalFilesystemMediaStorage;

function makePngBuffer(fillByte: number, extraBytes = 64): Buffer {
  return makeValidPngBuffer(fillByte, extraBytes);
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

async function uploadAndRunParticleJob(params: {
  auth: { cookie: string; csrfToken: string };
  projectId: string;
  filename: string;
  bytes: Buffer;
  particleCount: number;
  foreignCount: number;
  captureContext?: Record<string, unknown>;
}) {
  const capRes = await app.inject({
    method: 'POST',
    url: `/api/v1/projects/${params.projectId}/capture-sessions`,
    headers: { cookie: params.auth.cookie, 'x-csrf-token': params.auth.csrfToken },
    payload: {
      device_id: 'cam-tray-1',
      capture_context: params.captureContext ?? {
        facing_mode: 'environment',
        gps_latitude: 37.7749,
        gps_longitude: -122.4194,
        device_serial: 'CAM-SECRET-99'
      }
    }
  });
  expect(capRes.statusCode).toBe(201);
  const captureSessionId = capRes.json<{ id: string }>().id;

  const initRes = await app.inject({
    method: 'POST',
    url: `/api/v1/projects/${params.projectId}/uploads`,
    headers: { cookie: params.auth.cookie, 'x-csrf-token': params.auth.csrfToken },
    payload: {
      original_filename: params.filename,
      mime_type: 'image/png',
      expected_size: params.bytes.length,
      chunk_size: params.bytes.length
    }
  });
  expect(initRes.statusCode).toBe(201);
  const uploadId = initRes.json<{ id: string }>().id;

  const chunkRes = await app.inject({
    method: 'PUT',
    url: `/api/v1/uploads/${uploadId}/chunks/0`,
    headers: {
      cookie: params.auth.cookie,
      'x-csrf-token': params.auth.csrfToken,
      'content-type': 'application/octet-stream'
    },
    payload: params.bytes
  });
  expect(chunkRes.statusCode).toBe(200);

  const finRes = await app.inject({
    method: 'POST',
    url: `/api/v1/uploads/${uploadId}/finalize`,
    headers: { cookie: params.auth.cookie, 'x-csrf-token': params.auth.csrfToken },
    payload: {
      capture_session_id: captureSessionId,
      width: 640,
      height: 480
    }
  });
  expect(finRes.statusCode).toBe(201);
  const asset = finRes.json<{ asset: { id: string; sha256: string } }>().asset;

  const jobRes = await app.inject({
    method: 'POST',
    url: `/api/v1/projects/${params.projectId}/analysis-jobs`,
    headers: { cookie: params.auth.cookie, 'x-csrf-token': params.auth.csrfToken },
    payload: {
      task_pack_id: 'particle-inspection',
      task_pack_version: '0.1.0',
      input_asset_ids: [asset.id],
      parameters: { min_particle_area_px: 25 }
    }
  });
  expect(jobRes.statusCode).toBe(201);
  const jobId = jobRes.json<{ id: string }>().id;

  const claimRes = await app.inject({
    method: 'POST',
    url: '/api/v1/worker/jobs/claim',
    headers: { 'x-worker-token': WORKER_HEADER_VALUE },
    payload: { worker_id: 'worker-p12', lease_seconds: 30 }
  });
  expect(claimRes.statusCode).toBe(200);
  const leaseToken = claimRes.json<{ claim: { lease_token: string } }>().claim.lease_token;

  const completeRes = await app.inject({
    method: 'POST',
    url: `/api/v1/worker/jobs/${jobId}/complete`,
    headers: { 'x-worker-token': WORKER_HEADER_VALUE },
    payload: {
      worker_id: 'worker-p12',
      lease_token: leaseToken,
      result: {
        status: 'complete',
        payload: {
          coordinate_space: 'pixel',
          evidence_category: 'detected_segmented',
          abstained: false,
          visible_particle_count: params.particleCount,
          foreign_object_count: params.foreignCount,
          size_distribution: { unit: 'px', count: params.particleCount },
          items: [
            {
              asset_id: asset.id,
              visible_particle_count: params.particleCount,
              abstained: false
            }
          ]
        },
        limitations: ['Visible top surface grains only'],
        execution: { algorithm_version: 'opencv-particle-watershed-0.1' }
      }
    }
  });
  expect(completeRes.statusCode).toBe(200);
  const resultId = completeRes.json<{ result: { id: string } }>().result.id;
  return { assetId: asset.id, assetSha256: asset.sha256, jobId, resultId };
}

describe('P12 review, cryptographic provenance, comparison & export integration tests', () => {
  beforeAll(async () => {
    const repoRoot = findRepoRoot();
    tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p12-'));
    const config: AppConfig = {
      nodeEnv: 'test',
      apiHost: '127.0.0.1',
      apiPort: 0,
      webOrigin: 'http://localhost:5173',
      databaseUrl: TEST_DB_URL,
      varRoot: tempVarRoot,
      migrationsDir: path.join(repoRoot, 'database', 'migrations'),
      sessionSecret: 'test-only-p12-secret-'.padEnd(40, 'a'),
      minFreeDiskMb: 1,
      logLevel: 'silent',
      nodeName: 'p12-test-node',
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
      'TRUNCATE TABLE export_artifacts, review_records, annotations, result_corrections, measurements, calibration_profiles, analysis_results, job_events, job_inputs, analysis_jobs, device_sessions, pairing_sessions, devices, upload_chunks, upload_sessions, media_derivatives, media_assets, capture_sessions, audit_events, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
    );
    await dbContext.pool.query(
      'UPDATE runtime_resource_slots SET owner_job_id = NULL, owner_job_kind = NULL, worker_id = NULL, lease_token = NULL, acquired_at = NULL, heartbeat_at = NULL, lease_expires_at = NULL'
    );
  });

  it('enforces RBAC, optimistic concurrency on annotations, owner/admin official reviews, live source SHA-256 verification, comparison, and redacted export downloads', async () => {
    await seedUser('owner-p12@local.dev', 'Password12345!', 'Lab Owner');
    await seedUser('member-p12@local.dev', 'Password12345!', 'Lab Analyst');
    await seedUser('viewer-p12@local.dev', 'Password12345!', 'Lab Viewer');
    await seedUser('outsider-p12@local.dev', 'Password12345!', 'Outsider');

    const ownerAuth = await loginAs(app, 'owner-p12@local.dev', 'Password12345!');
    const memberAuth = await loginAs(app, 'member-p12@local.dev', 'Password12345!');
    const viewerAuth = await loginAs(app, 'viewer-p12@local.dev', 'Password12345!');
    const outsiderAuth = await loginAs(app, 'outsider-p12@local.dev', 'Password12345!');

    const wsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { name: 'Provenance QA Workspace' }
    });
    const wsId = wsRes.json<{ id: string }>().id;

    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/members`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { email: 'member-p12@local.dev', role: 'member' }
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/members`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { email: 'viewer-p12@local.dev', role: 'viewer' }
    });

    const prjRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/projects`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { name: 'Audit Export Project' }
    });
    const projectId = prjRes.json<{ id: string }>().id;

    const run1 = await uploadAndRunParticleJob({
      auth: ownerAuth,
      projectId,
      filename: 'tray-run1.png',
      bytes: makePngBuffer(0x41, 80),
      particleCount: 15,
      foreignCount: 1
    });

    const run2 = await uploadAndRunParticleJob({
      auth: ownerAuth,
      projectId,
      filename: 'tray-run2.png',
      bytes: makePngBuffer(0x42, 80),
      particleCount: 20,
      foreignCount: 2
    });

    // Viewer cannot create annotations or exports
    const viewerAnn = await app.inject({
      method: 'POST',
      url: `/api/v1/results/${run1.resultId}/annotations`,
      headers: { cookie: viewerAuth.cookie, 'x-csrf-token': viewerAuth.csrfToken },
      payload: { kind: 'comment', body: 'Viewer comment blocked' }
    });
    expect(viewerAnn.statusCode).toBe(403);

    const viewerExport = await app.inject({
      method: 'POST',
      url: '/api/v1/exports',
      headers: { cookie: viewerAuth.cookie, 'x-csrf-token': viewerAuth.csrfToken },
      payload: { result_id: run1.resultId, format: 'json' }
    });
    expect(viewerExport.statusCode).toBe(403);

    // Outsider cannot read provenance (workspace isolation -> 404)
    const outsiderProv = await app.inject({
      method: 'GET',
      url: `/api/v1/results/${run1.resultId}/provenance`,
      headers: { cookie: outsiderAuth.cookie }
    });
    expect(outsiderProv.statusCode).toBe(404);

    // Member creates annotation & updates it with optimistic concurrency check
    const createAnn = await app.inject({
      method: 'POST',
      url: `/api/v1/results/${run1.resultId}/annotations`,
      headers: { cookie: memberAuth.cookie, 'x-csrf-token': memberAuth.csrfToken },
      payload: {
        kind: 'region',
        body: 'Verify edge aggregate cluster',
        media_asset_id: run1.assetId,
        geometry: { x: 20, y: 30, w: 64, h: 64 }
      }
    });
    expect(createAnn.statusCode).toBe(201);
    const annId = createAnn.json<{ id: string; revision: number }>().id;
    expect(createAnn.json<{ revision: number }>().revision).toBe(1);

    const patchAnnOk = await app.inject({
      method: 'PATCH',
      url: `/api/v1/annotations/${annId}`,
      headers: { cookie: memberAuth.cookie, 'x-csrf-token': memberAuth.csrfToken },
      payload: { expected_revision: 1, status: 'resolved' }
    });
    expect(patchAnnOk.statusCode).toBe(200);
    expect(patchAnnOk.json<{ revision: number; status: string }>().revision).toBe(2);
    expect(patchAnnOk.json<{ status: string }>().status).toBe('resolved');

    // Stale expected_revision must fail with 409 REVISION_CONFLICT
    const patchAnnConflict = await app.inject({
      method: 'PATCH',
      url: `/api/v1/annotations/${annId}`,
      headers: { cookie: memberAuth.cookie, 'x-csrf-token': memberAuth.csrfToken },
      payload: { expected_revision: 1, body: 'Stale write' }
    });
    expect(patchAnnConflict.statusCode).toBe(409);
    expect(patchAnnConflict.json<{ error: { code: string } }>().error.code).toBe(
      'REVISION_CONFLICT'
    );

    // Member cannot submit official review decision (owner/admin only)
    const memberReview = await app.inject({
      method: 'POST',
      url: `/api/v1/results/${run1.resultId}/reviews`,
      headers: { cookie: memberAuth.cookie, 'x-csrf-token': memberAuth.csrfToken },
      payload: { decision: 'approved', rationale: 'Member trying to approve' }
    });
    expect(memberReview.statusCode).toBe(403);

    // Owner submits official review decision
    const ownerReview = await app.inject({
      method: 'POST',
      url: `/api/v1/results/${run1.resultId}/reviews`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {
        decision: 'approved',
        rationale: 'Calibrated particle counts and source SHA-256 verified',
        evidence_refs: [{ asset_id: run1.assetId }]
      }
    });
    expect(ownerReview.statusCode).toBe(201);
    expect(ownerReview.json<{ revision: number; decision: string }>().revision).toBe(1);

    // Provenance endpoint redacts GPS/serial fields by default & verifies live source SHA-256
    const provRes = await app.inject({
      method: 'GET',
      url: `/api/v1/results/${run1.resultId}/provenance`,
      headers: { cookie: viewerAuth.cookie }
    });
    expect(provRes.statusCode).toBe(200);
    const prov = provRes.json<{
      redacted: boolean;
      all_source_media_verified: boolean;
      source_media: Array<{
        recorded_sha256: string;
        live_sha256: string | null;
        integrity_status: string;
        capture_context: Record<string, unknown>;
      }>;
      human_layer: {
        latest_review: { decision: string } | null;
        original_result_immutable: boolean;
      };
    }>();
    expect(prov.redacted).toBe(true);
    expect(prov.all_source_media_verified).toBe(true);
    expect(prov.source_media[0]?.live_sha256).toBe(run1.assetSha256);
    expect(prov.source_media[0]?.capture_context.facing_mode).toBe('environment');
    expect(prov.source_media[0]?.capture_context.gps_latitude).toBeUndefined();
    expect(prov.source_media[0]?.capture_context.device_serial).toBeUndefined();
    expect(prov.human_layer.latest_review?.decision).toBe('approved');
    expect(prov.human_layer.original_result_immutable).toBe(true);

    // Compare run1 vs run2
    const compRes = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${projectId}/results/compare?leftId=${run1.resultId}&rightId=${run2.resultId}`,
      headers: { cookie: viewerAuth.cookie }
    });
    expect(compRes.statusCode).toBe(200);
    const comp = compRes.json<{
      diff: {
        same_task_pack: boolean;
        same_source_media: boolean;
        particle_count_delta: number;
        foreign_object_count_delta: number;
      };
    }>();
    expect(comp.diff.same_task_pack).toBe(true);
    expect(comp.diff.same_source_media).toBe(false);
    expect(comp.diff.particle_count_delta).toBe(5);
    expect(comp.diff.foreign_object_count_delta).toBe(1);

    // Generate & download verifiable redacted JSON, CSV, HTML, PDF, and Overlay PNG exports
    let lastJsonDownloadPath = '';
    let lastJsonExportId = '';
    for (const format of ['json', 'csv', 'html', 'pdf', 'overlay_png'] as const) {
      const expRes = await app.inject({
        method: 'POST',
        url: '/api/v1/exports',
        headers: { cookie: memberAuth.cookie, 'x-csrf-token': memberAuth.csrfToken },
        payload: {
          result_id: run1.resultId,
          format,
          redact_sensitive_metadata: true
        }
      });
      expect(expRes.statusCode).toBe(201);
      const createdExp = expRes.json<{ id: string; sha256: string; download_path: string }>();
      if (format === 'json') {
        lastJsonDownloadPath = createdExp.download_path;
        lastJsonExportId = createdExp.id;
      }

      const dlRes = await app.inject({
        method: 'GET',
        url: createdExp.download_path,
        headers: { cookie: viewerAuth.cookie }
      });
      expect(dlRes.statusCode).toBe(200);
      expect(dlRes.headers['x-export-sha256']).toBe(createdExp.sha256);

      if (format === 'json') {
        const parsed = JSON.parse(dlRes.body) as {
          original_ai_result: { payload: { visible_particle_count: number } };
          provenance_manifest: {
            source_media: Array<{ capture_context: Record<string, unknown> }>;
          };
          reviews: Array<{ decision: string }>;
        };
        expect(parsed.original_ai_result.payload.visible_particle_count).toBe(15);
        expect(parsed.reviews[0]?.decision).toBe('approved');
        expect(
          parsed.provenance_manifest.source_media[0]?.capture_context.gps_latitude
        ).toBeUndefined();
      } else if (format === 'html') {
        expect(dlRes.body).toContain('Verifiable Visual Inspection Report');
        expect(dlRes.body).toContain('approved');
      } else if (format === 'pdf') {
        expect(dlRes.headers['content-type']).toContain('application/pdf');
        expect(dlRes.rawPayload.subarray(0, 8).toString('latin1')).toContain('%PDF-1.4');
      } else if (format === 'overlay_png') {
        expect(dlRes.headers['content-type']).toContain('image/png');
        expect(dlRes.rawPayload.subarray(0, 8)).toEqual(
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
        );
      }
    }

    // Tamper stored export artifact and verify download rejects with 409 EXPORT_INTEGRITY_ERROR
    const exportPath = path.join(
      tempVarRoot,
      'data',
      'media',
      'exports',
      `${lastJsonExportId}.json`
    );
    await fs.writeFile(exportPath, '{"tampered":true}');
    const tamperedDlRes = await app.inject({
      method: 'GET',
      url: lastJsonDownloadPath,
      headers: { cookie: viewerAuth.cookie }
    });
    expect(tamperedDlRes.statusCode).toBe(409);
    expect(tamperedDlRes.json<{ error: { code: string } }>().error.code).toBe(
      'EXPORT_INTEGRITY_ERROR'
    );

    // Verify source media tamper detection on provenance check
    const originalsDir = path.join(tempVarRoot, 'data', 'media', 'originals');
    const yearDirs = await fs.readdir(originalsDir);
    for (const y of yearDirs) {
      const mDirs = await fs.readdir(path.join(originalsDir, y));
      for (const m of mDirs) {
        const files = await fs.readdir(path.join(originalsDir, y, m));
        for (const f of files) {
          if (f.includes(run1.assetId)) {
            await fs.writeFile(path.join(originalsDir, y, m, f), 'tampered-bytes');
          }
        }
      }
    }

    const tamperedProvRes = await app.inject({
      method: 'GET',
      url: `/api/v1/results/${run1.resultId}/provenance`,
      headers: { cookie: ownerAuth.cookie }
    });
    expect(tamperedProvRes.statusCode).toBe(200);
    expect(
      tamperedProvRes.json<{ all_source_media_verified: boolean }>().all_source_media_verified
    ).toBe(false);
    expect(
      tamperedProvRes.json<{ source_media: Array<{ integrity_status: string }> }>().source_media[0]
        ?.integrity_status
    ).toBe('mismatch');

    // Audit trail captures review & export events
    const auditRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/audit-events`,
      headers: { cookie: ownerAuth.cookie }
    });
    expect(auditRes.statusCode).toBe(200);
    const actions = auditRes
      .json<{ events: Array<{ action: string }> }>()
      .events.map((e) => e.action);
    expect(actions).toContain('annotation.created');
    expect(actions).toContain('annotation.updated');
    expect(actions).toContain('review.recorded');
    expect(actions).toContain('export.generated');
    expect(actions).toContain('export.downloaded');
  });
});
