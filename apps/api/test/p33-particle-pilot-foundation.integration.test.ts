import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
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
const WORKER_HEADER_VALUE = 'worker-p33-local-credential-v1';

let dbContext: DbContext;
let app: FastifyInstance;
let tempVarRoot: string;
let mediaStorage: LocalFilesystemMediaStorage;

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

function makeTrayPng(seedByte: number): Buffer {
  const width = 48;
  const height = 48;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 3 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const grain = x >= 12 && x <= 36 && y >= 12 && y <= 36;
      const offset = rowStart + 1 + x * 3;
      const tex = grain && ((x ^ y) & 3) === 0 ? 150 : grain ? 225 : 35 + seedByte;
      raw[offset] = tex;
      raw[offset + 1] = grain ? tex : 35 + seedByte;
      raw[offset + 2] = grain ? Math.max(0, tex - 15) : 40 + seedByte;
    }
  }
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
    nodeName: 'p33-test-node',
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

async function seedAndLogin(email: string, password: string, displayName: string) {
  const userId = `usr_${crypto.randomUUID()}`;
  await dbContext.db.insert(users).values({
    id: userId,
    email,
    displayName,
    passwordHash: await hashPassword(password),
    status: 'active'
  });
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/session',
    payload: { email, password }
  });
  expect(res.statusCode).toBe(200);
  return {
    userId,
    cookie: extractCookieValue(res.headers['set-cookie']),
    csrfToken: res.json<{ csrf_token: string }>().csrf_token
  };
}

