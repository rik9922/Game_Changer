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
import { uploadSessions, users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { reconcileMediaStorage } from '../src/modules/media/reconcile.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';
import { makeValidMp4Buffer, makeValidPngBuffer } from './helpers/test-media.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';

let dbContext: DbContext;
let app: FastifyInstance;
let tempVarRoot: string;
let mediaStorage: LocalFilesystemMediaStorage;

function makePngBuffer(extraBytes = 100): Buffer {
  return makeValidPngBuffer(0x42, extraBytes);
}

function makeMp4Buffer(_extraBytes = 64): Buffer {
  return makeValidMp4Buffer();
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
  email: string,
  password: string
): Promise<{ cookie: string; csrfToken: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/session',
    payload: { email, password }
  });
  expect(res.statusCode).toBe(200);
  const body = res.json<{ csrf_token: string }>();
  return { cookie: extractCookieValue(res.headers['set-cookie']), csrfToken: body.csrf_token };
}

async function createWorkspaceAndProject(auth: { cookie: string; csrfToken: string }) {
  const wsRes = await app.inject({
    method: 'POST',
    url: '/api/v1/workspaces',
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: { name: 'Media Lab' }
  });
  expect(wsRes.statusCode).toBe(201);
  const wsId = wsRes.json<{ id: string }>().id;

  const prjRes = await app.inject({
    method: 'POST',
    url: `/api/v1/workspaces/${wsId}/projects`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: { name: 'Media Batch 1' }
  });
  expect(prjRes.statusCode).toBe(201);
  const projectId = prjRes.json<{ id: string }>().id;
  return { wsId, projectId };
}

beforeAll(async () => {
  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ci-p04-test-'));
  const repoRoot = findRepoRoot();
  const migrationsDir = path.join(repoRoot, 'database', 'migrations');

  dbContext = createDb(TEST_DB_URL);
  await runMigrations(dbContext.pool, migrationsDir);

  const config: AppConfig = {
    nodeEnv: 'test',
    apiHost: '127.0.0.1',
    apiPort: 0,
    webOrigin: 'http://localhost:5173',
    databaseUrl: TEST_DB_URL,
    varRoot: tempVarRoot,
    migrationsDir,
    sessionSecret: 'test-only-p04-secret-'.padEnd(40, 'a'),
    minFreeDiskMb: 1,
    logLevel: 'silent',
    nodeName: 'p04-test-node',
    shutdownTimeoutMs: 3000,
    workerHeartbeatStaleMs: 30000
  };

  mediaStorage = new LocalFilesystemMediaStorage(tempVarRoot);
  await mediaStorage.ensureLayout();

  app = await buildApp({
    config,
    db: dbContext.db,
    pool: dbContext.pool,
    mediaStorage
  });
});

