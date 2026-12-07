import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type AppConfig, findRepoRoot, loadRootEnv } from '../src/config/env.js';
import { type DbContext, createDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrations.js';
import { pairingSessions, users } from '../src/db/schema.js';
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
  return Buffer.concat([sig, Buffer.alloc(extraBytes, 0x25)]);
}

function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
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
  wsName = 'Wireless Lab',
  projectName = 'Phone Batch 1'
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

function makeTestConfig(varRoot: string): AppConfig {
  const repoRoot = findRepoRoot();
  return {
    nodeEnv: 'test',
    apiHost: '127.0.0.1',
    apiPort: 0,
    webOrigin: 'http://localhost:5173',
    databaseUrl: TEST_DB_URL,
    varRoot,
    migrationsDir: path.join(repoRoot, 'database', 'migrations'),
    sessionSecret: 'test-only-p06-secret-'.padEnd(40, 'a'),
    minFreeDiskMb: 1,
    logLevel: 'silent',
    nodeName: 'p06-test-node',
    shutdownTimeoutMs: 3000,
    workerHeartbeatStaleMs: 30000
  };
}

beforeAll(async () => {
  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ci-p06-test-'));
  const config = makeTestConfig(tempVarRoot);

  dbContext = createDb(TEST_DB_URL);
  await runMigrations(dbContext.pool, config.migrationsDir);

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
    'TRUNCATE TABLE audit_events, device_sessions, pairing_sessions, devices, media_derivatives, upload_chunks, upload_sessions, media_assets, capture_sessions, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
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

describe('P06 device pairing, resumable transfer, WS events & concurrency', () => {
  it('pairs via single-use QR token, rejects replay & expiry, handles race safely, and enforces device revocation', async () => {
    await seedUser('alice@local.dev', 'alice-pass-123', 'Alice');
    await seedUser('bob@local.dev', 'bob-pass-1234', 'Bob');
    await seedUser('viewer@local.dev', 'viewer-pass-123', 'Viewer');

    const alice = await loginAs('alice@local.dev', 'alice-pass-123');
    const bob = await loginAs('bob@local.dev', 'bob-pass-1234');
    const viewer = await loginAs('viewer@local.dev', 'viewer-pass-123');

    const { wsId, projectId } = await createWorkspaceAndProject(alice);
    const { projectId: bobProjectId } = await createWorkspaceAndProject(bob, 'Bob WS', 'Bob Proj');

    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/members`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { email: 'viewer@local.dev', role: 'viewer' }
    });

    // Viewer & unauthenticated cannot create pairing sessions
    const unauthPair = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/pairing-sessions`,
      payload: {}
    });
    expect(unauthPair.statusCode).toBe(401);

    const viewerPair = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/pairing-sessions`,
      headers: { cookie: viewer.cookie, 'x-csrf-token': viewer.csrfToken },
      payload: {}
    });
    expect(viewerPair.statusCode).toBe(403);

    // Expired pairing token rejected 410
    const expSessionRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/pairing-sessions`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { project_id: projectId, ttl_seconds: 120 }
    });
    expect(expSessionRes.statusCode).toBe(201);
    const expBody = expSessionRes.json<{ id: string; pairing_token: string }>();

    await dbContext.db
      .update(pairingSessions)
      .set({ expiresAt: new Date(Date.now() - 5000) })
      .where(eq(pairingSessions.id, expBody.id));

    const expExchange = await app.inject({
      method: 'POST',
      url: '/api/v1/device-pairing/exchange',
      payload: { pairing_token: expBody.pairing_token, device_label: 'Late Phone' }
    });
    expect(expExchange.statusCode).toBe(410);

    // Create fresh pairing session & verify concurrent double-exchange atomicity
    const createPair = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/pairing-sessions`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { project_id: projectId, ttl_seconds: 300 }
    });
    expect(createPair.statusCode).toBe(201);
    const createdPair = createPair.json<{
      id: string;
      pairing_token: string;
      pairing_url: string;
    }>();
    expect(createdPair.pairing_url).toContain(
      `?pair=${encodeURIComponent(createdPair.pairing_token)}`
    );

    const [exA, exB] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/device-pairing/exchange',
        payload: {
          pairing_token: createdPair.pairing_token,
          device_label: 'Phone A',
          platform: 'iOS',
          browser: 'Mobile Safari'
        }
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/device-pairing/exchange',
        payload: {
          pairing_token: createdPair.pairing_token,
          device_label: 'Phone B'
        }
      })
    ]);

    const codes = [exA.statusCode, exB.statusCode].sort();
    expect(codes).toEqual([201, 409]);

    const winRes = exA.statusCode === 201 ? exA : exB;
    const paired = winRes.json<{
      device: { id: string; label: string; status: string };
      device_token: string;
      workspace_id: string;
      project_id: string | null;
    }>();
    expect(paired.workspace_id).toBe(wsId);
    expect(paired.project_id).toBe(projectId);
    expect(paired.device_token).toMatch(/^devtok_/);

    // Explicit subsequent replay also fails 409 & writes replay audit event
    const replayRes = await app.inject({
      method: 'POST',
      url: '/api/v1/device-pairing/exchange',
      payload: { pairing_token: createdPair.pairing_token, device_label: 'Replay' }
    });
    expect(replayRes.statusCode).toBe(409);

    // Device can fetch /api/v1/device/me
    const devMe = await app.inject({
      method: 'GET',
      url: '/api/v1/device/me',
      headers: { authorization: `Bearer ${paired.device_token}` }
    });
    expect(devMe.statusCode).toBe(200);
    expect(devMe.json<{ projects: Array<{ id: string }> }>().projects[0]?.id).toBe(projectId);

    // Cross-workspace upload from paired device blocked 404
    const crossWsUpload = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${bobProjectId}/uploads`,
      headers: { authorization: `Bearer ${paired.device_token}` },
      payload: {
        original_filename: 'cross.png',
        mime_type: 'image/png',
        expected_size: 16,
        chunk_size: 16
      }
    });
    expect(crossWsUpload.statusCode).toBe(404);

    // List devices as Alice & verify revocation immediately blocks device Bearer token
    const devList = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/devices`,
      headers: { cookie: alice.cookie }
    });
    expect(devList.statusCode).toBe(200);
    expect(devList.json<{ devices: Array<{ id: string }> }>().devices).toHaveLength(1);

    const revokeRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/devices/${paired.device.id}`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken }
    });
    expect(revokeRes.statusCode).toBe(200);

    const devMeAfterRevoke = await app.inject({
      method: 'GET',
      url: '/api/v1/device/me',
      headers: { authorization: `Bearer ${paired.device_token}` }
    });
    expect(devMeAfterRevoke.statusCode).toBe(401);

    const auditRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/audit-events`,
      headers: { cookie: alice.cookie }
    });
    const actions = auditRes
      .json<{ events: Array<{ action: string }> }>()
      .events.map((e) => e.action);
    expect(actions).toContain('device.pairing.created');
    expect(actions).toContain('device.paired');
    expect(actions).toContain('device.pairing.replay_rejected');
    expect(actions).toContain('device.revoked');
  });

  it('streams paired-device capture & resumable upload while delivering live WebSocket events and replay', async () => {
    await seedUser('alice@local.dev', 'alice-pass-123', 'Alice');
    await seedUser('bob@local.dev', 'bob-pass-1234', 'Bob');
    const alice = await loginAs('alice@local.dev', 'alice-pass-123');
    const bob = await loginAs('bob@local.dev', 'bob-pass-1234');
    const { wsId, projectId } = await createWorkspaceAndProject(alice);

    // Unauthenticated or cross-workspace WS closes with 1008
    const unauthWs = await app.injectWS(`/api/v1/workspaces/${wsId}/events/ws`);
    const unauthCloseCode = await new Promise<number>((resolve) => {
      unauthWs.once('close', (code) => resolve(code));
    });
    expect(unauthCloseCode).toBe(1008);

    const bobWs = await app.injectWS(`/api/v1/workspaces/${wsId}/events/ws`, {
      headers: { cookie: bob.cookie }
    });
    const bobCloseCode = await new Promise<number>((resolve) => {
      bobWs.once('close', (code) => resolve(code));
    });
    expect(bobCloseCode).toBe(1008);

    // Authorized WS subscribes cleanly
    const receivedEvents: Array<{ sequence: number; type: string }> = [];
    const aliceWs = await app.injectWS(`/api/v1/workspaces/${wsId}/events/ws`, {
      headers: { cookie: alice.cookie, origin: 'http://localhost:5173' }
    });
    aliceWs.on('message', (data) => {
      receivedEvents.push(JSON.parse(String(data)) as { sequence: number; type: string });
    });

    // Pair mobile device
    const pairRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/pairing-sessions`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { project_id: projectId }
    });
    const pairToken = pairRes.json<{ pairing_token: string }>().pairing_token;

    const exRes = await app.inject({
      method: 'POST',
      url: '/api/v1/device-pairing/exchange',
      payload: { pairing_token: pairToken, device_label: 'Android Lab Cam' }
    });
    const deviceToken = exRes.json<{ device_token: string; device: { id: string } }>();

    // Start paired-device capture session
    const capRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/capture-sessions`,
      headers: { authorization: `Bearer ${deviceToken.device_token}` },
      payload: { capture_context: { source: 'paired_device_camera' } }
    });
    expect(capRes.statusCode).toBe(201);
    const capId = capRes.json<{ id: string; device_id: string | null }>().id;
    expect(capRes.json<{ device_id: string | null }>().device_id).toBe(deviceToken.device.id);

    // Chunked resumable upload with interruption after chunk 0
    const pngBytes = makePngBuffer(120);
    const fullSha = sha256Hex(pngBytes);
    const chunk0 = pngBytes.subarray(0, 64);
    const chunk1 = pngBytes.subarray(64);

    const initUp = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/uploads`,
      headers: { authorization: `Bearer ${deviceToken.device_token}` },
      payload: {
        original_filename: 'phone-capture.png',
        mime_type: 'image/png',
        expected_size: pngBytes.length,
        chunk_size: 64
      }
    });
    expect(initUp.statusCode).toBe(201);
    const uploadId = initUp.json<{ id: string }>().id;

    const put0 = await app.inject({
      method: 'PUT',
      url: `/api/v1/uploads/${uploadId}/chunks/0`,
      headers: {
        authorization: `Bearer ${deviceToken.device_token}`,
        'content-type': 'application/octet-stream',
        'x-chunk-sha256': sha256Hex(chunk0)
      },
      payload: chunk0
    });
    expect(put0.statusCode).toBe(200);

    // Check upload state for resume
    const resumeState = await app.inject({
      method: 'GET',
      url: `/api/v1/uploads/${uploadId}`,
      headers: { authorization: `Bearer ${deviceToken.device_token}` }
    });
    expect(resumeState.statusCode).toBe(200);
    expect(resumeState.json<{ received_chunks: number[] }>().received_chunks).toEqual([0]);

    // Upload chunk 1 & finalize
    const put1 = await app.inject({
      method: 'PUT',
      url: `/api/v1/uploads/${uploadId}/chunks/1`,
      headers: {
        authorization: `Bearer ${deviceToken.device_token}`,
        'content-type': 'application/octet-stream',
        'x-chunk-sha256': sha256Hex(chunk1)
      },
      payload: chunk1
    });
    expect(put1.statusCode).toBe(200);

    const finalize = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${uploadId}/finalize`,
      headers: { authorization: `Bearer ${deviceToken.device_token}` },
      payload: {
        capture_session_id: capId,
        expected_sha256: fullSha,
        width: 1280,
        height: 720
      }
    });
    expect(finalize.statusCode).toBe(201);
    const assetId = finalize.json<{ asset: { id: string; capture_session_id: string } }>().asset.id;
    expect(
      finalize.json<{ asset: { capture_session_id: string } }>().asset.capture_session_id
    ).toBe(capId);

    await new Promise((r) => setTimeout(r, 40));
    aliceWs.close();

    expect(receivedEvents.map((e) => e.type)).toEqual([
      'device.paired',
      'upload.initiated',
      'upload.chunk_received',
      'upload.chunk_received',
      'upload.completed'
    ]);

    // Verify ?after_seq= replay on reconnect
    const replayedEvents: Array<{ sequence: number; type: string }> = [];
    const reconnectWs = await app.injectWS(`/api/v1/workspaces/${wsId}/events/ws?after_seq=3`, {
      headers: { cookie: alice.cookie }
    });
    reconnectWs.on('message', (data) => {
      replayedEvents.push(JSON.parse(String(data)) as { sequence: number; type: string });
    });
    await new Promise((r) => setTimeout(r, 40));
    reconnectWs.close();
    expect(replayedEvents.map((e) => e.sequence)).toEqual([4, 5]);

    // Verify SHA-256 on desktop operator session
    const verify = await app.inject({
      method: 'GET',
      url: `/api/v1/assets/${assetId}/verify`,
      headers: { cookie: alice.cookie }
    });
    expect(verify.statusCode).toBe(200);
    expect(verify.json<{ valid: boolean }>().valid).toBe(true);
  });

  it('applies bounded concurrency (429 + Retry-After) under simultaneous chunk saturation and recovers cleanly', async () => {
    const slowStorage = new LocalFilesystemMediaStorage(tempVarRoot);
    await slowStorage.ensureLayout();

    let unblockFirstChunk!: () => void;
    let firstChunkEntered!: () => void;
    const firstEnteredPromise = new Promise<void>((resolve) => {
      firstChunkEntered = resolve;
    });
    const firstUnblockPromise = new Promise<void>((resolve) => {
      unblockFirstChunk = resolve;
    });

    let callNum = 0;
    const origWriteChunk = slowStorage.writeUploadChunk.bind(slowStorage);
    slowStorage.writeUploadChunk = async (uploadId, chunkIndex, stream, maxChunkBytes) => {
      callNum += 1;
      if (callNum === 1) {
        firstChunkEntered();
        await firstUnblockPromise;
      }
      return origWriteChunk(uploadId, chunkIndex, stream, maxChunkBytes);
    };

    const boundedApp = await buildApp({
      config: makeTestConfig(tempVarRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage: slowStorage,
      maxConcurrentChunkWrites: 1
    });

    try {
      await seedUser('alice@local.dev', 'alice-pass-123', 'Alice');
      const loginRes = await boundedApp.inject({
        method: 'POST',
        url: '/api/v1/auth/session',
        payload: { email: 'alice@local.dev', password: 'alice-pass-123' }
      });
      const cookie = extractCookieValue(loginRes.headers['set-cookie']);
      const csrfToken = loginRes.json<{ csrf_token: string }>().csrf_token;

      const wsRes = await boundedApp.inject({
        method: 'POST',
        url: '/api/v1/workspaces',
        headers: { cookie, 'x-csrf-token': csrfToken },
        payload: { name: 'Sat Lab' }
      });
      const wsId = wsRes.json<{ id: string }>().id;

      const prjRes = await boundedApp.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/projects`,
        headers: { cookie, 'x-csrf-token': csrfToken },
        payload: { name: 'Sat Proj' }
      });
      const projectId = prjRes.json<{ id: string }>().id;

      const bytes = makePngBuffer(64);
      const makeUpload = async () => {
        const res = await boundedApp.inject({
          method: 'POST',
          url: `/api/v1/projects/${projectId}/uploads`,
          headers: { cookie, 'x-csrf-token': csrfToken },
          payload: {
            original_filename: 'sat.png',
            mime_type: 'image/png',
            expected_size: bytes.length,
            chunk_size: bytes.length
          }
        });
        return res.json<{ id: string }>().id;
      };

      const [upl1, upl2] = await Promise.all([makeUpload(), makeUpload()]);

      // Hold first chunk write in flight
      const stream1 = new PassThrough();
      stream1.end(bytes);
      const pending1 = boundedApp.inject({
        method: 'PUT',
        url: `/api/v1/uploads/${upl1}/chunks/0`,
        headers: {
          cookie,
          'x-csrf-token': csrfToken,
          'content-type': 'application/octet-stream'
        },
        payload: stream1
      });

      await firstEnteredPromise;

      // Second concurrent write exceeds maxConcurrentChunkWrites=1 -> 429 with Retry-After
      const saturated = await boundedApp.inject({
        method: 'PUT',
        url: `/api/v1/uploads/${upl2}/chunks/0`,
        headers: {
          cookie,
          'x-csrf-token': csrfToken,
          'content-type': 'application/octet-stream'
        },
        payload: bytes
      });
      expect(saturated.statusCode).toBe(429);
      expect(saturated.headers['retry-after']).toBe('1');
      expect(saturated.json<{ error: { code: string } }>().error.code).toBe(
        'TOO_MANY_CONCURRENT_UPLOADS'
      );

      // Unblock first chunk -> retry second upload succeeds 200
      unblockFirstChunk();
      const firstDone = await pending1;
      expect(firstDone.statusCode).toBe(200);

      const retried = await boundedApp.inject({
        method: 'PUT',
        url: `/api/v1/uploads/${upl2}/chunks/0`,
        headers: {
          cookie,
          'x-csrf-token': csrfToken,
          'content-type': 'application/octet-stream'
        },
        payload: bytes
      });
      expect(retried.statusCode).toBe(200);
    } finally {
      await boundedApp.close();
    }
  });
});