async function uploadCapturedImage(
  auth: { cookie: string; csrfToken: string },
  projectId: string,
  filename: string,
  bytes: Buffer,
  opts?: { captureSessionId?: string; metadata?: Record<string, unknown> }
): Promise<{ id: string }> {
  const initRes = await app.inject({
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

  const chunkRes = await app.inject({
    method: 'PUT',
    url: `/api/v1/uploads/${uploadId}/chunks/0`,
    headers: {
      cookie: auth.cookie,
      'x-csrf-token': auth.csrfToken,
      'content-type': 'application/octet-stream'
    },
    payload: bytes
  });
  expect(chunkRes.statusCode).toBe(200);

  const finRes = await app.inject({
    method: 'POST',
    url: `/api/v1/uploads/${uploadId}/finalize`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {
      ...(opts?.captureSessionId ? { capture_session_id: opts.captureSessionId } : {}),
      ...(opts?.metadata ? { metadata: opts.metadata } : {})
    }
  });
  expect([200, 201]).toContain(finRes.statusCode);
  return finRes.json<{ asset: { id: string } }>().asset;
}

beforeAll(async () => {
  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p33-'));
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
    'TRUNCATE TABLE model_qualification_reports, model_evaluation_protocols, model_deployment_events, model_deployments, model_evaluations, trusted_signing_keys, training_runs, training_jobs, dataset_compliance_status, dataset_compliance_events, dataset_near_duplicate_reviews, training_dataset_samples, training_dataset_versions, training_datasets, media_perceptual_hashes, media_acquisition_groups, asset_annotation_versions, asset_annotations, training_eligibility_events, training_eligibility_records, training_authorizations, restoration_runs, quality_assessments, media_retention_events, media_retention_holds, media_verification_jobs, sync_operation_receipts, annotation_drafts, export_artifacts, review_records, annotations, result_corrections, measurements, calibration_profiles, analysis_results, job_events, job_inputs, analysis_jobs, device_sessions, pairing_sessions, devices, media_derivatives, upload_chunks, upload_sessions, media_assets, capture_sessions, audit_events, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
  );
  await dbContext.pool.query(
    "DELETE FROM model_artifacts WHERE artifact_kind <> 'builtin_adapter';"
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

describe('P33 Flagship Particle Pilot & Real-Data Completeness integration tests', () => {
  it('captures and validates P33 acquisition metadata, syncs acquisition groups, enforces viewer RBAC, and excludes synthetic assets from real pilot readiness', async () => {
    const owner = await seedAndLogin('p33-owner@local.dev', 'p33-pass-123', 'P33Owner');
    const viewer = await seedAndLogin('p33-viewer@local.dev', 'p33-pass-123', 'P33Viewer');

    const wsId = await app
      .inject({
        method: 'POST',
        url: '/api/v1/workspaces',
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { name: 'P33PilotWS' }
      })
      .then((r) => r.json<{ id: string }>().id);

    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/members`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: { email: 'p33-viewer@local.dev', role: 'viewer' }
    });

    const projectId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/projects`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { name: 'ParticlePilotTray' }
      })
      .then((r) => r.json<{ id: string }>().id);

    // 1. Empty project -> BLOCKED_BY_EXTERNAL_INPUT
    const emptyReadiness = await app
      .inject({
        method: 'GET',
        url: `/api/v1/projects/${projectId}/pilot-readiness`,
        headers: { cookie: owner.cookie }
      })
      .then((r) =>
        r.json<{
          status: string;
          summary: { real_physical_assets: number };
          checklist: Array<{ id: string; status: string }>;
        }>()
      );
    expect(emptyReadiness.status).toBe('incomplete_pending_physical_captures');
    expect(emptyReadiness.summary.real_physical_assets).toBe(0);
    expect(emptyReadiness.checklist.find((c) => c.id === 'real_physical_captures')?.status).toBe(
      'blocked_external_input'
    );

    // 2. Upload a synthetic fixture explicitly marked is_synthetic_debug: true -> must NOT count as real!
    const synAsset = await uploadCapturedImage(owner, projectId, 'syn_debug.png', makeTrayPng(1), {
      metadata: {
        is_synthetic_debug: true,
        data_source: 'local_file_import',
        specimen_id: 'SYN-01'
      }
    });
    const afterSynReadiness = await app
      .inject({
        method: 'GET',
        url: `/api/v1/projects/${projectId}/pilot-readiness`,
        headers: { cookie: owner.cookie }
      })
      .then((r) =>
        r.json<{
          summary: { real_physical_assets: number; synthetic_or_unclassified_assets: number };
        }>()
      );
    expect(afterSynReadiness.summary.real_physical_assets).toBe(0);
    expect(afterSynReadiness.summary.synthetic_or_unclassified_assets).toBe(1);

    // 3. Viewer cannot modify pilot metadata
    const viewerForbidden = await app.inject({
      method: 'PUT',
      url: `/api/v1/assets/${synAsset.id}/pilot-metadata`,
      headers: { cookie: viewer.cookie, 'x-csrf-token': viewer.csrfToken },
      payload: { specimen_id: 'FORBIDDEN' }
    });
    expect(viewerForbidden.statusCode).toBe(403);

    // 4. Start capture session and upload structured real-protocol candidate
    const capSession = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/capture-sessions`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { device_id: 'mac-facetime-lab-rig', capture_context: { protocol: 'p33' } }
      })
      .then((r) => r.json<{ id: string }>());

    const realCandidate = await uploadCapturedImage(
      owner,
      projectId,
      'tray_real_01.png',
      makeTrayPng(20),
      { captureSessionId: capSession.id }
    );

    const metaUpdateRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/assets/${realCandidate.id}/pilot-metadata`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: {
        specimen_id: 'SPEC-QUARTZ-001',
        batch_id: 'BATCH-QUARTZ-2026-01',
        scene_id: 'BENCH-A-DIFFUSED',
        acquisition_protocol_id: 'p33.particle_tray.v1',
        data_source: 'local_camera_capture',
        reuse_basis: 'owner_lab_qc_consent',
        is_synthetic_debug: false,
        physical_reference_record: {
          reference_method: 'manual_physical_tally',
          expected_particle_count: 42,
          expected_foreign_count: 2,
          sample_material: 'washed_quartz_sand_1_4mm',
          foreign_object_class: 'dark_polymer_fragment'
        }
      }
    });
    expect(metaUpdateRes.statusCode).toBe(200);
    const pilotMeta = metaUpdateRes.json<{
      specimen_id: string;
      batch_id: string;
      device_id: string;
      acquisition_protocol_id: string;
      physical_reference_record: {
        expected_particle_count: number;
        expected_foreign_count: number;
      };
      acquisition_group: { acquisition_group_key: string; grouping_source: string };
    }>();
    expect(pilotMeta.specimen_id).toBe('SPEC-QUARTZ-001');
    expect(pilotMeta.batch_id).toBe('BATCH-QUARTZ-2026-01');
    expect(pilotMeta.device_id).toBe('mac-facetime-lab-rig');
    expect(pilotMeta.acquisition_protocol_id).toBe('p33.particle_tray.v1');
    expect(pilotMeta.physical_reference_record.expected_particle_count).toBe(42);
    expect(pilotMeta.physical_reference_record.expected_foreign_count).toBe(2);
    expect(pilotMeta.acquisition_group.acquisition_group_key).toBe('specimen:SPEC-QUARTZ-001');
    expect(pilotMeta.acquisition_group.grouping_source).toBe('specimen');

    // Sync built-in task packs / quality profiles, run quality assessment, grant authorization, and approve annotation
    await app.inject({
      method: 'GET',
      url: '/api/v1/task-packs',
      headers: { cookie: owner.cookie }
    });
    const profilesRes = await app.inject({
      method: 'GET',
      url: `/api/v1/quality-profiles?workspace_id=${wsId}`,
      headers: { cookie: owner.cookie }
    });
    expect(profilesRes.statusCode, profilesRes.body).toBe(200);
    const profiles = profilesRes.json<{ profiles: Array<{ id: string }> }>().profiles;
    expect(profiles.length).toBeGreaterThan(0);

    const qaRes = await app.inject({
      method: 'POST',
      url: `/api/v1/assets/${realCandidate.id}/quality-assessments`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: { quality_profile_id: profiles[0]!.id }
    });
    expect(qaRes.statusCode, qaRes.body).toBe(201);
    await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/training-authorizations`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: {
        scope_type: 'project',
        target_project_id: projectId,
        authorized_basis: 'owner_lab_qc_consent',
        source_reference: 'sop-p33-v1'
      }
    });
    const ann = await app
      .inject({
        method: 'POST',
        url: `/api/v1/assets/${realCandidate.id}/annotations`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {
          annotation_type: 'bbox',
          payload: { label: 'foreign_object', bbox: [12, 12, 18, 18] }
        }
      })
      .then((r) => r.json<{ id: string }>());
    await app.inject({
      method: 'POST',
      url: `/api/v1/asset-annotations/${ann.id}/verify`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: { verification_status: 'approved' }
    });

    const finalReadiness = await app
      .inject({
        method: 'GET',
        url: `/api/v1/projects/${projectId}/pilot-readiness`,
        headers: { cookie: owner.cookie }
      })
      .then((r) =>
        r.json<{
          status: string;
          summary: {
            real_physical_assets: number;
            synthetic_or_unclassified_assets: number;
            distinct_physical_groups: number;
            assets_with_complete_metadata: number;
            assets_with_reference_counts: number;
            assets_with_quality_pass_or_warn: number;
            assets_with_approved_annotations: number;
            authorized_assets: number;
          };
          checklist: Array<{ id: string; status: string }>;
        }>()
      );
    expect(finalReadiness.status).toBe('incomplete_pending_physical_captures');
    expect(finalReadiness.summary.real_physical_assets).toBe(1);
    expect(finalReadiness.summary.synthetic_or_unclassified_assets).toBe(1);
    expect(finalReadiness.summary.distinct_physical_groups).toBe(1);
    expect(finalReadiness.summary.assets_with_complete_metadata).toBe(1);
    expect(finalReadiness.summary.assets_with_reference_counts).toBe(1);
    expect(finalReadiness.summary.assets_with_quality_pass_or_warn).toBe(1);
    expect(finalReadiness.summary.assets_with_approved_annotations).toBe(1);
    expect(finalReadiness.summary.authorized_assets).toBe(1);
    expect(finalReadiness.checklist.find((c) => c.id === 'real_physical_captures')?.status).toBe(
      'fail'
    );
    expect(finalReadiness.checklist.find((c) => c.id === 'acquisition_metadata')?.status).toBe(
      'pass'
    );
  });
});
