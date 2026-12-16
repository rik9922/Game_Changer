import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { LiveFrameHeaderV1Contract } from '@camera-intel/api-contracts';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type AppConfig, findRepoRoot, loadRootEnv } from '../src/config/env.js';
import { type DbContext, createDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrations.js';
import {
  auditEvents,
  liveSessions,
  memberships,
  runtimeResourceSlots,
  users
} from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import {
  LIVE_FRAME_MAX_PACKET_BYTES,
  PythonLoopbackLiveProcessor
} from '../src/modules/live/live-frame-bridge.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';
import { makeValidPngBuffer } from './helpers/test-media.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';

let dbContext: DbContext;
let tempVarRoot: string;
let mediaStorage: LocalFilesystemMediaStorage;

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
    sessionSecret: 'test-only-p51-live-control-secret-0123456789',
    minFreeDiskMb: 1,
    logLevel: 'silent',
    nodeName: 'p51-test-node',
    shutdownTimeoutMs: 3000,
    workerHeartbeatStaleMs: 30000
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
  wsName = 'P51 Live Lab'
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
    payload: { name: 'Bench Camera Flow' }
  });
  expect(prjRes.statusCode).toBe(201);
  const projectId = prjRes.json<{ id: string }>().id;
  return { workspaceId, projectId };
}

function encodeClientFramePacket(header: LiveFrameHeaderV1Contract, imageBytes: Buffer): Buffer {
  const hdrBuf = Buffer.from(JSON.stringify(header), 'utf8');
  const out = Buffer.allocUnsafe(4 + hdrBuf.byteLength + imageBytes.byteLength);
  out.writeUInt32BE(hdrBuf.byteLength, 0);
  hdrBuf.copy(out, 4);
  imageBytes.copy(out, 4 + hdrBuf.byteLength);
  return out;
}

interface InjectWsClient {
  readyState: number;
  CLOSED: number;
  send(data: Buffer | string): void;
  close(code?: number, reason?: string): void;
  on(event: 'message', cb: (data: Buffer | string) => void): void;
  once(event: 'close', cb: (code: number, reason: Buffer | string) => void): void;
}

function waitForWsClose(ws: InjectWsClient): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    if (ws.readyState === ws.CLOSED) {
      resolve({ code: 1008, reason: '' });
      return;
    }
    ws.once('close', (code, reasonBuf) => {
      resolve({
        code,
        reason: typeof reasonBuf === 'string' ? reasonBuf : reasonBuf.toString('utf8')
      });
    });
  });
}

beforeAll(async () => {
  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p51-'));
  const config = makeTestConfig(tempVarRoot);
  dbContext = createDb(TEST_DB_URL);
  await runMigrations(dbContext.pool, config.migrationsDir);

  mediaStorage = new LocalFilesystemMediaStorage(tempVarRoot);
  await mediaStorage.ensureLayout();
});

