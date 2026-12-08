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
import { annotations, users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';
import { makeValidPngBuffer } from './helpers/test-media.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';
const WORKER_HEADER_VALUE = 'worker-p13-local-credential-v1';

let dbContext: DbContext;
let app: FastifyInstance;
let tempVarRoot: string;

function makePngBuffer(fillByte = 0x51, extraBytes = 64): Buffer {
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

async function seedCompletedResult(auth: { cookie: string; csrfToken: string }, projectId: string) {
  const bytes = makePngBuffer();
  const initRes = await app.inject({
    method: 'POST',
    url: `/api/v1/projects/${projectId}/uploads`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {
      original_filename: 'collab-tray.png',
      mime_type: 'image/png',
      expected_size: bytes.length,
      chunk_size: bytes.length
    }
  });
  expect(initRes.statusCode).toBe(201);
  const uploadId = initRes.json<{ id: string }>().id;

  await app.inject({
    method: 'PUT',
    url: `/api/v1/uploads/${uploadId}/chunks/0`,
    headers: {
      cookie: auth.cookie,
      'x-csrf-token': auth.csrfToken,
      'content-type': 'application/octet-stream'
    },
    payload: bytes
  });

  const finRes = await app.inject({
    method: 'POST',
    url: `/api/v1/uploads/${uploadId}/finalize`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {}
  });
  expect(finRes.statusCode).toBe(201);
  const assetId = finRes.json<{ asset: { id: string } }>().asset.id;

  const jobRes = await app.inject({
    method: 'POST',
    url: `/api/v1/projects/${projectId}/analysis-jobs`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {
      task_pack_id: 'particle-inspection',
      task_pack_version: '0.1.0',
      input_asset_ids: [assetId],
      parameters: { min_particle_area_px: 25 }
    }
  });
  expect(jobRes.statusCode).toBe(201);
  const jobId = jobRes.json<{ id: string }>().id;

  const claimRes = await app.inject({
    method: 'POST',
    url: '/api/v1/worker/jobs/claim',
    headers: { 'x-worker-token': WORKER_HEADER_VALUE },
    payload: { worker_id: 'worker-p13', lease_seconds: 30 }
  });
  const leaseToken = claimRes.json<{ claim: { lease_token: string } }>().claim.lease_token;

  const completeRes = await app.inject({
    method: 'POST',
    url: `/api/v1/worker/jobs/${jobId}/complete`,
    headers: { 'x-worker-token': WORKER_HEADER_VALUE },
    payload: {
      worker_id: 'worker-p13',
      lease_token: leaseToken,
      result: {
        status: 'complete',
        payload: {
          coordinate_space: 'pixel',
          evidence_category: 'detected_segmented',
          abstained: false,
          visible_particle_count: 14,
          foreign_object_count: 0,
          size_distribution: { unit: 'px', count: 14 },
          items: [{ asset_id: assetId, visible_particle_count: 14, abstained: false }]
        },
        limitations: ['Visible grains only'],
        execution: { algorithm_version: 'opencv-particle-watershed-0.1' }
      }
    }
  });
  expect(completeRes.statusCode).toBe(200);
  return completeRes.json<{ result: { id: string } }>().result.id;
}

describe('P13 real-time collaboration & offline sync integration tests', () => {
  beforeAll(async () => {
    const repoRoot = findRepoRoot();
    tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p13-'));
    const config: AppConfig = {
      nodeEnv: 'test',
      apiHost: '127.0.0.1',
      apiPort: 0,
      webOrigin: 'http://localhost:5173',
      databaseUrl: TEST_DB_URL,
      varRoot: tempVarRoot,
      migrationsDir: path.join(repoRoot, 'database', 'migrations'),
      sessionSecret: 'test-only-p13-secret-'.padEnd(40, 'a'),
      minFreeDiskMb: 1,
      logLevel: 'silent',
      nodeName: 'p13-test-node',
      shutdownTimeoutMs: 3000,
      workerHeartbeatStaleMs: 30000
    };
    dbContext = createDb(TEST_DB_URL);
    await runMigrations(dbContext.pool, config.migrationsDir);
    const mediaStorage = new LocalFilesystemMediaStorage(tempVarRoot);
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
    if (app) await app.close();
    if (dbContext) await dbContext.pool.end();
    if (tempVarRoot) await fs.rm(tempVarRoot, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await dbContext.pool.query(
      'TRUNCATE TABLE sync_operation_receipts, annotation_drafts, export_artifacts, review_records, annotations, result_corrections, measurements, calibration_profiles, analysis_results, job_events, job_inputs, analysis_jobs, device_sessions, pairing_sessions, devices, upload_chunks, upload_sessions, media_derivatives, media_assets, capture_sessions, audit_events, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
    );
    await dbContext.pool.query(
      'UPDATE runtime_resource_slots SET owner_job_id = NULL, owner_job_kind = NULL, worker_id = NULL, lease_token = NULL, acquired_at = NULL, heartbeat_at = NULL, lease_expires_at = NULL'
    );
  });

  it('enforces WS auth/origin/isolation, presence, real-time broadcasts, replay, optimistic draft concurrency, idempotent sync/batch, and official record authority', async () => {
    await seedUser('owner-p13@local.dev', 'Password12345!', 'Owner User');
    await seedUser('member-p13@local.dev', 'Password12345!', 'Member User');
    await seedUser('viewer-p13@local.dev', 'Password12345!', 'Viewer User');
    await seedUser('outsider-p13@local.dev', 'Password12345!', 'Outsider User');

    const ownerAuth = await loginAs(app, 'owner-p13@local.dev', 'Password12345!');
    const memberAuth = await loginAs(app, 'member-p13@local.dev', 'Password12345!');
    const viewerAuth = await loginAs(app, 'viewer-p13@local.dev', 'Password12345!');
    const outsiderAuth = await loginAs(app, 'outsider-p13@local.dev', 'Password12345!');

    const wsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { name: 'Collab Lab' }
    });
    const wsId = wsRes.json<{ id: string }>().id;

    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/members`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { email: 'member-p13@local.dev', role: 'member' }
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/members`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { email: 'viewer-p13@local.dev', role: 'viewer' }
    });

    const prjRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/projects`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { name: 'Collab Project' }
    });
    const projectId = prjRes.json<{ id: string }>().id;
    const resultId = await seedCompletedResult(ownerAuth, projectId);

    // 1. WS security gates: unauthenticated, bad origin, and outsider rejected (1008)
    const anonWs = await app.injectWS(`/api/v1/workspaces/${wsId}/collab/ws`);
    const anonClose = await new Promise<number>((resolve) => {
      anonWs.on('close', (code) => resolve(code));
    });
    expect(anonClose).toBe(1008);

    const badOriginWs = await app.injectWS(`/api/v1/workspaces/${wsId}/collab/ws`, {
      headers: { cookie: ownerAuth.cookie, origin: 'https://evil.example' }
    });
    const badOriginClose = await new Promise<number>((resolve) => {
      badOriginWs.on('close', (code) => resolve(code));
    });
    expect(badOriginClose).toBe(1008);

    const outsiderWs = await app.injectWS(`/api/v1/workspaces/${wsId}/collab/ws`, {
      headers: { cookie: outsiderAuth.cookie }
    });
    const outsiderClose = await new Promise<number>((resolve) => {
      outsiderWs.on('close', (code) => resolve(code));
    });
    expect(outsiderClose).toBe(1008);

    // 2. Two authorized WS users see presence & live broadcasts
    const ownerEvents: Array<{
      type: string;
      sequence: number;
      payload: Record<string, unknown>;
      error?: { code: string };
    }> = [];
    const ownerWs = await app.injectWS(`/api/v1/workspaces/${wsId}/collab/ws`, {
      headers: { cookie: ownerAuth.cookie, origin: 'http://localhost:5173' }
    });
    ownerWs.on('message', (data) => {
      ownerEvents.push(JSON.parse(String(data)));
    });

    await new Promise((r) => setTimeout(r, 30));
    expect(ownerEvents[0]?.type).toBe('presence.snapshot');

    const memberEvents: Array<{
      type: string;
      sequence: number;
      payload: Record<string, unknown>;
    }> = [];
    const memberWs = await app.injectWS(`/api/v1/workspaces/${wsId}/collab/ws`, {
      headers: { cookie: memberAuth.cookie, origin: 'http://localhost:5173' }
    });
    memberWs.on('message', (data) => {
      memberEvents.push(JSON.parse(String(data)));
    });
    await new Promise((r) => setTimeout(r, 30));

    expect(ownerEvents.some((e) => e.type === 'presence.joined')).toBe(true);

    // Presence REST check
    const presRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/presence`,
      headers: { cookie: viewerAuth.cookie }
    });
    expect(presRes.statusCode).toBe(200);
    expect(presRes.json<{ participants: Array<unknown> }>().participants.length).toBe(2);

    // WS direct mutation attempt rejected cleanly
    ownerWs.send(JSON.stringify({ type: 'annotation.create', body: 'Should fail' }));
    await new Promise((r) => setTimeout(r, 30));
    expect(ownerEvents.some((e) => e.error?.code === 'WS_MUTATIONS_NOT_ALLOWED')).toBe(true);

    // 3. Viewer & outsider RBAC checks
    const outsiderPresence = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/presence`,
      headers: { cookie: outsiderAuth.cookie }
    });
    expect(outsiderPresence.statusCode).toBe(404);

    const viewerDraftPut = await app.inject({
      method: 'PUT',
      url: `/api/v1/results/${resultId}/draft`,
      headers: { cookie: viewerAuth.cookie, 'x-csrf-token': viewerAuth.csrfToken },
      payload: { content: 'Viewer blocked', expected_revision: 0 }
    });
    expect(viewerDraftPut.statusCode).toBe(403);

    const viewerSync = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/sync/batch`,
      headers: { cookie: viewerAuth.cookie, 'x-csrf-token': viewerAuth.csrfToken },
      payload: {
        operations: [
          {
            client_op_id: 'op_viewer_1',
            op_type: 'annotation.create',
            result_id: resultId,
            kind: 'comment',
            body: 'Blocked'
          }
        ]
      }
    });
    expect(viewerSync.statusCode).toBe(403);

    // 4. Online shared draft upsert & real-time broadcast to Member WS
    const draft1 = await app.inject({
      method: 'PUT',
      url: `/api/v1/results/${resultId}/draft`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { content: 'Initial online draft note', expected_revision: 0 }
    });
    expect(draft1.statusCode).toBe(200);
    expect(draft1.json<{ revision: number; authoritative: boolean }>().revision).toBe(1);
    expect(draft1.json<{ authoritative: boolean }>().authoritative).toBe(false);

    await new Promise((r) => setTimeout(r, 30));
    expect(memberEvents.some((e) => e.type === 'draft.updated')).toBe(true);

    // Stale expected_revision -> 409 REVISION_CONFLICT
    const draftConflict = await app.inject({
      method: 'PUT',
      url: `/api/v1/results/${resultId}/draft`,
      headers: { cookie: memberAuth.cookie, 'x-csrf-token': memberAuth.csrfToken },
      payload: { content: 'Stale draft write', expected_revision: 0 }
    });
    expect(draftConflict.statusCode).toBe(409);
    expect(draftConflict.json<{ error: { code: string } }>().error.code).toBe('REVISION_CONFLICT');

    // 5. Offline batch sync: apply valid ops, reject official records, detect conflicts, deduplicate replay
    const syncRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/sync/batch`,
      headers: { cookie: memberAuth.cookie, 'x-csrf-token': memberAuth.csrfToken },
      payload: {
        operations: [
          {
            client_op_id: 'op_ann_create_1',
            op_type: 'annotation.create',
            result_id: resultId,
            kind: 'comment',
            body: 'Offline annotation synced on reconnect'
          },
          {
            client_op_id: 'op_draft_stale_1',
            op_type: 'draft.update',
            result_id: resultId,
            expected_revision: 0,
            content: 'Conflicting offline draft edit'
          },
          {
            client_op_id: 'op_review_offline_blocked',
            op_type: 'review.create',
            result_id: resultId,
            payload: { decision: 'approved' }
          },
          {
            client_op_id: 'op_meas_offline_blocked',
            op_type: 'measurement.create',
            result_id: resultId
          }
        ]
      }
    });
    expect(syncRes.statusCode).toBe(200);
    const results = syncRes.json<{
      results: Array<{
        client_op_id: string;
        outcome: string;
        resource_id: string | null;
        error_code: string | null;
        server_record: Record<string, unknown> | null;
      }>;
    }>().results;

    expect(results[0]?.outcome).toBe('applied');
    const createdAnnId = results[0]!.resource_id!;
    expect(results[1]?.outcome).toBe('conflict');
    expect(results[1]?.error_code).toBe('REVISION_CONFLICT');
    expect((results[1]?.server_record as { content?: string })?.content).toBe(
      'Initial online draft note'
    );
    expect(results[2]?.outcome).toBe('rejected');
    expect(results[2]?.error_code).toBe('OFFICIAL_RECORD_REQUIRES_ONLINE_AUTHORITY');
    expect(results[3]?.outcome).toBe('rejected');
    expect(results[3]?.error_code).toBe('OFFICIAL_RECORD_REQUIRES_ONLINE_AUTHORITY');

    // Replay same annotation op + conflicting annotation update
    const replayRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/sync/batch`,
      headers: { cookie: memberAuth.cookie, 'x-csrf-token': memberAuth.csrfToken },
      payload: {
        operations: [
          {
            client_op_id: 'op_ann_create_1',
            op_type: 'annotation.create',
            result_id: resultId,
            kind: 'comment',
            body: 'Offline annotation synced on reconnect'
          },
          {
            client_op_id: 'op_ann_update_conflict',
            op_type: 'annotation.update',
            annotation_id: createdAnnId,
            expected_revision: 99,
            status: 'resolved'
          }
        ]
      }
    });
    expect(replayRes.statusCode).toBe(200);
    const replayItems = replayRes.json<{
      results: Array<{ outcome: string; error_code: string | null }>;
    }>().results;
    expect(replayItems[0]?.outcome).toBe('duplicate');
    expect(replayItems[1]?.outcome).toBe('conflict');
    expect(replayItems[1]?.error_code).toBe('REVISION_CONFLICT');

    // Verify no duplicate annotation row exists
    const annRows = await dbContext.db
      .select()
      .from(annotations)
      .where(eq(annotations.resultId, resultId));
    expect(annRows.length).toBe(1);

    // 6. Verify reconnect ?after_seq= replay and presence.left on disconnect
    const maxSeq = Math.max(
      0,
      ...ownerEvents.map((e) => e.sequence).filter((s): s is number => typeof s === 'number')
    );
    memberWs.terminate();
    for (let i = 0; i < 20; i += 1) {
      if (ownerEvents.some((e) => e.type === 'presence.left')) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(ownerEvents.some((e) => e.type === 'presence.left')).toBe(true);

    const replayWsEvents: Array<{ sequence: number; type: string }> = [];
    const reconnectWs = await app.injectWS(
      `/api/v1/workspaces/${wsId}/collab/ws?after_seq=${Math.max(0, maxSeq - 1)}`,
      { headers: { cookie: memberAuth.cookie, origin: 'http://localhost:5173' } }
    );
    reconnectWs.on('message', (data) => {
      replayWsEvents.push(JSON.parse(String(data)) as { sequence: number; type: string });
    });
    await new Promise((r) => setTimeout(r, 40));
    expect(replayWsEvents.some((e) => e.sequence >= maxSeq)).toBe(true);

    ownerWs.terminate();
    reconnectWs.terminate();

    // 7. Audit events include offline sync details
    const auditRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/audit-events`,
      headers: { cookie: ownerAuth.cookie }
    });
    expect(auditRes.statusCode).toBe(200);
    const actions = auditRes
      .json<{ events: Array<{ action: string }> }>()
      .events.map((e) => e.action);
    expect(actions).toContain('draft.updated');
    expect(actions).toContain('annotation.created');
  });
});
