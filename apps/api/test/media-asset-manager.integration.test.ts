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
import {
  analysisResults,
  mediaAssets,
  mediaVerificationJobs,
  runtimeResourceSlots,
  users
} from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import {
  type DeletionBlockerProvider,
  MediaLifecycleService
} from '../src/modules/media/media-lifecycle.service.js';
import { reconcileMediaStorage } from '../src/modules/media/reconcile.js';
import { ResourceSlotsService } from '../src/modules/runtime/resource-slots.service.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';
import {
  makeCorruptPngBuffer,
  makeDecompressionBombPngBuffer,
  makeValidMp4Buffer,
  makeValidPngBuffer
} from './helpers/test-media.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';
const WORKER_HEADER_VALUE = 'worker-p15-local-credential-v1';

let dbContext: DbContext;
let tempVarRoot: string;
let mediaStorage: LocalFilesystemMediaStorage;

const publishedDatasetAssetIds = new Set<string>();
const testPublishedDatasetBlockerProvider: DeletionBlockerProvider = {
  blockerClass: 'published_dataset',
  async findBlockers(_db, assetId) {
    if (!publishedDatasetAssetIds.has(assetId)) {
      return [];
    }
    return [
      {
        blocker_class: 'published_dataset',
        resource_id: `ds_pub_${assetId.slice(0, 12)}`,
        summary: 'Referenced by immutable published dataset snapshot'
      }
    ];
  }
};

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
    nodeName: 'p15-test-node',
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

async function createWsProject(
  targetApp: FastifyInstance,
  auth: { cookie: string; csrfToken: string },
  wsName = 'P15 Media Lab'
): Promise<{ workspaceId: string; projectId: string }> {
  const wsRes = await targetApp.inject({
    method: 'POST',
    url: '/api/v1/workspaces',
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: { name: wsName }
  });
  expect(wsRes.statusCode).toBe(201);
  const workspaceId = wsRes.json<{ id: string }>().id;

  const prjRes = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/workspaces/${workspaceId}/projects`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: { name: 'Inspection Batch' }
  });
  expect(prjRes.statusCode).toBe(201);
  const projectId = prjRes.json<{ id: string }>().id;
  return { workspaceId, projectId };
}

async function uploadMediaViaApi(
  targetApp: FastifyInstance,
  auth: { cookie: string; csrfToken: string },
  projectId: string,
  opts: {
    filename: string;
    mimeType: string;
    bytes: Buffer;
    width?: number;
    height?: number;
    durationMs?: number;
    retentionMode?: 'standard' | 'training_enabled' | 'ephemeral';
    retentionExpiresAt?: string;
  }
) {
  const initRes = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/projects/${projectId}/uploads`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {
      original_filename: opts.filename,
      mime_type: opts.mimeType,
      expected_size: opts.bytes.byteLength,
      chunk_size: opts.bytes.byteLength
    }
  });
  expect(initRes.statusCode).toBe(201);
  const uploadId = initRes.json<{ id: string }>().id;

  const putRes = await targetApp.inject({
    method: 'PUT',
    url: `/api/v1/uploads/${uploadId}/chunks/0`,
    headers: {
      cookie: auth.cookie,
      'x-csrf-token': auth.csrfToken,
      'content-type': 'application/octet-stream'
    },
    payload: opts.bytes
  });
  expect(putRes.statusCode).toBe(200);

  return targetApp.inject({
    method: 'POST',
    url: `/api/v1/uploads/${uploadId}/finalize`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {
      ...(opts.width !== undefined ? { width: opts.width } : {}),
      ...(opts.height !== undefined ? { height: opts.height } : {}),
      ...(opts.durationMs !== undefined ? { duration_ms: opts.durationMs } : {}),
      ...(opts.retentionMode !== undefined ? { retention_mode: opts.retentionMode } : {}),
      ...(opts.retentionExpiresAt !== undefined
        ? { retention_expires_at: opts.retentionExpiresAt }
        : {})
    }
  });
}

beforeAll(async () => {
  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p15-'));
  const config = makeTestConfig(tempVarRoot);
  dbContext = createDb(TEST_DB_URL);
  await runMigrations(dbContext.pool, config.migrationsDir);

  mediaStorage = new LocalFilesystemMediaStorage(tempVarRoot);
  await mediaStorage.ensureLayout();
});

beforeEach(async () => {
  publishedDatasetAssetIds.clear();
  await dbContext.pool.query(
    'TRUNCATE TABLE media_retention_events, media_retention_holds, media_verification_jobs, sync_operation_receipts, annotation_drafts, export_artifacts, review_records, annotations, result_corrections, measurements, calibration_profiles, analysis_results, job_events, job_inputs, analysis_jobs, device_sessions, pairing_sessions, devices, media_derivatives, upload_chunks, upload_sessions, media_assets, capture_sessions, audit_events, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
  );
  await dbContext.pool.query(
    'UPDATE runtime_resource_slots SET owner_job_id = NULL, owner_job_kind = NULL, worker_id = NULL, lease_token = NULL, acquired_at = NULL, heartbeat_at = NULL, lease_expires_at = NULL'
  );
  await fs.rm(path.join(tempVarRoot, 'data'), { recursive: true, force: true });
  await mediaStorage.ensureLayout();
});

afterAll(async () => {
  await dbContext.close();
  if (tempVarRoot) {
    await fs.rm(tempVarRoot, { recursive: true, force: true });
  }
});