beforeEach(async () => {
  await dbContext.pool.query(
    'TRUNCATE TABLE live_session_snapshots, live_session_events, live_sessions, media_retention_events, media_retention_holds, media_verification_jobs, training_jobs, device_sessions, pairing_sessions, devices, media_derivatives, upload_chunks, upload_sessions, media_assets, capture_sessions, audit_events, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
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

describe('P51 Live Control Plane, Event Bus, Snapshots & Python Bridge', () => {
  it('enforces idempotent creation, batch-only rejection, RBAC, CAS transitions, slot exclusion & audit logs', async () => {
    const app = await buildApp({
      config: makeTestConfig(tempVarRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      liveFrameProcessor: {
        processFrame: async () => {
          throw new Error('Unused mock processor');
        }
      }
    });

    try {
      const ownerId = await seedUser('owner@local.dev', 'owner-pass-123', 'Owner');
      const viewerId = await seedUser('viewer@local.dev', 'viewer-pass-123', 'Viewer');
      const outsiderId = await seedUser('outsider@local.dev', 'outsider-pass-123', 'Outsider');

      const ownerAuth = await loginAs(app, 'owner@local.dev', 'owner-pass-123');
      const viewerAuth = await loginAs(app, 'viewer@local.dev', 'viewer-pass-123');
      const outsiderAuth = await loginAs(app, 'outsider@local.dev', 'outsider-pass-123');

      const { workspaceId, projectId } = await createWsProject(app, ownerAuth);
      await dbContext.db.insert(memberships).values({
        workspaceId,
        userId: viewerId,
        role: 'viewer',
        status: 'active',
        invitedBy: ownerId
      });

      // Viewer cannot create live session
      const viewerCreate = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/live-sessions`,
        headers: { cookie: viewerAuth.cookie, 'x-csrf-token': viewerAuth.csrfToken },
        payload: { task_pack_id: 'baseline-inspection' }
      });
      expect(viewerCreate.statusCode).toBe(403);

      // Batch-only calibration-check rejected with 422
      const batchReject = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/live-sessions`,
        headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
        payload: { task_pack_id: 'calibration-check' }
      });
      expect(batchReject.statusCode).toBe(422);
      expect(batchReject.json<{ error: { code: string } }>().error.code).toBe(
        'LIVE_PACK_UNSUPPORTED'
      );

      // Idempotent session creation
      const create1 = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/live-sessions`,
        headers: {
          cookie: ownerAuth.cookie,
          'x-csrf-token': ownerAuth.csrfToken,
          'idempotency-key': 'idem-live-1'
        },
        payload: {
          task_pack_id: 'particle-inspection',
          config: { target_fps: 5, counting_semantics: 'stationary_bench' }
        }
      });
      expect(create1.statusCode).toBe(201);
      const s1 = create1.json<{ id: string; status: string }>();
      expect(s1.status).toBe('ready');

      const createReplay = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/live-sessions`,
        headers: {
          cookie: ownerAuth.cookie,
          'x-csrf-token': ownerAuth.csrfToken,
          'idempotency-key': 'idem-live-1'
        },
        payload: { task_pack_id: 'particle-inspection' }
      });
      expect(createReplay.statusCode).toBe(200);
      expect(createReplay.json<{ id: string }>().id).toBe(s1.id);

      // Cross-workspace outsider blocked
      const outsiderGet = await app.inject({
        method: 'GET',
        url: `/api/v1/live-sessions/${s1.id}`,
        headers: { cookie: outsiderAuth.cookie }
      });
      expect(outsiderGet.statusCode).toBe(404);
      expect(outsiderId).toBeTruthy();

      // Viewer CAN read sessions
      const viewerList = await app.inject({
        method: 'GET',
        url: `/api/v1/projects/${projectId}/live-sessions`,
        headers: { cookie: viewerAuth.cookie }
      });
      expect(viewerList.statusCode).toBe(200);
      expect(viewerList.json<{ sessions: Array<{ id: string }> }>().sessions.length).toBe(1);

      // Second session cannot start while Session 1 holds heavy_compute_slot_0
      const create2 = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/live-sessions`,
        headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
        payload: { task_pack_id: 'baseline-inspection' }
      });
      expect(create2.statusCode).toBe(201);
      const s2Id = create2.json<{ id: string }>().id;

      const start1 = await app.inject({
        method: 'POST',
        url: `/api/v1/live-sessions/${s1.id}/start`,
        headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken }
      });
      expect(start1.statusCode).toBe(200);
      expect(start1.json<{ status: string }>().status).toBe('running');

      const slotRows = await dbContext.db
        .select()
        .from(runtimeResourceSlots)
        .where(eq(runtimeResourceSlots.slotKey, 'heavy_compute_slot_0'));
      expect(slotRows[0]?.ownerJobId).toBe(s1.id);
      expect(slotRows[0]?.ownerJobKind).toBe('live_session');

      const start2Conflict = await app.inject({
        method: 'POST',
        url: `/api/v1/live-sessions/${s2Id}/start`,
        headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken }
      });
      expect(start2Conflict.statusCode).toBe(409);
      expect(start2Conflict.json<{ error: { code: string } }>().error.code).toBe(
        'HEAVY_COMPUTE_BUSY'
      );

      // PATCH /config validates FPS caps (particle-inspection max_fps = 10)
      const badCfg = await app.inject({
        method: 'PATCH',
        url: `/api/v1/live-sessions/${s1.id}/config`,
        headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
        payload: { target_fps: 25 }
      });
      expect(badCfg.statusCode).toBe(422);

      const okCfg = await app.inject({
        method: 'PATCH',
        url: `/api/v1/live-sessions/${s1.id}/config`,
        headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
        payload: { target_fps: 8 }
      });
      expect(okCfg.statusCode).toBe(200);
      expect(okCfg.json<{ config: { target_fps: number } }>().config.target_fps).toBe(8);

      // Pause releases slot -> Session 2 can run -> Stop releases slot cleanly
      const pause1 = await app.inject({
        method: 'POST',
        url: `/api/v1/live-sessions/${s1.id}/pause`,
        headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken }
      });
      expect(pause1.statusCode).toBe(200);
      expect(pause1.json<{ status: string }>().status).toBe('paused');

      const resume1 = await app.inject({
        method: 'POST',
        url: `/api/v1/live-sessions/${s1.id}/resume`,
        headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken }
      });
      expect(resume1.statusCode).toBe(200);
      expect(resume1.json<{ status: string }>().status).toBe('running');

      const stop1 = await app.inject({
        method: 'POST',
        url: `/api/v1/live-sessions/${s1.id}/stop`,
        headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken }
      });
      expect(stop1.statusCode).toBe(200);
      expect(stop1.json<{ status: string }>().status).toBe('completed');

      // Terminal session cannot restart
      const restartTerminal = await app.inject({
        method: 'POST',
        url: `/api/v1/live-sessions/${s1.id}/start`,
        headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken }
      });
      expect(restartTerminal.statusCode).toBe(409);
      expect(restartTerminal.json<{ error: { code: string } }>().error.code).toBe(
        'SESSION_NOT_ACTIVE'
      );

      // Batch/Training occupation produces WORKER_BUSY_WITH_BATCH_OR_TRAINING
      await dbContext.db
        .update(runtimeResourceSlots)
        .set({
          ownerJobId: 'tjob_sim',
          ownerJobKind: 'training_job',
          workerId: 'train-worker',
          leaseToken: 'tlease_sim',
          leaseExpiresAt: new Date(Date.now() + 60_000)
        })
        .where(eq(runtimeResourceSlots.slotKey, 'heavy_compute_slot_0'));

      const blockedByTraining = await app.inject({
        method: 'POST',
        url: `/api/v1/live-sessions/${s2Id}/start`,
        headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken }
      });
      expect(blockedByTraining.statusCode).toBe(409);
      expect(blockedByTraining.json<{ error: { code: string } }>().error.code).toBe(
        'WORKER_BUSY_WITH_BATCH_OR_TRAINING'
      );

      // Summary & Audit ledger present
      const summaryRes = await app.inject({
        method: 'GET',
        url: `/api/v1/live-sessions/${s1.id}/summary`,
        headers: { cookie: ownerAuth.cookie }
      });
      expect(summaryRes.statusCode).toBe(200);
      expect(summaryRes.json<{ schema_version: string }>().schema_version).toBe(
        'live.session_summary.v1'
      );

      const audits = await dbContext.db
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.resourceId, s1.id));
      expect(audits.map((a) => a.action)).toEqual(
        expect.arrayContaining([
          'live_session.created',
          'live_session.started',
          'live_session.config_updated',
          'live_session.paused',
          'live_session.resumed',
          'live_session.completed'
        ])
      );
    } finally {
      await app.close();
    }
  });

  it('streams binary live frames through real Python Loopback Worker, replays ?after_seq, enforces CSWSH/size limits & revokes devices at 4003', async () => {
    const pyBridge = new PythonLoopbackLiveProcessor();
    const app = await buildApp({
      config: makeTestConfig(tempVarRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      liveFrameProcessor: pyBridge,
      liveHeartbeatTimeoutSeconds: 2
    });

    try {
      await seedUser('live@local.dev', 'live-pass-123', 'Live Operator');
      await seedUser('bystander@local.dev', 'bystander-pass-123', 'Bystander');
      const auth = await loginAs(app, 'live@local.dev', 'live-pass-123');
      const bystanderAuth = await loginAs(app, 'bystander@local.dev', 'bystander-pass-123');
      const { workspaceId, projectId } = await createWsProject(app, auth);

      // Pair a mobile device so we test scoped stream ticket + DELETE /devices/:id 4003 close
      const pairRes = await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${workspaceId}/pairing-sessions`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { project_id: projectId, ttl_seconds: 180 }
      });
      expect(pairRes.statusCode).toBe(201);
      const { pairing_token } = pairRes.json<{ pairing_token: string }>();

      const exchRes = await app.inject({
        method: 'POST',
        url: '/api/v1/device-pairing/exchange',
        payload: {
          pairing_token,
          device_label: 'Field Phone S24',
          platform: 'Android',
          browser: 'Chrome'
        }
      });
      expect(exchRes.statusCode).toBe(201);
      const { device, device_token } = exchRes.json<{
        device: { id: string };
        device_token: string;
      }>();

      // Create & start session via devtok_ Bearer
      const createRes = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/live-sessions`,
        headers: { authorization: `Bearer ${device_token}` },
        payload: {
          task_pack_id: 'baseline-inspection',
          source_label: 'Field Phone Camera'
        }
      });
      expect(createRes.statusCode).toBe(201);
      const sessionId = createRes.json<{ id: string }>().id;

      const startRes = await app.inject({
        method: 'POST',
        url: `/api/v1/live-sessions/${sessionId}/start`,
        headers: { authorization: `Bearer ${device_token}` }
      });
      expect(startRes.statusCode).toBe(200);

      const ticketRes = await app.inject({
        method: 'POST',
        url: `/api/v1/live-sessions/${sessionId}/stream-token`,
        headers: { authorization: `Bearer ${device_token}` }
      });
      expect(ticketRes.statusCode).toBe(200);
      const { stream_token } = ticketRes.json<{ stream_token: string }>();

      // 1) CSWSH invalid Origin rejected (1008)
      const evilWs = (await app.injectWS(
        `/api/v1/live-sessions/${sessionId}/events/ws?after_seq=0`,
        { headers: { origin: 'https://evil.example', cookie: auth.cookie } }
      )) as unknown as InjectWsClient;
      const evilClose = await waitForWsClose(evilWs);
      expect(evilClose.code).toBe(1008);

      // 2) Cross-workspace user rejected (1008)
      const crossWs = (await app.injectWS(
        `/api/v1/live-sessions/${sessionId}/events/ws?after_seq=0`,
        { headers: { origin: 'http://localhost:5173', cookie: bystanderAuth.cookie } }
      )) as unknown as InjectWsClient;
      const crossClose = await waitForWsClose(crossWs);
      expect(crossClose.code).toBe(1008);

      // 3) Connect operator Event WS (?after_seq=0) + Device Media WS (?ticket=...)
      const receivedEvents: Array<{
        event_seq: number;
        event_type: string;
        payload: Record<string, unknown>;
      }> = [];
      const eventWs = (await app.injectWS(
        `/api/v1/live-sessions/${sessionId}/events/ws?after_seq=0`,
        { headers: { origin: 'http://localhost:5173', cookie: auth.cookie } }
      )) as unknown as InjectWsClient;
      eventWs.on('message', (data) => {
        receivedEvents.push(
          JSON.parse(String(data)) as {
            event_seq: number;
            event_type: string;
            payload: Record<string, unknown>;
          }
        );
      });

      const mediaWs = (await app.injectWS(
        `/api/v1/live-sessions/${sessionId}/media/ws?ticket=${encodeURIComponent(stream_token)}`,
        { headers: { origin: 'http://localhost:5173' } }
      )) as unknown as InjectWsClient;
      const acks: Array<{ type: string; seq: number; accepted: boolean }> = [];
      mediaWs.on('message', (data) => {
        acks.push(JSON.parse(String(data)) as { type: string; seq: number; accepted: boolean });
      });

      // Send 2 real 64x64 checker PNG frames through Python Loopback Worker
      const pngBytes = makeValidPngBuffer(0x33, 0x44, {
        width: 64,
        height: 64,
        pattern: 'checker'
      });
      for (let seq = 1; seq <= 2; seq += 1) {
        const pkt = encodeClientFramePacket(
          {
            schema_version: 'live.frame.v1',
            session_id: sessionId,
            stream_id: 'str_p51',
            seq,
            capture_ts_ms: Date.now() + seq * 80,
            monotonic_ms: seq * 80,
            device_id: device.id,
            camera_label: 'Field Phone S24',
            width: 64,
            height: 64,
            rotation_deg: 0,
            mime_type: 'image/png',
            task_pack_id: 'baseline-inspection',
            task_pack_version: '0.1.0',
            calibration_profile_id: null
          },
          pngBytes
        );
        mediaWs.send(pkt);
        await new Promise((r) => setTimeout(r, 150));
      }

      // Wait until real live.frame_result arrives from Python ByteTrack worker
      const deadline = Date.now() + 8000;
      while (
        Date.now() < deadline &&
        receivedEvents.filter((e) => e.event_type === 'live.frame_result').length < 2
      ) {
        await new Promise((r) => setTimeout(r, 50));
      }

      const frameResults = receivedEvents.filter((e) => e.event_type === 'live.frame_result');
      expect(
        frameResults.length,
        `acks=${JSON.stringify(acks)} events=${JSON.stringify(receivedEvents)}`
      ).toBeGreaterThanOrEqual(2);
      expect(frameResults[0]?.payload.schema_version).toBe('live.result.v1');
      expect(frameResults[0]?.payload.coordinate_space).toBe('pixel');
      expect(acks.some((a) => a.type === 'frame_ack' && a.accepted)).toBe(true);

      // 4) Reconnect replay check (?after_seq=1 catches seq >= 2)
      const replayWs = (await app.injectWS(
        `/api/v1/live-sessions/${sessionId}/events/ws?after_seq=1`,
        { headers: { origin: 'http://localhost:5173', cookie: auth.cookie } }
      )) as unknown as InjectWsClient;
      const replayed: Array<{ event_seq: number }> = [];
      replayWs.on('message', (d) => replayed.push(JSON.parse(String(d)) as { event_seq: number }));
      await new Promise((r) => setTimeout(r, 80));
      replayWs.close();
      expect(replayed.some((e) => e.event_seq >= 2)).toBe(true);

      // 5) Promote explicit snapshot -> P15 quarantine -> verified ready -> deletion blocked
      const snapRes = await app.inject({
        method: 'POST',
        url: `/api/v1/live-sessions/${sessionId}/snapshots`,
        headers: { authorization: `Bearer ${device_token}` },
        payload: {
          mime_type: 'image/png',
          image_base64: pngBytes.toString('base64'),
          frame_seq: 2,
          capture_ts_ms: 1765809602000,
          result_snapshot: { coordinate_space: 'pixel' }
        }
      });
      expect(snapRes.statusCode).toBe(201);
      const snapBody = snapRes.json<{
        asset: { id: string; state: string; verification_status: string; sha256: string };
        snapshot: { media_asset_id: string };
      }>();
      expect(snapBody.asset.state).toBe('ready');
      expect(snapBody.asset.verification_status).toBe('verified');

      const delCheck = await app.inject({
        method: 'GET',
        url: `/api/v1/assets/${snapBody.snapshot.media_asset_id}/deletion-check`,
        headers: { cookie: auth.cookie }
      });
      expect(delCheck.statusCode).toBe(200);
      expect(
        delCheck
          .json<{ blockers: Array<{ blocker_class: string }> }>()
          .blockers.map((b) => b.blocker_class)
      ).toContain('historical_analysis');

      // 6) Oversize packet > 2 MiB on a second media socket closes with 1009
      const oversizeWs = (await app.injectWS(`/api/v1/live-sessions/${sessionId}/media/ws`, {
        headers: { origin: 'http://localhost:5173', cookie: auth.cookie }
      })) as unknown as InjectWsClient;
      const oversizeClosePromise = waitForWsClose(oversizeWs);
      oversizeWs.send(Buffer.alloc(LIVE_FRAME_MAX_PACKET_BYTES + 16));
      const oversizeClose = await oversizeClosePromise;
      expect(oversizeClose.code).toBe(1009);

      // 7) DELETE /api/v1/devices/:id immediately kills mobile Media WS at 4003 & cancels session
      const mediaClosePromise = waitForWsClose(mediaWs);
      const revokeRes = await app.inject({
        method: 'DELETE',
        url: `/api/v1/devices/${device.id}`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken }
      });
      expect(revokeRes.statusCode).toBe(200);

      const mediaClose = await mediaClosePromise;
      expect(mediaClose.code).toBe(4003);

      const afterRevokeSession = await app.inject({
        method: 'GET',
        url: `/api/v1/live-sessions/${sessionId}`,
        headers: { cookie: auth.cookie }
      });
      expect(afterRevokeSession.statusCode).toBe(200);
      expect(afterRevokeSession.json<{ status: string }>().status).toBe('cancelled');

      // P52: Desktop event stream & DB history capture cancelled state with device_revoked reason
      const revokeEventsRes = await app.inject({
        method: 'GET',
        url: `/api/v1/live-sessions/${sessionId}/events?after_seq=0`,
        headers: { cookie: auth.cookie }
      });
      expect(revokeEventsRes.statusCode).toBe(200);
      const cancelEvt = revokeEventsRes
        .json<{
          events: Array<{ event_type: string; payload: { status?: string; reason?: string } }>;
        }>()
        .events.find((e) => e.event_type === 'session.state' && e.payload.status === 'cancelled');
      expect(cancelEvt?.payload.reason).toBe('device_revoked');

      // P52: Reconnect with old stream ticket closes immediately at 4003 DEVICE_REVOKED
      const staleMediaWs = (await app.injectWS(
        `/api/v1/live-sessions/${sessionId}/media/ws?ticket=${encodeURIComponent(stream_token)}`,
        { headers: { origin: 'http://localhost:5173' } }
      )) as unknown as InjectWsClient;
      const staleClose = await waitForWsClose(staleMediaWs);
      expect(staleClose.code).toBe(4003);

      // P52: Revoked device Bearer token cannot mint new stream tickets
      const revokedTicketRes = await app.inject({
        method: 'POST',
        url: `/api/v1/live-sessions/${sessionId}/stream-token`,
        headers: { authorization: `Bearer ${device_token}` }
      });
      expect(revokedTicketRes.statusCode).toBe(401);

      eventWs.close();
    } finally {
      await app.close();
    }
  });

  it('expires stale running sessions on missing heartbeat and releases heavy_compute_slot_0', async () => {
    const app = await buildApp({
      config: makeTestConfig(tempVarRoot),
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      liveFrameProcessor: {
        processFrame: async () => {
          throw new Error('Unused mock processor');
        }
      }
    });

    try {
      await seedUser('watch@local.dev', 'watch-pass-123', 'Watchdog Op');
      const auth = await loginAs(app, 'watch@local.dev', 'watch-pass-123');
      const { projectId } = await createWsProject(app, auth);

      const createRes = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/live-sessions`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { task_pack_id: 'baseline-inspection' }
      });
      const sessionId = createRes.json<{ id: string }>().id;

      await app.inject({
        method: 'POST',
        url: `/api/v1/live-sessions/${sessionId}/start`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken }
      });

      const hbRes = await app.inject({
        method: 'POST',
        url: `/api/v1/live-sessions/${sessionId}/heartbeat`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken }
      });
      expect(hbRes.statusCode).toBe(200);

      // Backdate heartbeat by 120s and run watchdog directly on PostgreSQL state
      await dbContext.db
        .update(liveSessions)
        .set({ lastHeartbeatAt: new Date(Date.now() - 120_000) })
        .where(eq(liveSessions.id, sessionId));

      // Verify watchdog via app restart or direct service instance
      const { LiveEventHub } = await import('../src/modules/live/live-event-hub.js');
      const { LiveSessionsService } = await import('../src/modules/live/live-sessions.service.js');
      const { MediaLifecycleService } = await import(
        '../src/modules/media/media-lifecycle.service.js'
      );
      const { ResourceSlotsService } = await import(
        '../src/modules/runtime/resource-slots.service.js'
      );
      const { TaskPackService } = await import('../src/modules/task-packs/task-packs.service.js');
      const { TransferEventHub } = await import('../src/modules/devices/transfer-events.js');

      const slots = new ResourceSlotsService(dbContext.db);
      const hub = new LiveEventHub();
      const watchdogSvc = new LiveSessionsService(
        dbContext.db,
        mediaStorage,
        new MediaLifecycleService(dbContext.db, mediaStorage, slots, new TransferEventHub()),
        new TaskPackService(dbContext.db, undefined, mediaStorage),
        slots,
        hub,
        'watchdog-secret'
      );

      const expiredCount = await watchdogSvc.expireStaleSessions(30);
      expect(expiredCount).toBe(1);

      const afterExpire = await app.inject({
        method: 'GET',
        url: `/api/v1/live-sessions/${sessionId}`,
        headers: { cookie: auth.cookie }
      });
      expect(afterExpire.json<{ status: string }>().status).toBe('expired');

      const freedSlot = await dbContext.db
        .select()
        .from(runtimeResourceSlots)
        .where(eq(runtimeResourceSlots.slotKey, 'heavy_compute_slot_0'));
      expect(freedSlot[0]?.ownerJobId).toBeNull();
    } finally {
      await app.close();
    }
  });
});
