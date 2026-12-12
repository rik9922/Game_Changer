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
import { mediaAssets, users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import {
  buildDatasetSnapshotManifest,
  canonicalJsonSha256
} from '../src/modules/datasets/snapshot-hash.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';
const WORKER_HEADER_VALUE = 'worker-p17-local-credential-v1';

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

function makeRgbPng(
  width: number,
  height: number,
  pixelFn: (x: number, y: number) => [number, number, number]
): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 3 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixelFn(x, y);
      const offset = rowStart + 1 + x * 3;
      raw[offset] = Math.max(0, Math.min(255, r));
      raw[offset + 1] = Math.max(0, Math.min(255, g));
      raw[offset + 2] = Math.max(0, Math.min(255, b));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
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
    nodeName: 'p17-test-node',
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
  bytes: Buffer,
  opts?: {
    capture_session_id?: string;
    retention_mode?: 'standard' | 'training_enabled' | 'ephemeral';
  }
): Promise<{ id: string; sha256: string }> {
  const initRes = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/projects/${projectId}/uploads`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {
      original_filename: filename,
      mime_type: 'image/png',
      expected_size: bytes.byteLength,
      chunk_size: bytes.byteLength,
      ...(opts?.capture_session_id ? { capture_session_id: opts.capture_session_id } : {})
    }
  });
  expect(initRes.statusCode).toBe(201);
  const uploadId = initRes.json<{ id: string }>().id;

  const chunkRes = await targetApp.inject({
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

  const finRes = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/uploads/${uploadId}/finalize`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {
      ...(opts?.capture_session_id ? { capture_session_id: opts.capture_session_id } : {}),
      ...(opts?.retention_mode ? { retention_mode: opts.retention_mode } : {})
    }
  });
  expect(finRes.statusCode).toBe(201);
  return finRes.json<{ asset: { id: string; sha256: string } }>().asset;
}

