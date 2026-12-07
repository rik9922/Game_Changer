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
let mediaStorage: LocalFilesystemMediaStorage;

function makePngBuffer(extraBytes = 128): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([sig, Buffer.alloc(extraBytes, 0x33)]);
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

async function createWorkspaceAndProject(
  auth: { cookie: string; csrfToken: string },
  wsName = 'Capture Lab',
  projectName = 'Camera Batch 1'
) {
  const wsRes = await app.inject({
    method: 'POST',
    url: '/api/v1/workspaces',
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: { name: wsName }
  });
  expect(wsRes.statusCode).toBe(201);
  const wsId = wsRes.json<{ id: string }>().id;

  const prjRes = await app.inject({
    method: 'POST',
    url: `/api/v1/workspaces/${wsId}/projects`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: { name: projectName }
  });
  expect(prjRes.statusCode).toBe(201);
  const projectId = prjRes.json<{ id: string }>().id;
  return { wsId, projectId };
}

beforeAll(async () => {
  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ci-p05-test-'));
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
    sessionSecret: 'test-only-p05-secret-'.padEnd(40, 'a'),
    minFreeDiskMb: 1,
    logLevel: 'silent',
    nodeName: 'p05-test-node',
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

describe('P05 capture sessions & media linkage integration tests', () => {
  it('starts, lists, and idempotently ends a capture session, linking uploaded assets cleanly', async () => {
    await seedUser('alice@local.dev', 'alice-pass-123', 'Alice');
    const alice = await loginAs('alice@local.dev', 'alice-pass-123');
    const { wsId, projectId } = await createWorkspaceAndProject(alice);

    const startRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/capture-sessions`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {
        device_id: 'MacBook Air Camera',
        capture_context: { source: 'web_camera', facing_mode: 'environment' }
      }
    });
    expect(startRes.statusCode).toBe(201);
    const session = startRes.json<{
      id: string;
      workspace_id: string;
      project_id: string;
      device_id: string | null;
      ended_at: string | null;
      capture_context: Record<string, unknown>;
    }>();
    expect(session.id).toMatch(/^cap_/);
    expect(session.workspace_id).toBe(wsId);
    expect(session.project_id).toBe(projectId);
    expect(session.device_id).toBe('MacBook Air Camera');
    expect(session.ended_at).toBeNull();

    // Upload a PNG via P04 chunked pipeline and link to this capture_session_id on finalize
    const pngBytes = makePngBuffer(200);
    const pngSha = crypto.createHash('sha256').update(pngBytes).digest('hex');

    const initUpload = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/uploads`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {
        original_filename: 'capture-still-test.png',
        mime_type: 'image/png',
        expected_size: pngBytes.length,
        chunk_size: pngBytes.length
      }
    });
    expect(initUpload.statusCode).toBe(201);
    const uploadId = initUpload.json<{ id: string }>().id;

    const putChunk = await app.inject({
      method: 'PUT',
      url: `/api/v1/uploads/${uploadId}/chunks/0`,
      headers: {
        cookie: alice.cookie,
        'x-csrf-token': alice.csrfToken,
        'content-type': 'application/octet-stream'
      },
      payload: pngBytes
    });
    expect(putChunk.statusCode).toBe(200);

    const finalizeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${uploadId}/finalize`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {
        capture_session_id: session.id,
        expected_sha256: pngSha,
        width: 1280,
        height: 720,
        captured_at: '2026-12-07T18:00:00.000Z',
        metadata: { source: 'web_camera', quality_warnings: [] }
      }
    });
    expect(finalizeRes.statusCode).toBe(201);
    const finalized = finalizeRes.json<{
      duplicate: boolean;
      asset: { id: string; capture_session_id: string | null; sha256: string };
    }>();
    expect(finalized.duplicate).toBe(false);
    expect(finalized.asset.capture_session_id).toBe(session.id);

    const getAsset = await app.inject({
      method: 'GET',
      url: `/api/v1/assets/${finalized.asset.id}`,
      headers: { cookie: alice.cookie }
    });
    expect(getAsset.statusCode).toBe(200);
    expect(getAsset.json<{ capture_session_id: string | null }>().capture_session_id).toBe(
      session.id
    );

    const verifyAsset = await app.inject({
      method: 'GET',
      url: `/api/v1/assets/${finalized.asset.id}/verify`,
      headers: { cookie: alice.cookie }
    });
    expect(verifyAsset.statusCode).toBe(200);
    expect(verifyAsset.json<{ valid: boolean }>().valid).toBe(true);

    // End capture session & confirm idempotency + context merge
    const endRes1 = await app.inject({
      method: 'POST',
      url: `/api/v1/capture-sessions/${session.id}/end`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { capture_context: { stopped_reason: 'user_stop' } }
    });
    expect(endRes1.statusCode).toBe(200);
    const ended1 = endRes1.json<{
      ended_at: string | null;
      capture_context: Record<string, unknown>;
    }>();
    expect(ended1.ended_at).not.toBeNull();
    expect(ended1.capture_context.stopped_reason).toBe('user_stop');
    expect(ended1.capture_context.source).toBe('web_camera');

    const endRes2 = await app.inject({
      method: 'POST',
      url: `/api/v1/capture-sessions/${session.id}/end`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {}
    });
    expect(endRes2.statusCode).toBe(200);
    expect(endRes2.json<{ ended_at: string | null }>().ended_at).toBe(ended1.ended_at);

    const listRes = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${projectId}/capture-sessions`,
      headers: { cookie: alice.cookie }
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json<{ sessions: Array<{ id: string }> }>().sessions).toHaveLength(1);

    const auditRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/audit-events`,
      headers: { cookie: alice.cookie }
    });
    expect(auditRes.statusCode).toBe(200);
    const actions = auditRes
      .json<{ events: Array<{ action: string }> }>()
      .events.map((e) => e.action);
    expect(actions).toContain('capture.session.started');
    expect(actions).toContain('capture.session.ended');
    expect(actions).toContain('media.asset.ingested');
  });

  it('rejects cross-project / cross-workspace capture_session_id without corrupting open uploads', async () => {
    await seedUser('alice@local.dev', 'alice-pass-123', 'Alice');
    await seedUser('bob@local.dev', 'bob-pass-1234', 'Bob');
    const alice = await loginAs('alice@local.dev', 'alice-pass-123');
    const bob = await loginAs('bob@local.dev', 'bob-pass-1234');

    const { wsId: aliceWs, projectId: aliceProject } = await createWorkspaceAndProject(
      alice,
      'Alice WS',
      'Alice Project 1'
    );
    const secondPrjRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${aliceWs}/projects`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { name: 'Alice Project 2' }
    });
    expect(secondPrjRes.statusCode).toBe(201);
    const aliceProject2 = secondPrjRes.json<{ id: string }>().id;

    const { projectId: bobProject } = await createWorkspaceAndProject(
      bob,
      'Bob WS',
      'Bob Project 1'
    );

    const aliceCap2Res = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${aliceProject2}/capture-sessions`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {}
    });
    const aliceCap2 = aliceCap2Res.json<{ id: string }>().id;

    const bobCapRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${bobProject}/capture-sessions`,
      headers: { cookie: bob.cookie, 'x-csrf-token': bob.csrfToken },
      payload: {}
    });
    const bobCap = bobCapRes.json<{ id: string }>().id;

    const pngBytes = makePngBuffer(64);
    const initRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${aliceProject}/uploads`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {
        original_filename: 'still.png',
        mime_type: 'image/png',
        expected_size: pngBytes.length,
        chunk_size: pngBytes.length
      }
    });
    const uploadId = initRes.json<{ id: string }>().id;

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

    // Cross-project capture session rejected 404
    const crossProjectFinalize = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${uploadId}/finalize`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { capture_session_id: aliceCap2 }
    });
    expect(crossProjectFinalize.statusCode).toBe(404);

    // Cross-workspace capture session rejected 404
    const crossWsFinalize = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${uploadId}/finalize`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { capture_session_id: bobCap }
    });
    expect(crossWsFinalize.statusCode).toBe(404);

    // Upload session remains open and succeeds cleanly without invalid capture_session_id
    const uploadStatus = await app.inject({
      method: 'GET',
      url: `/api/v1/uploads/${uploadId}`,
      headers: { cookie: alice.cookie }
    });
    expect(uploadStatus.statusCode).toBe(200);
    expect(uploadStatus.json<{ state: string }>().state).toBe('open');

    const cleanFinalize = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${uploadId}/finalize`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {}
    });
    expect(cleanFinalize.statusCode).toBe(201);
  });

  it('enforces auth (401) and viewer permissions (403) on capture session endpoints', async () => {
    await seedUser('alice@local.dev', 'alice-pass-123', 'Alice');
    await seedUser('viewer@local.dev', 'viewer-pass-123', 'Viewer');
    const alice = await loginAs('alice@local.dev', 'alice-pass-123');
    const { wsId, projectId } = await createWorkspaceAndProject(alice);

    const addViewer = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/members`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { email: 'viewer@local.dev', role: 'viewer' }
    });
    expect(addViewer.statusCode).toBe(201);

    const aliceCapRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/capture-sessions`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {}
    });
    expect(aliceCapRes.statusCode).toBe(201);
    const aliceCapId = aliceCapRes.json<{ id: string }>().id;

    // Unauthenticated rejected 401
    const unauthRes = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${projectId}/capture-sessions`
    });
    expect(unauthRes.statusCode).toBe(401);

    const viewer = await loginAs('viewer@local.dev', 'viewer-pass-123');

    // Viewer can read sessions (200)
    const viewerList = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${projectId}/capture-sessions`,
      headers: { cookie: viewer.cookie }
    });
    expect(viewerList.statusCode).toBe(200);

    // Viewer cannot start or end capture sessions (403)
    const viewerStart = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/capture-sessions`,
      headers: { cookie: viewer.cookie, 'x-csrf-token': viewer.csrfToken },
      payload: {}
    });
    expect(viewerStart.statusCode).toBe(403);

    const viewerEnd = await app.inject({
      method: 'POST',
      url: `/api/v1/capture-sessions/${aliceCapId}/end`,
      headers: { cookie: viewer.cookie, 'x-csrf-token': viewer.csrfToken },
      payload: {}
    });
    expect(viewerEnd.statusCode).toBe(403);
  });
});