describe('P15 Media Asset Manager integration tests', () => {
  it('enforces quarantine probing, rejects forged client dimensions, rejects corrupt & bomb PNGs, and probes video', async () => {
    const deferredApp = await buildApp({
      config: makeTestConfig(tempVarRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      workerAuthToken: WORKER_HEADER_VALUE,
      autoVerifyOnFinalize: false
    });

    try {
      await seedUser('owner@local.dev', 'owner-pass-123', 'Owner');
      const owner = await loginAs(deferredApp, 'owner@local.dev', 'owner-pass-123');
      const { projectId } = await createWsProject(deferredApp, owner);

      // 1. Upload valid 17x13 PNG with forged client width=99999 while autoVerify is off
      const validPng = makeValidPngBuffer(0x22, 0x33, { width: 17, height: 13 });
      const finDeferred = await uploadMediaViaApi(deferredApp, owner, projectId, {
        filename: 'specimen.png',
        mimeType: 'image/png',
        bytes: validPng,
        width: 99999,
        height: 88888,
        retentionMode: 'training_enabled'
      });
      expect(finDeferred.statusCode).toBe(201);
      const qAsset = finDeferred.json<{
        asset: {
          id: string;
          state: string;
          verification_status: string;
          width: number | null;
          height: number | null;
          client_declared_metadata: Record<string, unknown>;
          retention_mode: string;
        };
      }>().asset;

      expect(qAsset.state).toBe('quarantined');
      expect(qAsset.verification_status).toBe('pending_verification');
      expect(qAsset.width).toBeNull();
      expect(qAsset.height).toBeNull();
      expect(qAsset.client_declared_metadata).toMatchObject({ width: 99999, height: 88888 });
      expect(qAsset.retention_mode).toBe('training_enabled');
      expect((await mediaStorage.listStoredKeys('quarantine')).length).toBe(1);
      expect((await mediaStorage.listStoredKeys('originals')).length).toBe(0);

      // Quarantined asset must be blocked from GET /content and new analysis jobs
      const qContent = await deferredApp.inject({
        method: 'GET',
        url: `/api/v1/assets/${qAsset.id}/content`,
        headers: { cookie: owner.cookie }
      });
      expect(qContent.statusCode).toBe(409);
      expect(qContent.json<{ error: { code: string } }>().error.code).toBe('ASSET_NOT_READY');

      // Promote via worker media-verification claim -> verify-structure runs inline
      const verRes = await deferredApp.inject({
        method: 'POST',
        url: `/api/v1/assets/${qAsset.id}/verify-structure`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {}
      });
      expect(verRes.statusCode).toBe(200);
      const promoted = verRes.json<{
        asset: {
          state: string;
          verification_status: string;
          width: number;
          height: number;
          verified_probed_at: string | null;
        };
      }>().asset;
      expect(promoted.state).toBe('ready');
      expect(promoted.verification_status).toBe('verified');
      expect(promoted.width).toBe(17);
      expect(promoted.height).toBe(13);
      expect(promoted.verified_probed_at).not.toBeNull();
      expect((await mediaStorage.listStoredKeys('quarantine')).length).toBe(0);
      expect((await mediaStorage.listStoredKeys('originals')).length).toBe(1);

      // Default thumbnail + preview auto-generated
      const drvs = (
        await deferredApp.inject({
          method: 'GET',
          url: `/api/v1/assets/${qAsset.id}/derivatives`,
          headers: { cookie: owner.cookie }
        })
      ).json<{ derivatives: Array<{ derivative_kind: string; status: string }> }>().derivatives;
      expect(drvs.map((d) => d.derivative_kind).sort()).toEqual(['preview', 'thumbnail']);
      expect(drvs.every((d) => d.status === 'ready')).toBe(true);
    } finally {
      await deferredApp.close();
    }

    // Inline app for corrupt PNG, decompression bomb, and video verification
    const app = await buildApp({
      config: makeTestConfig(tempVarRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      workerAuthToken: WORKER_HEADER_VALUE
    });
    try {
      await seedUser('owner2@local.dev', 'owner-pass-123', 'Owner2');
      const owner2 = await loginAs(app, 'owner2@local.dev', 'owner-pass-123');
      const { projectId } = await createWsProject(app, owner2, 'Inline Quarantine WS');

      // 2. Corrupt PNG -> verification_failed & blocked from /content and jobs
      const corruptFin = await uploadMediaViaApi(app, owner2, projectId, {
        filename: 'corrupt.png',
        mimeType: 'image/png',
        bytes: makeCorruptPngBuffer()
      });
      expect(corruptFin.statusCode).toBe(201);
      const corruptAsset = corruptFin.json<{
        asset: { id: string; state: string; verification_error_code: string };
      }>().asset;
      expect(corruptAsset.state).toBe('verification_failed');
      expect(corruptAsset.verification_error_code).toBe('CORRUPT_IMAGE_DATA');

      const corruptContent = await app.inject({
        method: 'GET',
        url: `/api/v1/assets/${corruptAsset.id}/content`,
        headers: { cookie: owner2.cookie }
      });
      expect(corruptContent.statusCode).toBe(409);
      expect(corruptContent.json<{ error: { code: string } }>().error.code).toBe(
        'ASSET_VERIFICATION_FAILED'
      );

      // 3. Decompression bomb (6000x5000 = 30 MP > 25 MP cap) -> verification_failed
      const bombFin = await uploadMediaViaApi(app, owner2, projectId, {
        filename: 'bomb.png',
        mimeType: 'image/png',
        bytes: makeDecompressionBombPngBuffer()
      });
      expect(bombFin.statusCode).toBe(201);
      const bombAsset = bombFin.json<{
        asset: { id: string; state: string; verification_error_code: string };
      }>().asset;
      expect(bombAsset.state).toBe('verification_failed');
      expect(['DECOMPRESSION_BOMB', 'IMAGE_DIMENSIONS_EXCEED_LIMIT']).toContain(
        bombAsset.verification_error_code
      );

      // 4. Valid tiny MP4 verified with ffprobe; truncated MP4 rejected
      const validMp4 = makeValidMp4Buffer();
      const mp4Fin = await uploadMediaViaApi(app, owner2, projectId, {
        filename: 'motion.mp4',
        mimeType: 'video/mp4',
        bytes: validMp4
      });
      expect(mp4Fin.statusCode).toBe(201);
      const mp4Asset = mp4Fin.json<{
        asset: {
          id: string;
          state: string;
          verification_status: string;
          width: number;
          height: number;
          duration_ms: number;
        };
      }>().asset;
      expect(mp4Asset.state).toBe('ready');
      expect(mp4Asset.verification_status).toBe('verified');
      expect(mp4Asset.width).toBe(320);
      expect(mp4Asset.height).toBe(240);
      expect(mp4Asset.duration_ms).toBeGreaterThanOrEqual(900);

      const truncatedMp4Fin = await uploadMediaViaApi(app, owner2, projectId, {
        filename: 'truncated.mp4',
        mimeType: 'video/mp4',
        bytes: validMp4.subarray(0, 48)
      });
      expect(truncatedMp4Fin.statusCode).toBe(201);
      expect(
        truncatedMp4Fin.json<{ asset: { state: string; verification_status: string } }>().asset
      ).toMatchObject({
        state: 'verification_failed',
        verification_status: 'verification_failed'
      });
    } finally {
      await app.close();
    }
  });

  it('enforces legacy media verification gate (409 ASSET_REQUIRES_VERIFICATION), concurrent coalescing, in-place backfill, and failure recovery', async () => {
    const app = await buildApp({
      config: makeTestConfig(tempVarRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      workerAuthToken: WORKER_HEADER_VALUE
    });
    try {
      const ownerId = await seedUser('legacy-owner@local.dev', 'owner-pass-123', 'Legacy Owner');
      await seedUser('legacy-member@local.dev', 'member-pass-123', 'Legacy Member');
      const owner = await loginAs(app, 'legacy-owner@local.dev', 'owner-pass-123');
      const member = await loginAs(app, 'legacy-member@local.dev', 'member-pass-123');
      const { workspaceId, projectId } = await createWsProject(app, owner, 'Legacy Gate WS');

      await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${workspaceId}/members`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { email: 'legacy-member@local.dev', role: 'member' }
      });

      // Seed legacy asset: state = 'ready', verified_probed_at = NULL
      const legacyBytes = makeValidPngBuffer(0x55, 0x66, { width: 21, height: 15 });
      const legacyKey = mediaStorage.buildOriginalKey('ast_legacy_valid_001', 'png');
      const stored = await mediaStorage.writeOriginalAtomic(legacyKey, legacyBytes);

      await dbContext.db.insert(mediaAssets).values({
        id: 'ast_legacy_valid_001',
        workspaceId,
        projectId,
        assetKind: 'image',
        storageKey: legacyKey,
        originalFilename: 'legacy_valid.png',
        mimeType: 'image/png',
        byteSize: stored.byteSize,
        sha256: stored.sha256,
        state: 'ready',
        verifiedProbedAt: null
      });

      // 1. Metadata & SHA-256 /verify remain compatible; asset classified as legacy_unverified
      const metaRes = await app.inject({
        method: 'GET',
        url: '/api/v1/assets/ast_legacy_valid_001',
        headers: { cookie: owner.cookie }
      });
      expect(metaRes.statusCode).toBe(200);
      expect(metaRes.json<{ state: string; verification_status: string }>().state).toBe('ready');
      expect(metaRes.json<{ verification_status: string }>().verification_status).toBe(
        'legacy_unverified'
      );

      const shaRes = await app.inject({
        method: 'GET',
        url: '/api/v1/assets/ast_legacy_valid_001/verify',
        headers: { cookie: owner.cookie }
      });
      expect(shaRes.statusCode).toBe(200);
      expect(shaRes.json<{ valid: boolean; verification_status: string }>().valid).toBe(true);
      expect(shaRes.json<{ verification_status: string }>().verification_status).toBe(
        'legacy_unverified'
      );

      // 2. GET /content, new analysis job, and derivatives reject with 409 ASSET_REQUIRES_VERIFICATION
      const blockedContent = await app.inject({
        method: 'GET',
        url: '/api/v1/assets/ast_legacy_valid_001/content',
        headers: { cookie: owner.cookie }
      });
      expect(blockedContent.statusCode).toBe(409);
      expect(blockedContent.json<{ error: { code: string } }>().error.code).toBe(
        'ASSET_REQUIRES_VERIFICATION'
      );

      const blockedJob = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/analysis-jobs`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {
          task_pack_id: 'baseline-inspection',
          task_pack_version: '0.1.0',
          input_asset_ids: ['ast_legacy_valid_001']
        }
      });
      expect(blockedJob.statusCode).toBe(409);
      expect(blockedJob.json<{ error: { code: string } }>().error.code).toBe(
        'ASSET_REQUIRES_VERIFICATION'
      );

      const blockedDeriv = await app.inject({
        method: 'POST',
        url: '/api/v1/assets/ast_legacy_valid_001/derivatives/generate',
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { derivative_kind: 'thumbnail' }
      });
      expect(blockedDeriv.statusCode).toBe(409);
      expect(blockedDeriv.json<{ error: { code: string } }>().error.code).toBe(
        'ASSET_REQUIRES_VERIFICATION'
      );

      // 3. Concurrent async verify-structure calls coalesce onto a single active verification job
      const [reqA, reqB] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/v1/assets/ast_legacy_valid_001/verify-structure?async=true',
          headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
          payload: {}
        }),
        app.inject({
          method: 'POST',
          url: '/api/v1/assets/ast_legacy_valid_001/verify-structure?async=true',
          headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
          payload: {}
        })
      ]);
      expect(reqA.statusCode).toBe(200);
      expect(reqB.statusCode).toBe(200);
      expect(reqA.json<{ job: { id: string } }>().job.id).toBe(
        reqB.json<{ job: { id: string } }>().job.id
      );

      // Run in-place verification -> unlocks access WITHOUT moving originals/ key
      const resourceSlots = new ResourceSlotsService(dbContext.db);
      const lifecycle = new MediaLifecycleService(dbContext.db, mediaStorage, resourceSlots);
      const verOutcome = await lifecycle.processVerificationJobById(
        reqA.json<{ job: { id: string } }>().job.id,
        'test-legacy-worker'
      );
      expect(verOutcome?.asset.verification_status).toBe('verified');
      expect(verOutcome?.asset.width).toBe(21);
      expect(verOutcome?.asset.height).toBe(15);
      expect(await mediaStorage.exists(legacyKey)).toBe(true);

      // Post-verification /content & job creation now succeed
      const okContent = await app.inject({
        method: 'GET',
        url: '/api/v1/assets/ast_legacy_valid_001/content',
        headers: { cookie: owner.cookie }
      });
      expect(okContent.statusCode).toBe(200);
      expect(okContent.rawPayload.equals(legacyBytes)).toBe(true);

      const okJob = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/analysis-jobs`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {
          task_pack_id: 'baseline-inspection',
          task_pack_version: '0.1.0',
          input_asset_ids: ['ast_legacy_valid_001']
        }
      });
      expect(okJob.statusCode).toBe(201);

      // 4. Corrupt legacy asset -> fails in-place probe -> blocks access, preserves file, owner re-verifies after recovery
      const badLegacyBytes = makeCorruptPngBuffer();
      const badLegacyKey = mediaStorage.buildOriginalKey('ast_legacy_corrupt_001', 'png');
      const badStored = await mediaStorage.writeOriginalAtomic(badLegacyKey, badLegacyBytes);
      await dbContext.db.insert(mediaAssets).values({
        id: 'ast_legacy_corrupt_001',
        workspaceId,
        projectId,
        assetKind: 'image',
        storageKey: badLegacyKey,
        originalFilename: 'legacy_corrupt.png',
        mimeType: 'image/png',
        byteSize: badStored.byteSize,
        sha256: badStored.sha256,
        state: 'ready',
        verifiedProbedAt: null
      });

      const cliBackfill = await lifecycle.backfillLegacyUnverifiedAssets(50);
      expect(cliBackfill).toEqual({ scanned: 1, verified: 0, failed: 1 });

      // File preserved on disk despite verification_failed; /content blocked
      expect(await mediaStorage.exists(badLegacyKey)).toBe(true);
      const failedAccess = await app.inject({
        method: 'GET',
        url: '/api/v1/assets/ast_legacy_corrupt_001/content',
        headers: { cookie: owner.cookie }
      });
      expect(failedAccess.statusCode).toBe(409);
      expect(failedAccess.json<{ error: { code: string } }>().error.code).toBe(
        'ASSET_VERIFICATION_FAILED'
      );

      // Non-admin member cannot re-verify verification_failed
      const memberReverify = await app.inject({
        method: 'POST',
        url: '/api/v1/assets/ast_legacy_corrupt_001/verify-structure',
        headers: { cookie: member.cookie, 'x-csrf-token': member.csrfToken },
        payload: {}
      });
      expect(memberReverify.statusCode).toBe(403);

      // Owner replaces corrupted disk bytes with genuine PNG + updates sha256 and re-verifies cleanly
      const fixedBytes = makeValidPngBuffer(0x77, 0x88, { width: 12, height: 10 });
      const fixedStored = await mediaStorage.writeOriginalAtomic(badLegacyKey, fixedBytes);
      await dbContext.db
        .update(mediaAssets)
        .set({ byteSize: fixedStored.byteSize, sha256: fixedStored.sha256 })
        .where(eq(mediaAssets.id, 'ast_legacy_corrupt_001'));

      const ownerReverify = await app.inject({
        method: 'POST',
        url: '/api/v1/assets/ast_legacy_corrupt_001/verify-structure',
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {}
      });
      expect(ownerReverify.statusCode).toBe(200);
      expect(
        ownerReverify.json<{ asset: { verification_status: string } }>().asset.verification_status
      ).toBe('verified');
      void ownerId;
    } finally {
      await app.close();
    }
  });

  it('recovers from crash after atomic promotion move before DB commit and flags missing original anomaly', async () => {
    const app = await buildApp({
      config: makeTestConfig(tempVarRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      workerAuthToken: WORKER_HEADER_VALUE,
      autoVerifyOnFinalize: false
    });
    try {
      await seedUser('crash@local.dev', 'crash-pass-123', 'CrashTester');
      const owner = await loginAs(app, 'crash@local.dev', 'crash-pass-123');
      const { projectId } = await createWsProject(app, owner, 'Crash Recovery WS');

      const pngBytes = makeValidPngBuffer(0x91, 0x22, { width: 16, height: 16 });
      const fin = await uploadMediaViaApi(app, owner, projectId, {
        filename: 'crash_promote.png',
        mimeType: 'image/png',
        bytes: pngBytes
      });
      const assetId = fin.json<{ asset: { id: string } }>().asset.id;

      const jobs = await dbContext.db
        .select()
        .from(mediaVerificationJobs)
        .where(eq(mediaVerificationJobs.assetId, assetId));
      expect(jobs).toHaveLength(1);

      const resourceSlots = new ResourceSlotsService(dbContext.db);
      const lifecycle = new MediaLifecycleService(dbContext.db, mediaStorage, resourceSlots);

      // Simulate crash immediately after quarantine -> originals rename BEFORE DB commit
      await expect(
        lifecycle.processVerificationJobById(jobs[0]!.id, 'crashing-worker', {
          simulateCrashAfterMove: true
        })
      ).rejects.toThrow('SIMULATED_CRASH_AFTER_PROMOTION_MOVE');

      // Simulate crashed worker's lease expiring before reconciliation runs
      await dbContext.pool.query(
        "UPDATE media_verification_jobs SET lease_expires_at = NOW() - INTERVAL '5 seconds' WHERE id = $1",
        [jobs[0]!.id]
      );
      await dbContext.pool.query(
        "UPDATE runtime_resource_slots SET lease_expires_at = NOW() - INTERVAL '5 seconds' WHERE owner_job_id = $1",
        [jobs[0]!.id]
      );

      // Reconciler detects promoted file at originals/ with quarantined/verifying DB row and completes recovery!
      const report = await reconcileMediaStorage(dbContext.db, mediaStorage, {
        dryRun: false,
        mediaLifecycle: lifecycle
      });
      expect(report.recoveredPromotions).toEqual([assetId]);

      const recovered = (
        await app.inject({
          method: 'GET',
          url: `/api/v1/assets/${assetId}`,
          headers: { cookie: owner.cookie }
        })
      ).json<{ state: string; verification_status: string; width: number }>();
      expect(recovered.state).toBe('ready');
      expect(recovered.verification_status).toBe('verified');
      expect(recovered.width).toBe(16);

      // Missing original file on ready asset -> flags integrity_anomaly_code without silent delete
      const [row] = await dbContext.db
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, assetId));
      await mediaStorage.delete(row!.storageKey);

      const anomalyReport = await reconcileMediaStorage(dbContext.db, mediaStorage, {
        dryRun: false,
        mediaLifecycle: lifecycle
      });
      expect(anomalyReport.flaggedIntegrityAnomalies).toContain(assetId);

      const flaggedAsset = (
        await app.inject({
          method: 'GET',
          url: `/api/v1/assets/${assetId}`,
          headers: { cookie: owner.cookie }
        })
      ).json<{ integrity_anomaly_code: string | null }>();
      expect(flaggedAsset.integrity_anomaly_code).toBe('MISSING_ORIGINAL_ON_DISK');
    } finally {
      await app.close();
    }
  });

  it('manages expanded derivative lifecycle (queued/processing/failed/cancelled/ready), cleans lost-lease files, and keeps original immutable', async () => {
    const app = await buildApp({
      config: makeTestConfig(tempVarRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      workerAuthToken: WORKER_HEADER_VALUE
    });
    try {
      await seedUser('drv@local.dev', 'drv-pass-1234', 'DrvOwner');
      const owner = await loginAs(app, 'drv@local.dev', 'drv-pass-1234');
      const { projectId } = await createWsProject(app, owner, 'Derivative Lifecycle WS');

      const fin = await uploadMediaViaApi(app, owner, projectId, {
        filename: 'source.png',
        mimeType: 'image/png',
        bytes: makeValidPngBuffer(0x31, 0x41, { width: 24, height: 24 })
      });
      const assetId = fin.json<{ asset: { id: string; sha256: string } }>().asset.id;
      const origSha = fin.json<{ asset: { sha256: string } }>().asset.sha256;

      // Queue derivative asynchronously
      const qRes = await app.inject({
        method: 'POST',
        url: `/api/v1/assets/${assetId}/derivatives/generate?async=true`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { derivative_kind: 'normalized', parameters: { target: 'gray' } }
      });
      expect(qRes.statusCode).toBe(201);
      const drvId = qRes.json<{ id: string; status: string }>().id;
      expect(qRes.json<{ status: string }>().status).toBe('queued');

      // Claim -> fail -> parent asset remains completely untouched & verified
      const claim1 = (
        await app.inject({
          method: 'POST',
          url: '/api/v1/worker/derivatives/claim',
          headers: { 'x-worker-token': WORKER_HEADER_VALUE },
          payload: { worker_id: 'drv-w1', lease_seconds: 20 }
        })
      ).json<{ claim: { derivative: { id: string; status: string }; lease_token: string } }>()
        .claim;
      expect(claim1.derivative.id).toBe(drvId);
      expect(claim1.derivative.status).toBe('processing');

      const failRes = await app.inject({
        method: 'POST',
        url: `/api/v1/worker/derivatives/${drvId}/fail`,
        headers: { 'x-worker-token': WORKER_HEADER_VALUE },
        payload: {
          worker_id: 'drv-w1',
          lease_token: claim1.lease_token,
          error_code: 'OOM_GUARD',
          error_message: 'Simulated derivative failure'
        }
      });
      expect(failRes.statusCode).toBe(200);
      expect(failRes.json<{ status: string }>().status).toBe('failed');

      const origVerify = await app.inject({
        method: 'GET',
        url: `/api/v1/assets/${assetId}/verify`,
        headers: { cookie: owner.cookie }
      });
      expect(origVerify.json<{ valid: boolean; stored_sha256: string }>().valid).toBe(true);
      expect(origVerify.json<{ stored_sha256: string }>().stored_sha256).toBe(origSha);

      // Retry -> claim -> cancel mid-flight -> late completion/fail fenced & cleaned up
      const retryRes = await app.inject({
        method: 'POST',
        url: `/api/v1/assets/${assetId}/derivatives/${drvId}/retry?async=true`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {}
      });
      expect(retryRes.statusCode).toBe(200);
      expect(retryRes.json<{ status: string }>().status).toBe('queued');

      const claim2 = (
        await app.inject({
          method: 'POST',
          url: '/api/v1/worker/derivatives/claim',
          headers: { 'x-worker-token': WORKER_HEADER_VALUE },
          payload: { worker_id: 'drv-w2', lease_seconds: 20 }
        })
      ).json<{ claim: { lease_token: string } }>().claim;

      const cancelRes = await app.inject({
        method: 'POST',
        url: `/api/v1/assets/${assetId}/derivatives/${drvId}/cancel`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {}
      });
      expect(cancelRes.statusCode).toBe(200);
      expect(cancelRes.json<{ status: string }>().status).toBe('cancelled');

      const tempFile = mediaStorage.createTempFilePath('lost_lease', 'webp');
      await fs.writeFile(tempFile, Buffer.from('WEBPDATA'));
      const orphanTargetKey = mediaStorage.buildDerivativeKey(drvId, 'normalized', 'webp');
      await mediaStorage.writeDerivativeFromTempAtomic(tempFile, orphanTargetKey);

      const resourceSlots = new ResourceSlotsService(dbContext.db);
      const lifecycle = new MediaLifecycleService(dbContext.db, mediaStorage, resourceSlots);
      await expect(
        lifecycle.completeDerivativeJob(drvId, 'drv-w2', claim2.lease_token, {
          storageKey: orphanTargetKey,
          mimeType: 'image/webp',
          byteSize: 8,
          sha256: crypto.createHash('sha256').update('WEBPDATA').digest('hex')
        })
      ).rejects.toMatchObject({ code: 'DERIVATIVE_CANCELLED' });

      // Lost/cancelled derivative file must have been unlinked immediately
      expect(await mediaStorage.exists(orphanTargetKey)).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('independently enforces all 6 deletion blocker classes, immutable retention events, safe delete/restore/purge, and owner forced exception provenance', async () => {
    const app = await buildApp({
      config: makeTestConfig(tempVarRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      workerAuthToken: WORKER_HEADER_VALUE,
      deletionBlockerProviders: [testPublishedDatasetBlockerProvider]
    });
    try {
      await seedUser('del-owner@local.dev', 'owner-pass-123', 'DelOwner');
      await seedUser('del-admin@local.dev', 'admin-pass-123', 'DelAdmin');
      const owner = await loginAs(app, 'del-owner@local.dev', 'owner-pass-123');
      const admin = await loginAs(app, 'del-admin@local.dev', 'admin-pass-123');
      const { workspaceId, projectId } = await createWsProject(app, owner, 'Safe Deletion WS');

      await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${workspaceId}/members`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { email: 'del-admin@local.dev', role: 'admin' }
      });

      const uploadFresh = async (label: number) => {
        const res = await uploadMediaViaApi(app, owner, projectId, {
          filename: `asset_${label}.png`,
          mimeType: 'image/png',
          bytes: makeValidPngBuffer(label, 0x10)
        });
        expect(res.statusCode).toBe(201);
        return res.json<{ asset: { id: string } }>().asset.id;
      };

      const expectBlockedClass = async (assetId: string, expectedClass: string) => {
        const res = await app.inject({
          method: 'DELETE',
          url: `/api/v1/assets/${assetId}`,
          headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken }
        });
        expect(res.statusCode).toBe(409);
        const body = res.json<{
          error: { code: string; details: { blockers: Array<{ blocker_class: string }> } };
        }>();
        expect(body.error.code).toBe('DELETION_BLOCKED_BY_REFERENCES');
        expect(body.error.details.blockers.map((b) => b.blocker_class)).toContain(expectedClass);
      };

      // Blocker 1: active_job
      const a1 = await uploadFresh(1);
      const j1 = (
        await app.inject({
          method: 'POST',
          url: `/api/v1/projects/${projectId}/analysis-jobs`,
          headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
          payload: {
            task_pack_id: 'baseline-inspection',
            task_pack_version: '0.1.0',
            input_asset_ids: [a1]
          }
        })
      ).json<{ id: string }>().id;
      await expectBlockedClass(a1, 'active_job');
      await app.inject({
        method: 'POST',
        url: `/api/v1/analysis-jobs/${j1}/cancel`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {}
      });

      // Blocker 2: historical_analysis (+ used below for annotation, export, and owner exception)
      const a2 = await uploadFresh(2);
      const j2 = (
        await app.inject({
          method: 'POST',
          url: `/api/v1/projects/${projectId}/analysis-jobs`,
          headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
          payload: {
            task_pack_id: 'baseline-inspection',
            task_pack_version: '0.1.0',
            input_asset_ids: [a2]
          }
        })
      ).json<{ id: string }>().id;
      const claim2 = (
        await app.inject({
          method: 'POST',
          url: '/api/v1/worker/jobs/claim',
          headers: { 'x-worker-token': WORKER_HEADER_VALUE },
          payload: { worker_id: 'del-w', lease_seconds: 30 }
        })
      ).json<{ claim: { lease_token: string } }>().claim;
      const res2 = (
        await app.inject({
          method: 'POST',
          url: `/api/v1/worker/jobs/${j2}/complete`,
          headers: { 'x-worker-token': WORKER_HEADER_VALUE },
          payload: {
            worker_id: 'del-w',
            lease_token: claim2.lease_token,
            result: {
              status: 'complete',
              payload: { particle_count: 5 },
              execution: { runtime: 'p15-test' }
            }
          }
        })
      ).json<{ result: { id: string } }>().result.id;
      await expectBlockedClass(a2, 'historical_analysis');

      // Blocker 3: published_dataset (via DeletionBlockerProvider)
      const a3 = await uploadFresh(3);
      publishedDatasetAssetIds.add(a3);
      await expectBlockedClass(a3, 'published_dataset');
      publishedDatasetAssetIds.delete(a3);

      // Blocker 4: annotation
      const a4 = await uploadFresh(4);
      await app.inject({
        method: 'POST',
        url: `/api/v1/results/${res2}/annotations`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { kind: 'finding_note', body: 'Pin annotation to a4', media_asset_id: a4 }
      });
      await expectBlockedClass(a4, 'annotation');

      // Blocker 5: export_artifact (directly inspect a2 which has historical_analysis + export_artifact)
      await app.inject({
        method: 'POST',
        url: '/api/v1/exports',
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { result_id: res2, format: 'json', redact_sensitive_metadata: true }
      });
      await expectBlockedClass(a2, 'export_artifact');

      // Blocker 6: retention_hold (explicit hold AND unexpired retention_expires_at)
      const a6 = await uploadFresh(6);
      const holdRes = await app.inject({
        method: 'POST',
        url: `/api/v1/assets/${a6}/holds`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { hold_kind: 'legal', reason: 'Legal audit hold' }
      });
      expect(holdRes.statusCode).toBe(201);
      const holdId = holdRes.json<{ id: string }>().id;
      await expectBlockedClass(a6, 'retention_hold');

      // Release hold -> clean soft_delete -> restore -> re-delete -> purge
      const relRes = await app.inject({
        method: 'POST',
        url: `/api/v1/assets/${a6}/holds/${holdId}/release`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { release_reason: 'Hold cleared' }
      });
      expect(relRes.statusCode).toBe(200);

      // Unexpired retention_expires_at alone also blocks deletion
      const futureIso = new Date(Date.now() + 86_400_000).toISOString();
      await app.inject({
        method: 'PATCH',
        url: `/api/v1/assets/${a6}/retention`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { retention_mode: 'standard', retention_expires_at: futureIso }
      });
      await expectBlockedClass(a6, 'retention_hold');

      // Clear expiration -> clean soft_delete -> restore -> soft_delete -> purge preserves tombstone + retention events
      await app.inject({
        method: 'PATCH',
        url: `/api/v1/assets/${a6}/retention`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { retention_mode: 'standard', retention_expires_at: null }
      });
      const softDelRes = await app.inject({
        method: 'DELETE',
        url: `/api/v1/assets/${a6}`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken }
      });
      expect(softDelRes.statusCode).toBe(200);
      expect(softDelRes.json<{ outcome: string }>().outcome).toBe('soft_deleted');

      const restoreRes = await app.inject({
        method: 'POST',
        url: `/api/v1/assets/${a6}/restore`,
        headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrfToken },
        payload: { reason: 'Undo accidental deletion' }
      });
      expect(restoreRes.statusCode).toBe(200);
      expect(restoreRes.json<{ state: string }>().state).toBe('ready');

      // DB protection checks: append-only media_retention_events & ON DELETE RESTRICT on media_assets
      await expect(
        dbContext.pool.query(
          "UPDATE media_retention_events SET event_type = 'tampered' WHERE asset_id = $1",
          [a6]
        )
      ).rejects.toThrow(/append-only/);
      await expect(
        dbContext.pool.query('DELETE FROM media_retention_events WHERE asset_id = $1', [a6])
      ).rejects.toThrow(/append-only/);
      await expect(
        dbContext.pool.query('DELETE FROM media_assets WHERE id = $1', [a6])
      ).rejects.toThrow(/violates foreign key constraint|restrict/i);

      // Owner-only forced exception on a2 (has historical_analysis + export_artifact):
      // Admin denied (403); Owner allowed with force_reason + acknowledge_provenance_impact
      const adminForce = await app.inject({
        method: 'DELETE',
        url: `/api/v1/assets/${a2}`,
        headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrfToken },
        payload: {
          force_exception: true,
          force_reason: 'Admin trying forced purge without owner role',
          acknowledge_provenance_impact: true
        }
      });
      expect(adminForce.statusCode).toBe(403);
      expect(adminForce.json<{ error: { code: string } }>().error.code).toBe(
        'OWNER_EXCEPTION_REQUIRED'
      );

      const ownerForce = await app.inject({
        method: 'DELETE',
        url: `/api/v1/assets/${a2}`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {
          force_exception: true,
          force_reason: 'Owner authorized emergency takedown purge',
          acknowledge_provenance_impact: true
        }
      });
      expect(ownerForce.statusCode).toBe(200);
      expect(ownerForce.json<{ outcome: string }>().outcome).toBe('purged_by_owner_exception');

      // P12 provenance explicitly surfaces purged_by_owner_exception while tombstone + retention ledger remain intact
      const provRes = await app.inject({
        method: 'GET',
        url: `/api/v1/results/${res2}/provenance`,
        headers: { cookie: owner.cookie }
      });
      expect(provRes.statusCode).toBe(200);
      const prov = provRes.json<{
        all_source_media_verified: boolean;
        source_media: Array<{ integrity_status: string; purge_exception_reason?: string }>;
      }>();
      expect(prov.all_source_media_verified).toBe(false);
      expect(prov.source_media[0]?.integrity_status).toBe('purged_by_owner_exception');
      expect(prov.source_media[0]?.purge_exception_reason).toContain('emergency takedown');
    } finally {
      await app.close();
    }
  });

  it('enforces runtime_resource_slots mutual exclusion across workers and fences stale expired workers with 409 LEASE_LOST', async () => {
    const app = await buildApp({
      config: makeTestConfig(tempVarRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      workerAuthToken: WORKER_HEADER_VALUE
    });
    try {
      await seedUser('slots@local.dev', 'slots-pass-123', 'SlotOwner');
      const owner = await loginAs(app, 'slots@local.dev', 'slots-pass-123');
      const { projectId } = await createWsProject(app, owner, 'Resource Slots WS');

      const fin = await uploadMediaViaApi(app, owner, projectId, {
        filename: 'slot.png',
        mimeType: 'image/png',
        bytes: makeValidPngBuffer(0xa1, 0xb2)
      });
      const assetId = fin.json<{ asset: { id: string } }>().asset.id;

      // Queue two jobs concurrently
      const j1 = (
        await app.inject({
          method: 'POST',
          url: `/api/v1/projects/${projectId}/analysis-jobs`,
          headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
          payload: {
            task_pack_id: 'baseline-inspection',
            task_pack_version: '0.1.0',
            input_asset_ids: [assetId],
            client_request_id: 'slot-job-1'
          }
        })
      ).json<{ id: string }>().id;

      const j2 = (
        await app.inject({
          method: 'POST',
          url: `/api/v1/projects/${projectId}/analysis-jobs`,
          headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
          payload: {
            task_pack_id: 'baseline-inspection',
            task_pack_version: '0.1.0',
            input_asset_ids: [assetId],
            client_request_id: 'slot-job-2'
          }
        })
      ).json<{ id: string }>().id;

      // Worker 1 claims Job 1 and occupies heavy_compute_slot_0
      const w1Claim = (
        await app.inject({
          method: 'POST',
          url: '/api/v1/worker/jobs/claim',
          headers: { 'x-worker-token': WORKER_HEADER_VALUE },
          payload: { worker_id: 'worker-process-1', lease_seconds: 30 }
        })
      ).json<{ claim: { job: { id: string }; lease_token: string } }>().claim;
      expect(w1Claim.job.id).toBe(j1);

      // Worker 2 attempts to claim Job 2 while heavy_compute_slot_0 is busy -> MUST return null
      const w2Blocked = (
        await app.inject({
          method: 'POST',
          url: '/api/v1/worker/jobs/claim',
          headers: { 'x-worker-token': WORKER_HEADER_VALUE },
          payload: { worker_id: 'worker-process-2', lease_seconds: 30 }
        })
      ).json<{ claim: unknown }>().claim;
      expect(w2Blocked).toBeNull();

      // Slots diagnostics shows worker-process-1 owns heavy_compute_slot_0
      const slotsRes = await app.inject({
        method: 'GET',
        url: '/api/v1/runtime/resource-slots',
        headers: { cookie: owner.cookie }
      });
      expect(slotsRes.statusCode).toBe(200);
      const heavySlot = slotsRes
        .json<{
          slots: Array<{ slot_key: string; owner_job_id: string | null; worker_id: string | null }>;
        }>()
        .slots.find((s) => s.slot_key === 'heavy_compute_slot_0');
      expect(heavySlot?.owner_job_id).toBe(j1);
      expect(heavySlot?.worker_id).toBe('worker-process-1');

      // Expire Worker 1's lease in PostgreSQL time -> Worker 2 reclaims and takes over!
      await dbContext.pool.query(
        "UPDATE analysis_jobs SET lease_expires_at = NOW() - INTERVAL '10 seconds' WHERE id = $1",
        [j1]
      );
      await dbContext.pool.query(
        "UPDATE runtime_resource_slots SET lease_expires_at = NOW() - INTERVAL '10 seconds' WHERE slot_key = 'heavy_compute_slot_0'"
      );

      const w2Takeover = (
        await app.inject({
          method: 'POST',
          url: '/api/v1/worker/jobs/claim',
          headers: { 'x-worker-token': WORKER_HEADER_VALUE },
          payload: { worker_id: 'worker-process-2', lease_seconds: 30 }
        })
      ).json<{ claim: { job: { id: string }; lease_token: string } | null }>().claim;
      expect(w2Takeover).not.toBeNull();
      expect(w2Takeover!.lease_token).not.toBe(w1Claim.lease_token);

      // Stale Worker 1 tries heartbeat and complete with expired lease token -> MUST fail with 409 LEASE_LOST!
      const staleHb = await app.inject({
        method: 'POST',
        url: `/api/v1/worker/jobs/${j1}/heartbeat`,
        headers: { 'x-worker-token': WORKER_HEADER_VALUE },
        payload: {
          worker_id: 'worker-process-1',
          lease_token: w1Claim.lease_token,
          progress_stage: 'stale_step',
          progress_percent: 90
        }
      });
      expect(staleHb.statusCode).toBe(409);
      expect(staleHb.json<{ error: { code: string } }>().error.code).toBe('LEASE_LOST');

      const staleComplete = await app.inject({
        method: 'POST',
        url: `/api/v1/worker/jobs/${j1}/complete`,
        headers: { 'x-worker-token': WORKER_HEADER_VALUE },
        payload: {
          worker_id: 'worker-process-1',
          lease_token: w1Claim.lease_token,
          result: {
            status: 'complete',
            payload: { particle_count: 999 },
            execution: { runtime: 'stale-zombie-worker' }
          }
        }
      });
      expect(staleComplete.statusCode).toBe(409);
      expect(staleComplete.json<{ error: { code: string } }>().error.code).toBe('LEASE_LOST');
      expect((await dbContext.db.select().from(analysisResults)).length).toBe(0);

      // Worker 2 completes its claimed job cleanly -> heavy_compute_slot_0 released
      const w2Complete = await app.inject({
        method: 'POST',
        url: `/api/v1/worker/jobs/${w2Takeover!.job.id}/complete`,
        headers: { 'x-worker-token': WORKER_HEADER_VALUE },
        payload: {
          worker_id: 'worker-process-2',
          lease_token: w2Takeover!.lease_token,
          result: {
            status: 'complete',
            payload: { particle_count: 7 },
            execution: { runtime: 'healthy-worker-2' }
          }
        }
      });
      expect(w2Complete.statusCode).toBe(200);

      const finalSlotRes = await dbContext.db
        .select()
        .from(runtimeResourceSlots)
        .where(eq(runtimeResourceSlots.slotKey, 'heavy_compute_slot_0'));
      expect(finalSlotRes[0]?.ownerJobId).toBeNull();
      void j2;
    } finally {
      await app.close();
    }
  });

  it('supports server-side paginated filtering by q, retention_mode, and verification_status (P25)', async () => {
    const app = await buildApp({
      config: makeTestConfig(tempVarRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      workerAuthToken: WORKER_HEADER_VALUE
    });

    try {
      await seedUser('owner-p25@local.dev', 'owner-pass-123', 'P25 Owner');
      const owner = await loginAs(app, 'owner-p25@local.dev', 'owner-pass-123');
      const { projectId } = await createWsProject(app, owner);

      const png1 = makeValidPngBuffer(0x11, 0x22, { width: 32, height: 24 });
      const png2 = makeValidPngBuffer(0x33, 0x44, { width: 32, height: 24 });
      const png3 = makeValidPngBuffer(0x55, 0x66, { width: 32, height: 24 });

      await uploadMediaViaApi(app, owner, projectId, {
        filename: 'alpha_sample.png',
        mimeType: 'image/png',
        bytes: png1,
        retentionMode: 'standard'
      });
      await uploadMediaViaApi(app, owner, projectId, {
        filename: 'beta_grain.png',
        mimeType: 'image/png',
        bytes: png2,
        retentionMode: 'training_enabled'
      });
      await uploadMediaViaApi(app, owner, projectId, {
        filename: 'alpha_ephemeral.png',
        mimeType: 'image/png',
        bytes: png3,
        retentionMode: 'ephemeral'
      });

      const page1 = await app.inject({
        method: 'GET',
        url: `/api/v1/projects/${projectId}/assets?q=alpha&limit=1&offset=0`,
        headers: { cookie: owner.cookie }
      });
      expect(page1.statusCode).toBe(200);
      const p1Body = page1.json<{
        assets: Array<{ original_filename: string }>;
        total_count: number;
        limit: number;
        offset: number;
      }>();
      expect(p1Body.total_count).toBe(2);
      expect(p1Body.assets).toHaveLength(1);
      expect(p1Body.limit).toBe(1);
      expect(p1Body.offset).toBe(0);

      const page2 = await app.inject({
        method: 'GET',
        url: `/api/v1/projects/${projectId}/assets?q=alpha&limit=1&offset=1`,
        headers: { cookie: owner.cookie }
      });
      expect(page2.statusCode).toBe(200);
      const p2Body = page2.json<{
        assets: Array<{ original_filename: string }>;
        total_count: number;
      }>();
      expect(p2Body.total_count).toBe(2);
      expect(p2Body.assets).toHaveLength(1);
      expect(p2Body.assets[0]?.original_filename).not.toBe(p1Body.assets[0]?.original_filename);

      const trainFilter = await app.inject({
        method: 'GET',
        url: `/api/v1/projects/${projectId}/assets?retention_mode=training_enabled&verification_status=verified`,
        headers: { cookie: owner.cookie }
      });
      expect(trainFilter.statusCode).toBe(200);
      const tfBody = trainFilter.json<{
        assets: Array<{ original_filename: string; retention_mode: string }>;
        total_count: number;
      }>();
      expect(tfBody.total_count).toBe(1);
      expect(tfBody.assets[0]?.original_filename).toBe('beta_grain.png');
      expect(tfBody.assets[0]?.retention_mode).toBe('training_enabled');
    } finally {
      await app.close();
    }
  });
});
