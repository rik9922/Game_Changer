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
const WORKER_HEADER_VALUE = 'worker-p14-security-credential-v1';

let dbContext: DbContext;
let app: FastifyInstance;
let tempVarRoot: string;
let mediaStorage: LocalFilesystemMediaStorage;

function makePngBuffer(extraBytes = 64): Buffer {
  return makeValidPngBuffer(0x33, extraBytes);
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

describe('P14 security hardening, headers, CSRF, path safety & workspace isolation tests', () => {
  beforeAll(async () => {
    const repoRoot = findRepoRoot();
    tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p14-sec-'));
    const config: AppConfig = {
      nodeEnv: 'test',
      apiHost: '127.0.0.1',
      apiPort: 0,
      webOrigin: 'http://localhost:5173',
      databaseUrl: TEST_DB_URL,
      varRoot: tempVarRoot,
      migrationsDir: path.join(repoRoot, 'database', 'migrations'),
      sessionSecret: 'test-only-p14-secret-'.padEnd(40, 'a'),
      minFreeDiskMb: 1,
      logLevel: 'silent',
      nodeName: 'p14-security-node',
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

  it('emits defensive security headers, CSP on HTML export downloads, blocks CSRF & path traversal, and enforces 404 cross-workspace isolation', async () => {
    // 1. Defensive HTTP headers on health endpoint
    const healthRes = await app.inject({ method: 'GET', url: '/health/live' });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.headers['x-content-type-options']).toBe('nosniff');
    expect(healthRes.headers['x-frame-options']).toBe('DENY');
    expect(healthRes.headers['referrer-policy']).toBe('no-referrer');
    expect(healthRes.headers['permissions-policy']).toBe(
      'camera=(self), microphone=(), geolocation=()'
    );
    expect(healthRes.headers['cross-origin-resource-policy']).toBe('same-site');

    // 2. Path traversal checks on storage keys & read
    expect(() => mediaStorage.buildOriginalKey('../escape', 'png')).toThrow();
    expect(() => mediaStorage.buildExportKey('../../passwd', 'json')).toThrow();
    await expect(mediaStorage.read('../etc/passwd')).rejects.toThrow();

    // 3. Seed owner + outsider
    await seedUser('owner-p14@local.dev', 'Password12345!', 'Security Owner');
    await seedUser('outsider-p14@local.dev', 'Password12345!', 'Outsider');
    const ownerAuth = await loginAs(app, 'owner-p14@local.dev', 'Password12345!');
    const outsiderAuth = await loginAs(app, 'outsider-p14@local.dev', 'Password12345!');

    const wsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { name: 'Security Workspace' }
    });
    const wsId = wsRes.json<{ id: string }>().id;

    const prjRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/projects`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { name: 'Security Project' }
    });
    const projectId = prjRes.json<{ id: string }>().id;

    // Upload + complete a job for export/draft/provenance checks
    const bytes = makePngBuffer();
    const upRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/uploads`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {
        original_filename: 'sec.png',
        mime_type: 'image/png',
        expected_size: bytes.length,
        chunk_size: bytes.length
      }
    });
    const uploadId = upRes.json<{ id: string }>().id;
    await app.inject({
      method: 'PUT',
      url: `/api/v1/uploads/${uploadId}/chunks/0`,
      headers: {
        cookie: ownerAuth.cookie,
        'x-csrf-token': ownerAuth.csrfToken,
        'content-type': 'application/octet-stream'
      },
      payload: bytes
    });
    const finRes = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${uploadId}/finalize`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {}
    });
    const assetId = finRes.json<{ asset: { id: string } }>().asset.id;

    const jobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {
        task_pack_id: 'particle-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [assetId],
        parameters: { min_particle_area_px: 25 }
      }
    });
    const jobId = jobRes.json<{ id: string }>().id;

    const claimRes = await app.inject({
      method: 'POST',
      url: '/api/v1/worker/jobs/claim',
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: { worker_id: 'worker-p14-sec', lease_seconds: 30 }
    });
    const leaseToken = claimRes.json<{ claim: { lease_token: string } }>().claim.lease_token;

    const completeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/worker/jobs/${jobId}/complete`,
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: {
        worker_id: 'worker-p14-sec',
        lease_token: leaseToken,
        result: {
          status: 'complete',
          payload: {
            coordinate_space: 'pixel',
            evidence_category: 'detected_segmented',
            abstained: false,
            visible_particle_count: 10,
            foreign_object_count: 0,
            size_distribution: { unit: 'px', count: 10 },
            items: [{ asset_id: assetId, visible_particle_count: 10, abstained: false }]
          },
          limitations: ['Visible grains only'],
          execution: { algorithm_version: 'opencv-particle-watershed-0.1' }
        }
      }
    });
    const resultId = completeRes.json<{ result: { id: string } }>().result.id;

    // 4. CSRF protection on POST /exports, PUT /draft, and POST /sync/batch
    const noCsrfExport = await app.inject({
      method: 'POST',
      url: '/api/v1/exports',
      headers: { cookie: ownerAuth.cookie },
      payload: { result_id: resultId, format: 'html' }
    });
    expect(noCsrfExport.statusCode).toBe(403);

    const badCsrfDraft = await app.inject({
      method: 'PUT',
      url: `/api/v1/results/${resultId}/draft`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': 'invalid-csrf' },
      payload: { content: 'Should block', expected_revision: 0 }
    });
    expect(badCsrfDraft.statusCode).toBe(403);

    const noCsrfSync = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/sync/batch`,
      headers: { cookie: ownerAuth.cookie },
      payload: {
        operations: [
          {
            client_op_id: 'op_csrf_block',
            op_type: 'annotation.create',
            result_id: resultId,
            kind: 'comment',
            body: 'Blocked'
          }
        ]
      }
    });
    expect(noCsrfSync.statusCode).toBe(403);

    // 5. HTML export emits sandboxed CSP header on download
    const htmlExportRes = await app.inject({
      method: 'POST',
      url: '/api/v1/exports',
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { result_id: resultId, format: 'html' }
    });
    expect(htmlExportRes.statusCode).toBe(201);
    const htmlExport = htmlExportRes.json<{ id: string; download_path: string }>();

    const htmlDlRes = await app.inject({
      method: 'GET',
      url: htmlExport.download_path,
      headers: { cookie: ownerAuth.cookie }
    });
    expect(htmlDlRes.statusCode).toBe(200);
    expect(htmlDlRes.headers['content-security-policy']).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'"
    );

    // 6. Cross-workspace 404 non-disclosure across results, provenance, drafts, exports, and presence
    for (const url of [
      `/api/v1/analysis-results/${resultId}`,
      `/api/v1/results/${resultId}/provenance`,
      `/api/v1/results/${resultId}/draft`,
      `/api/v1/exports/${htmlExport.id}`,
      htmlExport.download_path,
      `/api/v1/workspaces/${wsId}/presence`
    ]) {
      const res = await app.inject({
        method: 'GET',
        url,
        headers: { cookie: outsiderAuth.cookie }
      });
      expect(res.statusCode).toBe(404);
    }
  });
});
