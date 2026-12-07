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

function extractCookieValue(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  if (!first) {
    throw new Error('Missing Set-Cookie header');
  }
  const pair = first.split(';')[0];
  if (!pair) {
    throw new Error('Malformed Set-Cookie header');
  }
  return pair;
}

async function seedUser(email: string, password: string, displayName: string): Promise<string> {
  const id = `usr_${crypto.randomUUID()}`;
  const passwordHash = await hashPassword(password);
  await dbContext.db.insert(users).values({
    id,
    email,
    displayName,
    passwordHash,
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
  const cookie = extractCookieValue(res.headers['set-cookie']);
  return { cookie, csrfToken: body.csrf_token };
}

beforeAll(async () => {
  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ci-api-test-'));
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
    sessionSecret: 'test-session-secret-with-more-than-32-chars',
    minFreeDiskMb: 1,
    logLevel: 'silent',
    nodeName: 'test-node',
    shutdownTimeoutMs: 5000,
    workerHeartbeatStaleMs: 30000
  };

  const mediaStorage = new LocalFilesystemMediaStorage(tempVarRoot);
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
    'TRUNCATE TABLE audit_events, upload_chunks, upload_sessions, media_assets, capture_sessions, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
  );
});

afterAll(async () => {
  await app.close();
  await dbContext.close();
  if (tempVarRoot) {
    await fs.rm(tempVarRoot, { recursive: true, force: true });
  }
});

describe('Phase 1 API integration tests', () => {
  it('exposes /health/live, /health/ready, and safe /api/v1/node summary', async () => {
    const liveRes = await app.inject({ method: 'GET', url: '/health/live' });
    expect(liveRes.statusCode).toBe(200);
    expect(liveRes.json().status).toBe('ok');

    const readyRes = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(readyRes.statusCode).toBe(200);
    expect(readyRes.json()).toMatchObject({
      status: 'ready',
      checks: {
        database: { status: 'ok' },
        migrations: { status: 'ok' },
        media_storage: { status: 'ok' },
        disk_space: { status: 'ok' }
      }
    });

    const nodeRes = await app.inject({ method: 'GET', url: '/api/v1/node' });
    expect(nodeRes.statusCode).toBe(200);
    const nodeText = nodeRes.body;
    expect(nodeText).not.toContain(tempVarRoot);
    expect(nodeText).not.toContain('postgres://');
  });

  it('rejects unauthenticated requests and wrong credentials', async () => {
    const meRes = await app.inject({ method: 'GET', url: '/api/v1/me' });
    expect(meRes.statusCode).toBe(401);
    expect(meRes.json().error.code).toBe('UNAUTHORIZED');

    await seedUser('alice@local.dev', 'correct-horse-battery', 'Alice');
    const badLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/session',
      payload: { email: 'alice@local.dev', password: 'wrong-password-123' }
    });
    expect(badLogin.statusCode).toBe(401);
    expect(badLogin.json().error.code).toBe('INVALID_CREDENTIALS');
  });

  it('enforces CSRF on mutations, manages workspaces/projects, isolates across workspaces, and revokes sessions', async () => {
    await seedUser('alice@local.dev', 'alice-secret-password', 'Alice');
    await seedUser('bob@local.dev', 'bob-secret-password', 'Bob');

    const alice = await loginAs('alice@local.dev', 'alice-secret-password');

    // Mutation without CSRF header must fail with 403
    const noCsrfRes = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: alice.cookie },
      payload: { name: 'Should Fail' }
    });
    expect(noCsrfRes.statusCode).toBe(403);
    expect(noCsrfRes.json().error.code).toBe('CSRF_INVALID');

    // Create workspace with CSRF
    const createWsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { name: 'Particle Lab' }
    });
    expect(createWsRes.statusCode).toBe(201);
    const ws = createWsRes.json<{ id: string; name: string; role: string }>();
    expect(ws.name).toBe('Particle Lab');
    expect(ws.role).toBe('owner');

    // Verify audit event written
    const auditRes = await dbContext.pool.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE resource_id = $1 AND action = 'workspace.created'",
      [ws.id]
    );
    expect(auditRes.rowCount).toBe(1);

    // Create project in workspace
    const createProjRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${ws.id}/projects`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { name: 'Sand Batch 1', description: 'Controlled test' }
    });
    expect(createProjRes.statusCode).toBe(201);
    const project = createProjRes.json<{ id: string; workspace_id: string }>();

    const getProjRes = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${project.id}`,
      headers: { cookie: alice.cookie }
    });
    expect(getProjRes.statusCode).toBe(200);

    // Cross-workspace isolation: Bob must get 404 on Alice's workspace & project
    const bob = await loginAs('bob@local.dev', 'bob-secret-password');
    const bobReadWs = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${ws.id}/projects`,
      headers: { cookie: bob.cookie }
    });
    expect(bobReadWs.statusCode).toBe(404);

    const bobCreateProj = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${ws.id}/projects`,
      headers: { cookie: bob.cookie, 'x-csrf-token': bob.csrfToken },
      payload: { name: 'Intruder Project' }
    });
    expect(bobCreateProj.statusCode).toBe(404);

    const bobReadProj = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${project.id}`,
      headers: { cookie: bob.cookie }
    });
    expect(bobReadProj.statusCode).toBe(404);

    // Logout revokes session
    const logoutRes = await app.inject({
      method: 'DELETE',
      url: '/api/v1/auth/session',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken }
    });
    expect(logoutRes.statusCode).toBe(200);

    const afterLogoutMe = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: alice.cookie }
    });
    expect(afterLogoutMe.statusCode).toBe(401);
  });
});
