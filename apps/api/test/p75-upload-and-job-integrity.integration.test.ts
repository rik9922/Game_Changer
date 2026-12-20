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
import { analysisJobs, mediaAssets, uploadSessions, users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { reconcileMediaStorage } from '../src/modules/media/reconcile.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';
import { makeValidPngBuffer } from './helpers/test-media.js';

loadRootEnv();

const testDbUrl =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';

const validPngBytes = makeValidPngBuffer(0x42, 120);

function makeConfig(varRoot: string): AppConfig {
  return {
    nodeEnv: 'test',
    apiHost: '127.0.0.1',
    apiPort: 0,
    webOrigin: 'http://127.0.0.1:5173',
    databaseUrl: testDbUrl,
    varRoot,
    migrationsDir: path.join(findRepoRoot(), 'database', 'migrations'),
    sessionSecret: 'test-session-secret-0123456789abcdef',
    minFreeDiskMb: 1,
    logLevel: 'silent',
    nodeName: 'p75-test-node',
    shutdownTimeoutMs: 5000,
    workerHeartbeatStaleMs: 45_000
  };
}

interface AuthSession {
  cookie: string;
  csrfToken: string;
  userId: string;
}

describe('P75 atomic media upload, finalisation integrity, actor binding & job queue locks', () => {
  let dbContext: DbContext;
  let app: FastifyInstance;
  let storage: LocalFilesystemMediaStorage;
  let tempVarRoot: string;

  async function seedUser(email: string, password: string, name: string): Promise<string> {
    const id = `usr_${crypto.randomUUID()}`;
    const passwordHash = await hashPassword(password);
    await dbContext.db.insert(users).values({
      id,
      email,
      displayName: name,
      passwordHash,
      status: 'active'
    });
    return id;
  }

  async function login(email: string, password: string): Promise<AuthSession> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/session',
      payload: { email, password }
    });
    expect(res.statusCode).toBe(200);
    const setCookieHeader = res.headers['set-cookie'];
    const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
    const cookie = (first ?? '').split(';')[0] ?? '';
    const body = res.json<{ csrf_token: string; user: { id: string } }>();
    return { cookie, csrfToken: body.csrf_token, userId: body.user.id };
  }

  async function createWorkspaceAndProject(owner: AuthSession) {
    const wsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: { name: 'P75 Integrity Lab' }
    });
    expect(wsRes.statusCode).toBe(201);
    const wsId = wsRes.json<{ id: string }>().id;

    const projRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/projects`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: { name: 'P75 Project' }
    });
    expect(projRes.statusCode).toBe(201);
    return { wsId, projectId: projRes.json<{ id: string }>().id };
  }

  async function initUpload(
    auth: AuthSession,
    projectId: string,
    payload: Buffer,
    chunkSize: number,
    filename = 'sample.png'
  ) {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/uploads`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        original_filename: filename,
        mime_type: 'image/png',
        expected_size: payload.byteLength,
        chunk_size: chunkSize
      }
    });
    expect(res.statusCode).toBe(201);
    return res.json<{ id: string; total_chunks: number }>();
  }

  async function putChunk(
    auth: AuthSession,
    uploadId: string,
    idx: number,
    data: Buffer,
    sha?: string
  ) {
    const actualSha = sha ?? crypto.createHash('sha256').update(data).digest('hex');
    return app.inject({
      method: 'PUT',
      url: `/api/v1/uploads/${uploadId}/chunks/${idx}`,
      headers: {
        cookie: auth.cookie,
        'x-csrf-token': auth.csrfToken,
        'content-type': 'application/octet-stream',
        'x-chunk-sha256': actualSha
      },
      payload: data
    });
  }

  beforeAll(async () => {
    tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p75-'));
    dbContext = createDb(testDbUrl);
    await runMigrations(dbContext.pool, path.join(findRepoRoot(), 'database', 'migrations'));
    storage = new LocalFilesystemMediaStorage(tempVarRoot);
    await storage.ensureLayout();
    app = await buildApp({
      config: makeConfig(tempVarRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage: storage,
      maxActiveJobsPerWorkspace: 2,
      maxActiveJobsTotal: 4
    });
  });

  beforeEach(async () => {
    await dbContext.pool.query(
      'TRUNCATE TABLE audit_events, job_events, job_inputs, analysis_results, analysis_jobs, media_retention_events, media_retention_holds, media_verification_jobs, media_derivatives, upload_chunks, upload_sessions, media_assets, capture_sessions, device_sessions, pairing_sessions, devices, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
    );
  });

  afterAll(async () => {
    await app?.close();
    await dbContext?.close();
    await fs.rm(tempVarRoot, { recursive: true, force: true });
  });

  it('handles concurrent finalization, idempotent replay, chunk conflicts, and invalid retries safely', async () => {
    await seedUser('owner@local.dev', 'owner-pass-123', 'Owner');
    const owner = await login('owner@local.dev', 'owner-pass-123');
    const { projectId } = await createWorkspaceAndProject(owner);

    const pngBytes = Buffer.from(validPngBytes);
    const chunkSize = 20;
    const upload = await initUpload(owner, projectId, pngBytes, chunkSize);
    expect(upload.total_chunks).toBe(Math.ceil(pngBytes.byteLength / chunkSize));

    // Upload all chunks concurrently across distinct indices -> exact received_bytes sum
    const chunkUploads = await Promise.all(
      Array.from({ length: upload.total_chunks }, (_, idx) => {
        const start = idx * chunkSize;
        const slice = pngBytes.subarray(start, Math.min(pngBytes.byteLength, start + chunkSize));
        return putChunk(owner, upload.id, idx, slice);
      })
    );
    for (const r of chunkUploads) {
      expect(r.statusCode).toBe(200);
    }

    const sessionRes = await app.inject({
      method: 'GET',
      url: `/api/v1/uploads/${upload.id}`,
      headers: { cookie: owner.cookie }
    });
    expect(sessionRes.json<{ received_bytes: number }>().received_bytes).toBe(pngBytes.byteLength);

    // Retry chunk 0 with identical bytes -> 200 idempotent
    const c0 = pngBytes.subarray(0, chunkSize);
    const sameRetry = await putChunk(owner, upload.id, 0, c0);
    expect(sameRetry.statusCode).toBe(200);

    // Retry chunk 0 with invalid header hash -> 400 and preserves valid file on disk
    const badData = Buffer.alloc(chunkSize, 0xaa);
    const badHashRetry = await putChunk(owner, upload.id, 0, badData, '0'.repeat(64));
    expect(badHashRetry.statusCode).toBe(400);
    expect(badHashRetry.json().error.code).toBe('CHUNK_HASH_MISMATCH');

    // Retry chunk 0 with valid header hash but DIFFERENT bytes -> 409 CHUNK_CONFLICT
    const conflictRetry = await putChunk(owner, upload.id, 0, badData);
    expect(conflictRetry.statusCode).toBe(409);
    expect(conflictRetry.json().error.code).toBe('CHUNK_CONFLICT');

    // Concurrent finalize race on same uploadId -> at most one 201, others 200 replay or 409 finalizing
    const finResponses = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/uploads/${upload.id}/finalize`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {}
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/uploads/${upload.id}/finalize`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {}
      })
    ]);
    for (const r of finResponses) {
      expect([200, 201, 409]).toContain(r.statusCode);
      expect(r.statusCode).not.toBe(500);
    }
    const createdAssets = await dbContext.db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.projectId, projectId));
    expect(createdAssets).toHaveLength(1);
    const canonicalId = createdAssets[0]!.id;

    // Lost-response retry after completion -> deterministic 200 replay with same canonical asset
    const replay = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${upload.id}/finalize`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: {}
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json<{ asset: { id: string }; duplicate: boolean }>().asset.id).toBe(canonicalId);
    expect(replay.json<{ duplicate: boolean }>().duplicate).toBe(true);

    // Post-finalize chunk upload rejected with 409
    const lateChunk = await putChunk(owner, upload.id, 0, c0);
    expect(lateChunk.statusCode).toBe(409);
  });

  it('deduplicates concurrent uploads of identical bytes into one canonical active asset (REM-03)', async () => {
    await seedUser('owner@local.dev', 'owner-pass-123', 'Owner');
    const owner = await login('owner@local.dev', 'owner-pass-123');
    const { projectId } = await createWorkspaceAndProject(owner);
    const pngBytes = Buffer.from(validPngBytes);

    const [u1, u2] = await Promise.all([
      initUpload(owner, projectId, pngBytes, pngBytes.byteLength, 'a.png'),
      initUpload(owner, projectId, pngBytes, pngBytes.byteLength, 'b.png')
    ]);
    await Promise.all([putChunk(owner, u1.id, 0, pngBytes), putChunk(owner, u2.id, 0, pngBytes)]);

    const [f1, f2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/uploads/${u1.id}/finalize`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {}
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/uploads/${u2.id}/finalize`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {}
      })
    ]);

    const statuses = [f1.statusCode, f2.statusCode].sort();
    expect(statuses).toEqual([200, 201]);

    const allAssets = await dbContext.db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.projectId, projectId));
    expect(allAssets).toHaveLength(1);
    expect(f1.json<{ asset: { id: string } }>().asset.id).toBe(
      f2.json<{ asset: { id: string } }>().asset.id
    );
  });

  it('detects corrupted staged chunks, recovers stuck finalizing sessions, and enforces actor binding (REM-02/REM-12)', async () => {
    await seedUser('owner@local.dev', 'owner-pass-123', 'Owner');
    await seedUser('mem1@local.dev', 'mem1-pass-1234', 'Member 1');
    const mem2Id = await seedUser('mem2@local.dev', 'mem2-pass-1234', 'Member 2');

    const owner = await login('owner@local.dev', 'owner-pass-123');
    const { wsId, projectId } = await createWorkspaceAndProject(owner);
    const mem1 = await login('mem1@local.dev', 'mem1-pass-1234');
    const mem2 = await login('mem2@local.dev', 'mem2-pass-1234');

    for (const email of ['mem1@local.dev', 'mem2@local.dev']) {
      const addRes = await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/members`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: { email, role: 'member' }
      });
      expect(addRes.statusCode).toBe(201);
    }
    void mem2Id;

    const pngBytes = Buffer.from(validPngBytes);
    const mem1Upload = await initUpload(mem1, projectId, pngBytes, pngBytes.byteLength, 'm1.png');

    // Member 2 cannot write chunks to Member 1's upload session
    const hijackChunk = await putChunk(mem2, mem1Upload.id, 0, pngBytes);
    expect(hijackChunk.statusCode).toBe(403);
    expect(hijackChunk.json().error.code).toBe('UPLOAD_ACTOR_MISMATCH');

    // Member 1 uploads valid chunk, then disk file is tampered prior to finalize
    const okChunk = await putChunk(mem1, mem1Upload.id, 0, pngBytes);
    expect(okChunk.statusCode).toBe(200);
    const chunkPath = path.join(
      tempVarRoot,
      'data',
      'media',
      'temporary',
      'uploads',
      mem1Upload.id,
      'chunk-0.part'
    );
    await fs.writeFile(chunkPath, Buffer.alloc(pngBytes.byteLength, 0x00));

    // Owner is permitted to manage/finalize, and tampered chunk fails integrity check cleanly
    const corruptFin = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${mem1Upload.id}/finalize`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: {}
    });
    expect(corruptFin.statusCode).toBe(400);
    expect(corruptFin.json().error.code).toBe('CHUNK_INTEGRITY_FAILED');

    // Stuck finalizing session + orphan .tmp file reclaimed by reconcileMediaStorage
    const stuckUpload = await initUpload(
      owner,
      projectId,
      pngBytes,
      pngBytes.byteLength,
      'stuck.png'
    );
    await dbContext.db
      .update(uploadSessions)
      .set({
        state: 'finalizing',
        finalizingStartedAt: new Date(Date.now() - 20 * 60 * 1000)
      })
      .where(eq(uploadSessions.id, stuckUpload.id));

    const orphanTmp = path.join(
      tempVarRoot,
      'data',
      'media',
      'temporary',
      'uploads',
      'orphan-p75.tmp'
    );
    await fs.writeFile(orphanTmp, 'stale');
    const oldTime = new Date(Date.now() - 20 * 60 * 1000);
    await fs.utimes(orphanTmp, oldTime, oldTime);

    const rec = await reconcileMediaStorage(dbContext.db, storage, {
      dryRun: false,
      staleFinalizingGraceMs: 15 * 60 * 1000
    });
    expect(rec.recoveredStaleFinalizing).toBe(1);
    expect(rec.removedOrphanTempFiles).toBe(1);

    const [recoveredRow] = await dbContext.db
      .select()
      .from(uploadSessions)
      .where(eq(uploadSessions.id, stuckUpload.id));
    expect(recoveredRow?.state).toBe('open');
  });

  it('deduplicates concurrent idempotent job submissions and enforces queue limits atomically (REM-13)', async () => {
    await seedUser('owner@local.dev', 'owner-pass-123', 'Owner');
    const owner = await login('owner@local.dev', 'owner-pass-123');
    const { projectId } = await createWorkspaceAndProject(owner);
    const pngBytes = Buffer.from(validPngBytes);

    const up = await initUpload(owner, projectId, pngBytes, pngBytes.byteLength, 'job-src.png');
    await putChunk(owner, up.id, 0, pngBytes);
    const fin = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${up.id}/finalize`,
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
      payload: {}
    });
    expect(fin.statusCode).toBe(201);
    const assetId = fin.json<{ asset: { id: string } }>().asset.id;

    // 1. Concurrent identical client_request_id -> 201 + 200 (never 500!)
    const idempRes = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/analysis-jobs`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {
          task_pack_id: 'baseline-inspection',
          task_pack_version: '0.1.0',
          input_asset_ids: [assetId],
          client_request_id: 'p75-same-req-1'
        }
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/analysis-jobs`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
        payload: {
          task_pack_id: 'baseline-inspection',
          task_pack_version: '0.1.0',
          input_asset_ids: [assetId],
          client_request_id: 'p75-same-req-1'
        }
      })
    ]);
    expect(idempRes.map((r) => r.statusCode).sort()).toEqual([200, 201]);
    expect(idempRes[0]!.json<{ id: string }>().id).toBe(idempRes[1]!.json<{ id: string }>().id);

    // 2. Concurrent queue-limit burst (maxActivePerWorkspace=2; 1 already queued)
    // Submitting 4 distinct concurrent jobs must admit EXACTLY 1 more and return 429 for 3.
    const burstRes = await Promise.all(
      [1, 2, 3, 4].map((i) =>
        app.inject({
          method: 'POST',
          url: `/api/v1/projects/${projectId}/analysis-jobs`,
          headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrfToken },
          payload: {
            task_pack_id: 'baseline-inspection',
            task_pack_version: '0.1.0',
            input_asset_ids: [assetId],
            client_request_id: `p75-burst-${i}`
          }
        })
      )
    );
    const createdCount = burstRes.filter((r) => r.statusCode === 201).length;
    const rejectedCount = burstRes.filter((r) => r.statusCode === 429).length;
    expect(createdCount).toBe(1);
    expect(rejectedCount).toBe(3);

    const allJobs = await dbContext.db
      .select()
      .from(analysisJobs)
      .where(eq(analysisJobs.projectId, projectId));
    expect(allJobs).toHaveLength(2);
  });
});