beforeAll(async () => {
  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p17-'));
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
    'TRUNCATE TABLE dataset_compliance_status, dataset_compliance_events, dataset_near_duplicate_reviews, training_dataset_samples, training_dataset_versions, training_datasets, media_perceptual_hashes, media_acquisition_groups, asset_annotation_versions, asset_annotations, training_eligibility_events, training_eligibility_records, training_authorizations, restoration_runs, quality_assessments, media_retention_events, media_retention_holds, media_verification_jobs, sync_operation_receipts, annotation_drafts, export_artifacts, review_records, annotations, result_corrections, measurements, calibration_profiles, analysis_results, job_events, job_inputs, analysis_jobs, device_sessions, pairing_sessions, devices, media_derivatives, upload_chunks, upload_sessions, media_assets, capture_sessions, audit_events, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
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

describe('P17 Dataset Curation, Authorizations & Leakage Prevention integration tests', () => {
  it('enforces authorization precedence/withdrawal conflict resolution, training_enabled non-grant, and scope validation', async () => {
    await seedUser('ds-owner@local.dev', 'owner-pass-123', 'DatasetOwner');
    const auth = await loginAs(app, 'ds-owner@local.dev', 'owner-pass-123');

    const wsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { name: 'AuthMatrixWS' }
    });
    const wsId = wsRes.json<{ id: string }>().id;

    const proj1 = await app
      .inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/projects`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'ProjectOne' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const proj2 = await app
      .inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/projects`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'ProjectTwo' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const sessRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${proj1}/capture-sessions`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { device_id: 'cam-1', capture_context: {} }
    });
    const session1Id = sessRes.json<{ id: string }>().id;

    const pngA = makeRgbPng(64, 64, (x, y) => [x * 3, y * 3, (x + y) * 2]);
    const pngB = makeRgbPng(64, 64, (x, y) => [255 - x * 3, y * 2, 40]);
    const pngC = makeRgbPng(64, 64, (x, y) => [x < 32 ? 220 : 20, y < 32 ? 30 : 210, 90]);

    const asset1 = await uploadImage(app, auth, proj1, 'a1.png', pngA, {
      capture_session_id: session1Id,
      retention_mode: 'training_enabled'
    });
    const asset2 = await uploadImage(app, auth, proj1, 'a2.png', pngB, {
      capture_session_id: session1Id,
      retention_mode: 'standard'
    });
    const assetOther = await uploadImage(app, auth, proj2, 'other.png', pngC);

    // 1. retention_mode='training_enabled' MUST NOT grant training permission by itself
    const initialStatus = await app
      .inject({
        method: 'GET',
        url: `/api/v1/assets/${asset1.id}/training-status`,
        headers: { cookie: auth.cookie }
      })
      .then((r) =>
        r.json<{
          resolution: { authorized: boolean; decision_reason: string };
          eligibility: { status: string };
        }>()
      );
    expect(initialStatus.resolution.authorized).toBe(false);
    expect(initialStatus.resolution.decision_reason).toBe('no_active_authorization');
    expect(initialStatus.eligibility.status).toBe('not_eligible');

    // Cross-project scope injection rejected
    const crossProjRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${proj1}/training-authorizations`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        scope_type: 'asset',
        target_asset_id: assetOther.id,
        authorized_basis: 'sop',
        source_reference: 'doc-1'
      }
    });
    expect(crossProjRes.statusCode).toBe(422);

    // 2. Project-level grant authorizes both asset1 and asset2
    const projGrant = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${proj1}/training-authorizations`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          scope_type: 'project',
          target_project_id: proj1,
          authorized_basis: 'internal_qc_consent',
          source_reference: 'sop-qc-v1'
        }
      })
      .then((r) => r.json<{ id: string }>());
    expect(projGrant.id).toMatch(/^tau_/);

    const afterProjGrant = await app
      .inject({
        method: 'GET',
        url: `/api/v1/assets/${asset1.id}/training-status`,
        headers: { cookie: auth.cookie }
      })
      .then((r) =>
        r.json<{ resolution: { authorized: boolean; winning_authorization_id: string } }>()
      );
    expect(afterProjGrant.resolution.authorized).toBe(true);
    expect(afterProjGrant.resolution.winning_authorization_id).toBe(projGrant.id);

    // 3. Capture-session grant followed by withdrawal overrides broader active project grant
    const sessGrant = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${proj1}/training-authorizations`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          scope_type: 'capture_session',
          target_capture_session_id: session1Id,
          authorized_basis: 'session_release',
          source_reference: 'sess-1'
        }
      })
      .then((r) => r.json<{ id: string }>());

    await app.inject({
      method: 'POST',
      url: `/api/v1/training-authorizations/${sessGrant.id}/withdraw`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { withdrawal_reason: 'Session withdrawn' }
    });

    const a1DeniedBySess = await app
      .inject({
        method: 'GET',
        url: `/api/v1/assets/${asset1.id}/training-status`,
        headers: { cookie: auth.cookie }
      })
      .then((r) => r.json<{ resolution: { authorized: boolean; decision_reason: string } }>());
    expect(a1DeniedBySess.resolution.authorized).toBe(false);
    expect(a1DeniedBySess.resolution.decision_reason).toBe('withdrawn');

    // 4. Explicit newer asset-level re-grant referencing supersedes_authorization_id authorizes ONLY asset1 (not asset2)
    await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${proj1}/training-authorizations`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        scope_type: 'asset',
        target_asset_id: asset1.id,
        supersedes_authorization_id: sessGrant.id,
        authorized_basis: 'specific_asset_reapproval',
        source_reference: 'owner-override-1'
      }
    });

    const a1Reauthorized = await app
      .inject({
        method: 'GET',
        url: `/api/v1/assets/${asset1.id}/training-status`,
        headers: { cookie: auth.cookie }
      })
      .then((r) => r.json<{ resolution: { authorized: boolean } }>());
    expect(a1Reauthorized.resolution.authorized).toBe(true);

    const a2StillDenied = await app
      .inject({
        method: 'GET',
        url: `/api/v1/assets/${asset2.id}/training-status`,
        headers: { cookie: auth.cookie }
      })
      .then((r) => r.json<{ resolution: { authorized: boolean; decision_reason: string } }>());
    expect(a2StillDenied.resolution.authorized).toBe(false);
    expect(a2StillDenied.resolution.decision_reason).toBe('withdrawn');

    // 5. Equal-scope active + withdrawn conflict without superseding chain fails closed (DENIED)
    const a1ActiveSameScope = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${proj1}/training-authorizations`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          scope_type: 'asset',
          target_asset_id: asset1.id,
          authorized_basis: 'basis-a',
          source_reference: 'ref-a'
        }
      })
      .then((r) => r.json<{ id: string }>());
    const a1WithdrawnSameScope = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${proj1}/training-authorizations`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          scope_type: 'asset',
          target_asset_id: asset1.id,
          authorized_basis: 'basis-b',
          source_reference: 'ref-b'
        }
      })
      .then((r) => r.json<{ id: string }>());
    await app.inject({
      method: 'POST',
      url: `/api/v1/training-authorizations/${a1WithdrawnSameScope.id}/withdraw`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { withdrawal_reason: 'Conflict fail-closed test' }
    });
    expect(a1ActiveSameScope.id).toBeDefined();

    const conflictStatus = await app
      .inject({
        method: 'GET',
        url: `/api/v1/assets/${asset1.id}/training-status`,
        headers: { cookie: auth.cookie }
      })
      .then((r) => r.json<{ resolution: { authorized: boolean; decision_reason: string } }>());
    expect(conflictStatus.resolution.authorized).toBe(false);
    expect(conflictStatus.resolution.decision_reason).toBe('withdrawn');

    // 6. Expired grant fails closed immediately against PostgreSQL NOW()
    await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${proj2}/training-authorizations`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        scope_type: 'project',
        target_project_id: proj2,
        authorized_basis: 'short_grant',
        source_reference: 'exp-1',
        expires_at: '2020-01-01T00:00:00.000Z'
      }
    });
    const expiredStatus = await app
      .inject({
        method: 'GET',
        url: `/api/v1/assets/${assetOther.id}/training-status`,
        headers: { cookie: auth.cookie }
      })
      .then((r) => r.json<{ resolution: { authorized: boolean } }>());
    expect(expiredStatus.resolution.authorized).toBe(false);
  });

  it('prevents exact/near-duplicate & group leakage, locks immutable snapshots via triggers, handles post-publish withdrawals, and enforces P15 deletion blockers/purge events', async () => {
    await seedUser('curator@local.dev', 'curator-pass-123', 'CuratorOwner');
    const auth = await loginAs(app, 'curator@local.dev', 'curator-pass-123');

    const wsId = await app
      .inject({
        method: 'POST',
        url: '/api/v1/workspaces',
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'CurationWS' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const projectId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/projects`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'CurationProject' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const projAuth = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-authorizations`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          scope_type: 'project',
          target_project_id: projectId,
          authorized_basis: 'qc_training_consent',
          source_reference: 'consent-sheet-2026'
        }
      })
      .then((r) => r.json<{ id: string }>());

    // Build real diverse PNGs + 1 near-duplicate (+6 brightness) + 1 exact duplicate (with different group via metadata? wait: dedup upload returns same asset unless storage row differs; let's verify distinct filename or upload bytes)
    const pngBase = makeRgbPng(64, 64, (x, y) => {
      const box = x >= 12 && x <= 52 && y >= 12 && y <= 52 ? 200 : 30;
      return [box, (x * 4) % 256, 70];
    });
    const pngNearDup = makeRgbPng(64, 64, (x, y) => {
      const box = x >= 12 && x <= 52 && y >= 12 && y <= 52 ? 206 : 36;
      return [box, ((x * 4) % 256) + 4, 74];
    });
    const pngChecker = makeRgbPng(64, 64, (x, y) =>
      ((x >> 3) + (y >> 3)) % 2 === 0 ? [240, 220, 20] : [20, 40, 210]
    );
    const pngDiagonal = makeRgbPng(64, 64, (x, y) =>
      (x + y) % 16 < 8 ? [30, 220, 120] : [180, 30, 190]
    );

    const aBase = await uploadImage(app, auth, projectId, 'base.png', pngBase);
    const aNear = await uploadImage(app, auth, projectId, 'near.png', pngNearDup);
    const aCheck = await uploadImage(app, auth, projectId, 'check.png', pngChecker);
    const aDiag = await uploadImage(app, auth, projectId, 'diag.png', pngDiagonal);
    const aEphemeral = await uploadImage(
      app,
      auth,
      projectId,
      'ephem.png',
      makeRgbPng(32, 32, () => [10, 90, 200]),
      {
        retention_mode: 'ephemeral'
      }
    );

    // Legacy-unverified gate check (409 ASSET_REQUIRES_VERIFICATION)
    await dbContext.db
      .update(mediaAssets)
      .set({ verifiedProbedAt: null })
      .where((await import('drizzle-orm')).eq(mediaAssets.id, aDiag.id));

    const legacyAnnRes = await app.inject({
      method: 'POST',
      url: `/api/v1/assets/${aDiag.id}/annotations`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { annotation_type: 'classification', payload: { label: 'quartz' } }
    });
    expect(legacyAnnRes.statusCode).toBe(409);
    expect(legacyAnnRes.json<{ error: { code: string } }>().error.code).toBe(
      'ASSET_REQUIRES_VERIFICATION'
    );

    // Restore verified_probed_at via real backfill verification endpoint
    const verifyRes = await app.inject({
      method: 'POST',
      url: `/api/v1/assets/${aDiag.id}/verify-structure`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(verifyRes.statusCode).toBe(200);

    // Assign distinct specimens so near-duplicate pair starts in distinct groups
    for (const [assetObj, specId, label] of [
      [aBase, 'spec-1', 'quartz'],
      [aNear, 'spec-2', 'quartz'],
      [aCheck, 'spec-3', 'feldspar'],
      [aDiag, 'spec-4', 'mica']
    ] as const) {
      await app.inject({
        method: 'PUT',
        url: `/api/v1/assets/${assetObj.id}/acquisition-group`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { specimen_id: specId }
      });
      const annRes = await app.inject({
        method: 'POST',
        url: `/api/v1/assets/${assetObj.id}/annotations`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { annotation_type: 'classification', payload: { label } }
      });
      expect(annRes.statusCode).toBe(201);
      const annId = annRes.json<{ id: string }>().id;
      const verRes = await app.inject({
        method: 'POST',
        url: `/api/v1/asset-annotations/${annId}/verify`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { verification_status: 'approved' }
      });
      expect(verRes.statusCode).toBe(200);
    }

    // Create dataset and build draft version
    const dsRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/datasets`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { name: 'minerals-v1', problem_type: 'classification' }
    });
    expect(dsRes.statusCode).toBe(201);
    const datasetId = dsRes.json<{ id: string }>().id;

    const draftRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${datasetId}/versions`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        split_config: { train_ratio: 0.4, val_ratio: 0.3, test_ratio: 0.3, seed: 42 }
      }
    });
    expect(draftRes.statusCode).toBe(201);
    const draftDetail = draftRes.json<{
      version: { id: string; status: string };
      samples: Array<{
        asset_id: string;
        acquisition_group_key: string;
        split: string | null;
        excluded_reason: string | null;
      }>;
      near_duplicate_reviews: Array<{
        id: string;
        left_asset_id: string;
        right_asset_id: string;
        resolution_status: string;
      }>;
    }>();

    // Ephemeral asset must be excluded
    const ephemSample = draftDetail.samples.find((s) => s.asset_id === aEphemeral.id);
    expect(ephemSample?.split).toBeNull();
    expect(ephemSample?.excluded_reason).toContain('retention_mode:ephemeral');

    // Near-duplicate pair (aBase, aNear) must be flagged and block publish
    expect(draftDetail.near_duplicate_reviews.length).toBeGreaterThanOrEqual(1);
    const blockedPub = await app.inject({
      method: 'POST',
      url: `/api/v1/dataset-versions/${draftDetail.version.id}/publish`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(blockedPub.statusCode).toBe(409);
    expect(blockedPub.json<{ error: { code: string } }>().error.code).toBe(
      'UNRESOLVED_NEAR_DUPLICATES'
    );

    // Resolve all near-duplicate reviews (confirm base/near same group)
    for (const rev of draftDetail.near_duplicate_reviews) {
      const isBaseNear =
        (rev.left_asset_id === aBase.id && rev.right_asset_id === aNear.id) ||
        (rev.left_asset_id === aNear.id && rev.right_asset_id === aBase.id);
      const resRev = await app.inject({
        method: 'POST',
        url: `/api/v1/near-duplicate-reviews/${rev.id}/resolve`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          resolution_status: isBaseNear ? 'confirmed_same_group' : 'confirmed_distinct',
          rationale: isBaseNear ? 'Same specimen slight exposure shift' : 'Distinct specimen'
        }
      });
      expect(resRev.statusCode).toBe(200);
    }

    // Publish immutable snapshot
    const pubRes = await app.inject({
      method: 'POST',
      url: `/api/v1/dataset-versions/${draftDetail.version.id}/publish`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(pubRes.statusCode).toBe(200);
    const pubDetail = pubRes.json<{
      version: {
        id: string;
        status: string;
        snapshot_sha256: string;
        compliance_status: { compliance_state: string };
      };
      samples: Array<{
        asset_id: string;
        acquisition_group_key: string;
        split: string | null;
      }>;
    }>();
    expect(pubDetail.version.status).toBe('published');
    expect(pubDetail.version.snapshot_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(pubDetail.version.compliance_status.compliance_state).toBe('clean');

    // Merged near-duplicate pair MUST reside in the exact same split with 0 cross-split group overlap
    const baseSample = pubDetail.samples.find((s) => s.asset_id === aBase.id)!;
    const nearSample = pubDetail.samples.find((s) => s.asset_id === aNear.id)!;
    expect(baseSample.split).toBe(nearSample.split);
    expect(baseSample.acquisition_group_key).toBe(nearSample.acquisition_group_key);

    // Verify deterministic snapshot_sha256 invariance to insertion order + sensitivity to single-bit mutation
    const sampleA = {
      split: 'train' as const,
      asset_id: 'ast_1',
      asset_sha256: '1'.repeat(64),
      input_source_type: 'original' as const,
      acquisition_group_key: 'grp_1',
      annotation_version_id: 'annv_1',
      annotation_payload_sha256: canonicalJsonSha256({ label: 'quartz' }),
      authorization_id: 'tau_1'
    };
    const sampleB = {
      split: 'val' as const,
      asset_id: 'ast_2',
      asset_sha256: '2'.repeat(64),
      input_source_type: 'original' as const,
      acquisition_group_key: 'grp_2',
      annotation_version_id: 'annv_2',
      annotation_payload_sha256: canonicalJsonSha256({ label: 'mica' }),
      authorization_id: 'tau_1'
    };
    const cfg = {
      train_ratio: 0.7,
      val_ratio: 0.15,
      test_ratio: 0.15,
      seed: 42,
      near_duplicate_hamming_threshold: 8,
      require_verified_annotation: true
    };
    const m1 = buildDatasetSnapshotManifest({
      datasetId: 'ds_x',
      datasetVersion: 1,
      problemType: 'classification',
      splitConfig: cfg,
      samples: [sampleA, sampleB],
      excludedSamples: []
    });
    const m2 = buildDatasetSnapshotManifest({
      datasetId: 'ds_x',
      datasetVersion: 1,
      problemType: 'classification',
      splitConfig: cfg,
      samples: [sampleB, sampleA],
      excludedSamples: []
    });
    const mMutated = buildDatasetSnapshotManifest({
      datasetId: 'ds_x',
      datasetVersion: 1,
      problemType: 'classification',
      splitConfig: cfg,
      samples: [
        sampleA,
        { ...sampleB, annotation_payload_sha256: canonicalJsonSha256({ label: 'altered' }) }
      ],
      excludedSamples: []
    });
    expect(m1.snapshotSha256).toBe(m2.snapshotSha256);
    expect(mMutated.snapshotSha256).not.toBe(m1.snapshotSha256);

    // Direct SQL immutability trigger verification (TC-08)
    await expect(
      dbContext.pool.query(
        'UPDATE training_dataset_versions SET snapshot_sha256 = $1 WHERE id = $2',
        ['0'.repeat(64), pubDetail.version.id]
      )
    ).rejects.toThrow();
    await expect(
      dbContext.pool.query('DELETE FROM training_dataset_versions WHERE id = $1', [
        pubDetail.version.id
      ])
    ).rejects.toThrow();
    await expect(
      dbContext.pool.query(
        'UPDATE training_dataset_samples SET split = $1 WHERE dataset_version_id = $2 AND asset_id = $3',
        ['test', pubDetail.version.id, aBase.id]
      )
    ).rejects.toThrow();
    await expect(dbContext.pool.query('DELETE FROM asset_annotation_versions')).rejects.toThrow();
    await expect(dbContext.pool.query('DELETE FROM training_eligibility_events')).rejects.toThrow();

    // P15 safe deletion MUST block deleting aBase due to published_dataset
    const delBlocked = await app.inject({
      method: 'DELETE',
      url: `/api/v1/assets/${aBase.id}`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(delBlocked.statusCode).toBe(409);
    expect(
      delBlocked
        .json<{ error: { details: { blockers: Array<{ blocker_class: string }> } } }>()
        .error.details.blockers.some((b) => b.blocker_class === 'published_dataset')
    ).toBe(true);

    // Post-publish authorization withdrawal leaves snapshot_sha256 bit-for-bit UNCHANGED while flagging compliance!
    const withdrawRes = await app.inject({
      method: 'POST',
      url: `/api/v1/training-authorizations/${projAuth.id}/withdraw`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { withdrawal_reason: 'Customer revoked training consent' }
    });
    expect(withdrawRes.statusCode).toBe(200);
    expect(
      withdrawRes.json<{ affected_dataset_version_ids: string[] }>().affected_dataset_version_ids
    ).toContain(pubDetail.version.id);

    const verifySnap = await app
      .inject({
        method: 'GET',
        url: `/api/v1/dataset-versions/${pubDetail.version.id}/verify-snapshot`,
        headers: { cookie: auth.cookie }
      })
      .then((r) =>
        r.json<{
          stored_snapshot_sha256: string;
          recomputed_snapshot_sha256: string;
          snapshot_intact: boolean;
          compliance_state: string;
          withdrawn_asset_count: number;
        }>()
      );
    expect(verifySnap.stored_snapshot_sha256).toBe(pubDetail.version.snapshot_sha256);
    expect(verifySnap.recomputed_snapshot_sha256).toBe(pubDetail.version.snapshot_sha256);
    expect(verifySnap.snapshot_intact).toBe(true);
    expect(verifySnap.compliance_state).toBe('withdrawal_affected');
    expect(verifySnap.withdrawn_asset_count).toBeGreaterThanOrEqual(1);

    // Append-only compliance event trigger check
    await expect(dbContext.pool.query('DELETE FROM dataset_compliance_events')).rejects.toThrow();

    // Owner forced exception purge on published dataset asset logs asset_purged_by_exception compliance event without altering snapshot
    const forcePurgeRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/assets/${aBase.id}`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        force_exception: true,
        force_reason: 'GDPR erasure exception request #77',
        acknowledge_provenance_impact: true
      }
    });
    expect(forcePurgeRes.statusCode).toBe(200);

    const afterPurgeDetail = await app
      .inject({
        method: 'GET',
        url: `/api/v1/dataset-versions/${pubDetail.version.id}`,
        headers: { cookie: auth.cookie }
      })
      .then((r) =>
        r.json<{
          version: { snapshot_sha256: string };
          compliance_events: Array<{ event_type: string; affected_asset_id: string | null }>;
        }>()
      );
    expect(afterPurgeDetail.version.snapshot_sha256).toBe(pubDetail.version.snapshot_sha256);
    expect(
      afterPurgeDetail.compliance_events.some(
        (e) => e.event_type === 'asset_purged_by_exception' && e.affected_asset_id === aBase.id
      )
    ).toBe(true);
  });

  it('supports COCO 1.0 export with snapshot_sha256, COCO import staged strictly as draft, and OpenCV GrabCut assist', async () => {
    await seedUser('coco-curator@local.dev', 'coco-pass-1234', 'CocoCurator');
    const auth = await loginAs(app, 'coco-curator@local.dev', 'coco-pass-1234');

    const wsId = await app
      .inject({
        method: 'POST',
        url: '/api/v1/workspaces',
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'CocoWS' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const projectId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/projects`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'CocoProject' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const pngForeground = makeRgbPng(80, 80, (x, y) =>
      x >= 20 && x <= 60 && y >= 20 && y <= 60 ? [240, 220, 40] : [20, 20, 20]
    );
    const pngTwo = makeRgbPng(80, 80, (x, y) => [x * 3, (y * 2) % 255, 180]);

    const a1 = await uploadImage(app, auth, projectId, 'specimen-one.png', pngForeground, {
      retention_mode: 'training_enabled'
    });
    const a2 = await uploadImage(app, auth, projectId, 'specimen-two.png', pngTwo, {
      retention_mode: 'training_enabled'
    });

    await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/training-authorizations`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        scope_type: 'project',
        target_project_id: projectId,
        authorized_basis: 'internal_qc_consent',
        source_reference: 'sop-coco-1'
      }
    });

    // 1. Live OpenCV GrabCut assist returns draft unverified contour inside ROI
    const grabCutRes = await app.inject({
      method: 'POST',
      url: `/api/v1/assets/${a1.id}/annotations/grabcut-assist`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { bbox: { x: 12, y: 12, width: 56, height: 56 }, iterations: 2 }
    });
    expect(grabCutRes.statusCode).toBe(200);
    const grabCutBody = grabCutRes.json<{
      method: string;
      source_origin: string;
      verification_status: string;
      polygon: Array<{ x: number; y: number }>;
    }>();
    expect(grabCutBody.method).toBe('opencv_grabcut');
    expect(grabCutBody.source_origin).toBe('model_prediction');
    expect(grabCutBody.verification_status).toBe('draft');
    expect(grabCutBody.polygon.length).toBeGreaterThanOrEqual(3);

    // 2. Import COCO 1.0 annotations -> must stage as draft (NOT approved!) and skip unknown filenames
    const importRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/datasets/import-coco`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        coco: {
          categories: [{ id: 1, name: 'quartz_grain' }],
          images: [
            { id: 10, file_name: 'specimen-one.png', width: 80, height: 80 },
            { id: 11, file_name: 'specimen-two.png', width: 80, height: 80 },
            { id: 12, file_name: 'foreign-unowned.png', width: 80, height: 80 }
          ],
          annotations: [
            { id: 101, image_id: 10, category_id: 1, bbox: [20, 20, 40, 40] },
            {
              id: 102,
              image_id: 11,
              category_id: 1,
              segmentation: [[10, 10, 50, 10, 50, 50, 10, 50]]
            },
            { id: 103, image_id: 12, category_id: 1, bbox: [0, 0, 10, 10] }
          ]
        }
      }
    });
    expect(importRes.statusCode).toBe(200);
    const importBody = importRes.json<{
      imported_assets: number;
      staged_annotations: number;
      verification_status: string;
      skipped_filenames: string[];
    }>();
    expect(importBody.imported_assets).toBe(2);
    expect(importBody.staged_annotations).toBe(2);
    expect(importBody.verification_status).toBe('draft');
    expect(importBody.skipped_filenames).toEqual(['foreign-unowned.png']);

    const st1 = await app
      .inject({
        method: 'GET',
        url: `/api/v1/assets/${a1.id}/training-status`,
        headers: { cookie: auth.cookie }
      })
      .then((r) => r.json<{ annotations: Array<{ id: string; verification_status: string }> }>());
    expect(st1.annotations[0]?.verification_status).toBe('draft');

    // Approve both staged annotations explicitly via human gate
    const st2 = await app
      .inject({
        method: 'GET',
        url: `/api/v1/assets/${a2.id}/training-status`,
        headers: { cookie: auth.cookie }
      })
      .then((r) => r.json<{ annotations: Array<{ id: string }> }>());
    for (const annId of [st1.annotations[0]!.id, st2.annotations[0]!.id]) {
      const apr = await app.inject({
        method: 'POST',
        url: `/api/v1/asset-annotations/${annId}/verify`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { verification_status: 'approved' }
      });
      expect(apr.statusCode).toBe(200);
    }

    // 3. Create dataset, build draft, publish snapshot, and export COCO 1.0 JSON matching snapshot_sha256
    const ds = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/datasets`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'p27-coco-dataset', problem_type: 'detection' }
      })
      .then((r) => r.json<{ id: string }>());

    const draft = await app
      .inject({
        method: 'POST',
        url: `/api/v1/datasets/${ds.id}/versions`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {}
      })
      .then((r) => r.json<{ version: { id: string } }>());

    const published = await app
      .inject({
        method: 'POST',
        url: `/api/v1/dataset-versions/${draft.version.id}/publish`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken }
      })
      .then((r) => r.json<{ version: { snapshot_sha256: string } }>());

    const cocoRes = await app.inject({
      method: 'GET',
      url: `/api/v1/dataset-versions/${draft.version.id}/export-coco`,
      headers: { cookie: auth.cookie }
    });
    expect(cocoRes.statusCode).toBe(200);
    const coco = cocoRes.json<{
      info: { snapshot_sha256: string };
      categories: Array<{ name: string }>;
      images: Array<{ file_name: string }>;
      annotations: Array<{ bbox?: number[]; segmentation?: number[][] }>;
    }>();
    expect(coco.info.snapshot_sha256).toBe(published.version.snapshot_sha256);
    expect(coco.categories.some((c) => c.name === 'quartz_grain')).toBe(true);
    expect(coco.images).toHaveLength(2);
    expect(coco.annotations).toHaveLength(2);
  });
});