beforeEach(async () => {
  await dbContext.pool.query(
    'TRUNCATE TABLE audit_events, media_derivatives, upload_chunks, upload_sessions, media_assets, capture_sessions, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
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

describe('P04 media storage & ingestion integration tests', () => {
  it('streams multi-chunk PNG & MP4 uploads, resumes interrupted uploads, preserves originals, and verifies SHA-256', async () => {
    await seedUser('alice@local.dev', 'alice-pass-123', 'Alice');
    const alice = await loginAs('alice@local.dev', 'alice-pass-123');
    const { projectId } = await createWorkspaceAndProject(alice);

    const pngBytes = makePngBuffer(120);
    const pngSha = crypto.createHash('sha256').update(pngBytes).digest('hex');
    const chunkSize = 64;

    const initRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/uploads`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {
        original_filename: 'sand-sample.png',
        mime_type: 'image/png',
        expected_size: pngBytes.byteLength,
        chunk_size: chunkSize,
        expected_sha256: pngSha
      }
    });
    expect(initRes.statusCode).toBe(201);
    const upload = initRes.json<{ id: string; total_chunks: number }>();
    expect(upload.total_chunks).toBe(2);

    const chunk0 = pngBytes.subarray(0, chunkSize);
    const chunk1 = pngBytes.subarray(chunkSize);
    const chunk0Sha = crypto.createHash('sha256').update(chunk0).digest('hex');

    // Upload chunk 0 and check resume state
    const c0Res = await app.inject({
      method: 'PUT',
      url: `/api/v1/uploads/${upload.id}/chunks/0`,
      headers: {
        cookie: alice.cookie,
        'x-csrf-token': alice.csrfToken,
        'content-type': 'application/octet-stream',
        'x-chunk-sha256': chunk0Sha
      },
      payload: chunk0
    });
    expect(c0Res.statusCode).toBe(200);
    expect(c0Res.json().received_chunks).toEqual([0]);

    // Partial upload must not be exposed in project assets list
    const partialList = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${projectId}/assets`,
      headers: { cookie: alice.cookie }
    });
    expect(partialList.statusCode).toBe(200);
    expect(partialList.json().assets).toEqual([]);

    // Resume status + idempotent chunk 0 retry
    const resumeState = await app.inject({
      method: 'GET',
      url: `/api/v1/uploads/${upload.id}`,
      headers: { cookie: alice.cookie }
    });
    expect(resumeState.statusCode).toBe(200);
    expect(resumeState.json().received_chunks).toEqual([0]);

    const c0Retry = await app.inject({
      method: 'PUT',
      url: `/api/v1/uploads/${upload.id}/chunks/0`,
      headers: {
        cookie: alice.cookie,
        'x-csrf-token': alice.csrfToken,
        'content-type': 'application/octet-stream'
      },
      payload: chunk0
    });
    expect(c0Retry.statusCode).toBe(200);

    // Finalize before chunk 1 -> 409 incomplete
    const earlyFinalize = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${upload.id}/finalize`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {}
    });
    expect(earlyFinalize.statusCode).toBe(409);

    // Upload chunk 1 and finalize
    const c1Res = await app.inject({
      method: 'PUT',
      url: `/api/v1/uploads/${upload.id}/chunks/1`,
      headers: {
        cookie: alice.cookie,
        'x-csrf-token': alice.csrfToken,
        'content-type': 'application/octet-stream'
      },
      payload: chunk1
    });
    expect(c1Res.statusCode).toBe(200);

    const finalizeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${upload.id}/finalize`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { width: 640, height: 480 }
    });
    expect(finalizeRes.statusCode).toBe(201);
    const finalized = finalizeRes.json<{
      asset: { id: string; sha256: string };
      duplicate: boolean;
    }>();
    expect(finalized.duplicate).toBe(false);
    expect(finalized.asset.sha256).toBe(pngSha);

    // Authorized content stream matches exact original bytes
    const contentRes = await app.inject({
      method: 'GET',
      url: `/api/v1/assets/${finalized.asset.id}/content`,
      headers: { cookie: alice.cookie }
    });
    expect(contentRes.statusCode).toBe(200);
    expect(contentRes.headers['x-content-type-options']).toBe('nosniff');
    expect(contentRes.rawPayload.equals(pngBytes)).toBe(true);

    // Integrity verification
    const verifyRes = await app.inject({
      method: 'GET',
      url: `/api/v1/assets/${finalized.asset.id}/verify`,
      headers: { cookie: alice.cookie }
    });
    expect(verifyRes.statusCode).toBe(200);
    expect(verifyRes.json()).toMatchObject({
      asset_id: finalized.asset.id,
      stored_sha256: pngSha,
      computed_sha256: pngSha,
      valid: true,
      byte_size: pngBytes.byteLength
    });

    // MP4 video ingestion check
    const mp4Bytes = makeMp4Buffer(50);
    const mp4Init = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/uploads`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {
        original_filename: 'clip.mp4',
        mime_type: 'video/mp4',
        expected_size: mp4Bytes.byteLength,
        chunk_size: mp4Bytes.byteLength
      }
    });
    expect(mp4Init.statusCode).toBe(201);
    const mp4UploadId = mp4Init.json<{ id: string }>().id;
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: `/api/v1/uploads/${mp4UploadId}/chunks/0`,
          headers: {
            cookie: alice.cookie,
            'x-csrf-token': alice.csrfToken,
            'content-type': 'application/octet-stream'
          },
          payload: mp4Bytes
        })
      ).statusCode
    ).toBe(200);
    const mp4Fin = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${mp4UploadId}/finalize`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { duration_ms: 1500 }
    });
    expect(mp4Fin.statusCode).toBe(201);
    expect(mp4Fin.json().asset.asset_kind).toBe('video');
  });

  it('rejects invalid signatures & oversized files, deduplicates identical assets, and stores derivatives separately', async () => {
    await seedUser('alice@local.dev', 'alice-pass-123', 'Alice');
    const alice = await loginAs('alice@local.dev', 'alice-pass-123');
    const { projectId } = await createWorkspaceAndProject(alice);

    // Oversized image -> 413
    const tooBig = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/uploads`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {
        original_filename: 'huge.png',
        mime_type: 'image/png',
        expected_size: 30 * 1024 * 1024,
        chunk_size: 1024 * 1024
      }
    });
    expect(tooBig.statusCode).toBe(413);

    // Spoofed PNG bytes -> 400 INVALID_MEDIA_SIGNATURE and zero originals stored
    const spoofBytes = Buffer.from('<html>alert(1)</html>', 'utf8');
    const spoofInit = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/uploads`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {
        original_filename: 'evil.png',
        mime_type: 'image/png',
        expected_size: spoofBytes.byteLength,
        chunk_size: spoofBytes.byteLength
      }
    });
    const spoofId = spoofInit.json<{ id: string }>().id;
    await app.inject({
      method: 'PUT',
      url: `/api/v1/uploads/${spoofId}/chunks/0`,
      headers: {
        cookie: alice.cookie,
        'x-csrf-token': alice.csrfToken,
        'content-type': 'application/octet-stream'
      },
      payload: spoofBytes
    });
    const spoofFin = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${spoofId}/finalize`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {}
    });
    expect(spoofFin.statusCode).toBe(400);
    expect(spoofFin.json().error.code).toBe('INVALID_MEDIA_SIGNATURE');
    expect(await mediaStorage.listStoredKeys('originals')).toEqual([]);

    // Valid upload + duplicate upload
    const pngBytes = makePngBuffer(40);
    const uploadOnce = async (name: string) => {
      const init = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/uploads`,
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: {
          original_filename: name,
          mime_type: 'image/png',
          expected_size: pngBytes.byteLength,
          chunk_size: pngBytes.byteLength
        }
      });
      const id = init.json<{ id: string }>().id;
      await app.inject({
        method: 'PUT',
        url: `/api/v1/uploads/${id}/chunks/0`,
        headers: {
          cookie: alice.cookie,
          'x-csrf-token': alice.csrfToken,
          'content-type': 'application/octet-stream'
        },
        payload: pngBytes
      });
      return app.inject({
        method: 'POST',
        url: `/api/v1/uploads/${id}/finalize`,
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: {}
      });
    };

    const firstFin = await uploadOnce('first.png');
    expect(firstFin.statusCode).toBe(201);
    const assetId = firstFin.json<{ asset: { id: string } }>().asset.id;

    const dupFin = await uploadOnce('second.png');
    expect(dupFin.statusCode).toBe(200);
    expect(dupFin.json().duplicate).toBe(true);
    expect(dupFin.json().asset.id).toBe(assetId);
    expect((await mediaStorage.listStoredKeys('originals')).length).toBe(1);

    // Store thumbnail derivative separately without touching original
    const thumbBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const drvRes = await app.inject({
      method: 'POST',
      url: `/api/v1/assets/${assetId}/derivatives?kind=thumbnail&mime_type=image/jpeg&transform_version=thumb-v1`,
      headers: {
        cookie: alice.cookie,
        'x-csrf-token': alice.csrfToken,
        'content-type': 'application/octet-stream'
      },
      payload: thumbBytes
    });
    expect(drvRes.statusCode).toBe(201);
    const drvId = drvRes.json<{ id: string }>().id;

    const drvStream = await app.inject({
      method: 'GET',
      url: `/api/v1/assets/${assetId}/derivatives/${drvId}/content`,
      headers: { cookie: alice.cookie }
    });
    expect(drvStream.statusCode).toBe(200);
    expect(drvStream.rawPayload.equals(thumbBytes)).toBe(true);

    const verifyOriginal = await app.inject({
      method: 'GET',
      url: `/api/v1/assets/${assetId}/verify`,
      headers: { cookie: alice.cookie }
    });
    expect(verifyOriginal.json().valid).toBe(true);
  });

  it('enforces workspace isolation, viewer restrictions, asset deletion, and orphan reconciliation', async () => {
    await seedUser('alice@local.dev', 'alice-pass-123', 'Alice');
    await seedUser('bob@local.dev', 'bob-pass-123', 'Bob');
    await seedUser('viewer@local.dev', 'viewer-pass-123', 'Viewer');

    const alice = await loginAs('alice@local.dev', 'alice-pass-123');
    const bob = await loginAs('bob@local.dev', 'bob-pass-123');
    const viewer = await loginAs('viewer@local.dev', 'viewer-pass-123');

    const { wsId, projectId } = await createWorkspaceAndProject(alice);
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/members`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { email: 'viewer@local.dev', role: 'viewer' }
    });

    // Viewer forbidden from creating upload (403)
    const viewerInit = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/uploads`,
      headers: { cookie: viewer.cookie, 'x-csrf-token': viewer.csrfToken },
      payload: {
        original_filename: 'v.png',
        mime_type: 'image/png',
        expected_size: 16,
        chunk_size: 16
      }
    });
    expect(viewerInit.statusCode).toBe(403);

    // Alice uploads valid asset
    const pngBytes = makePngBuffer(32);
    const init = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/uploads`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {
        original_filename: 'alice.png',
        mime_type: 'image/png',
        expected_size: pngBytes.byteLength,
        chunk_size: pngBytes.byteLength
      }
    });
    const uploadId = init.json<{ id: string }>().id;
    await app.inject({
      method: 'PUT',
      url: `/api/v1/uploads/${uploadId}/chunks/0`,
      headers: {
        cookie: alice.cookie,
        'x-csrf-token': alice.csrfToken,
        'content-type': 'application/octet-stream'
      },
      payload: pngBytes
    });
    const fin = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${uploadId}/finalize`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {}
    });
    const assetId = fin.json<{ asset: { id: string } }>().asset.id;

    // Bob (outsider) gets 404 everywhere
    for (const url of [
      `/api/v1/projects/${projectId}/assets`,
      `/api/v1/assets/${assetId}`,
      `/api/v1/assets/${assetId}/content`,
      `/api/v1/assets/${assetId}/verify`
    ]) {
      expect(
        (await app.inject({ method: 'GET', url, headers: { cookie: bob.cookie } })).statusCode
      ).toBe(404);
    }
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/v1/assets/${assetId}`,
          headers: { cookie: bob.cookie, 'x-csrf-token': bob.csrfToken }
        })
      ).statusCode
    ).toBe(404);

    // Plant orphan file + expired upload session and verify reconciliation
    await mediaStorage.writeOriginalAtomic(
      'originals/2026/12/ast_orphan12345.png',
      makePngBuffer(16)
    );
    const expInit = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/uploads`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {
        original_filename: 'stale.png',
        mime_type: 'image/png',
        expected_size: 16,
        chunk_size: 16
      }
    });
    const expUploadId = expInit.json<{ id: string }>().id;
    await dbContext.db
      .update(uploadSessions)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(uploadSessions.id, expUploadId));

    const dryReport = await reconcileMediaStorage(dbContext.db, mediaStorage, { dryRun: true });
    expect(dryReport.expiredUploads).toBe(1);
    expect(dryReport.orphanKeys).toEqual(['originals/2026/12/ast_orphan12345.png']);
    expect(dryReport.removedOrphanKeys).toEqual([]);

    const applyReport = await reconcileMediaStorage(dbContext.db, mediaStorage, { dryRun: false });
    expect(applyReport.removedOrphanKeys).toEqual(['originals/2026/12/ast_orphan12345.png']);
    expect(await mediaStorage.exists('originals/2026/12/ast_orphan12345.png')).toBe(false);
    expect((await mediaStorage.listStoredKeys('originals')).length).toBe(1);

    // Soft-delete asset -> enters soft_deleted (hidden from default list & blocked from /content), then purge unlinks files while preserving tombstone
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/assets/${assetId}`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken }
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json<{ outcome: string }>().outcome).toBe('soft_deleted');

    const defaultListAfterDelete = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${projectId}/assets`,
      headers: { cookie: alice.cookie }
    });
    expect(defaultListAfterDelete.statusCode).toBe(200);
    expect(defaultListAfterDelete.json<{ assets: unknown[] }>().assets).toEqual([]);

    const contentAfterSoftDelete = await app.inject({
      method: 'GET',
      url: `/api/v1/assets/${assetId}/content`,
      headers: { cookie: alice.cookie }
    });
    expect(contentAfterSoftDelete.statusCode).toBe(409);

    const purgeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/assets/${assetId}/purge?bypass_grace_window=true`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken }
    });
    expect(purgeRes.statusCode).toBe(200);
    expect(purgeRes.json<{ purged: boolean }>().purged).toBe(true);
    expect((await mediaStorage.listStoredKeys('originals')).length).toBe(0);

    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/assets/${assetId}/content`,
          headers: { cookie: alice.cookie }
        })
      ).statusCode
    ).toBe(410);
  });
});
