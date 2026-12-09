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
import { bootstrapLocalOwner, resetLocalUserPassword } from '../src/db/owner-recovery.js';
import { userSessions, users } from '../src/db/schema.js';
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
  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ci-p03-test-'));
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
    sessionSecret: 'test-only-p03-secret-'.padEnd(40, 'a'),
    minFreeDiskMb: 1,
    logLevel: 'silent',
    nodeName: 'p03-test-node',
    shutdownTimeoutMs: 3000,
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

describe('P03 identity, workspace roles, audit events, sessions, and recovery', () => {
  it('enforces workspace membership roles, owner protection, revocation, and outsider isolation', async () => {
    const ownerId = await seedUser('owner@local.dev', 'owner-pass-123', 'Owner');
    const adminId = await seedUser('admin@local.dev', 'admin-pass-123', 'Admin');
    const admin2Id = await seedUser('admin2@local.dev', 'admin2-pass-123', 'Admin Two');
    const memberId = await seedUser('member@local.dev', 'member-pass-123', 'Member');
    const viewerId = await seedUser('viewer@local.dev', 'viewer-pass-123', 'Viewer');
    await seedUser('outsider@local.dev', 'outsider-pass-123', 'Outsider');

    const ownerAuth = await loginAs('owner@local.dev', 'owner-pass-123');
    const adminAuth = await loginAs('admin@local.dev', 'admin-pass-123');
    const memberAuth = await loginAs('member@local.dev', 'member-pass-123');
    const viewerAuth = await loginAs('viewer@local.dev', 'viewer-pass-123');
    const outsiderAuth = await loginAs('outsider@local.dev', 'outsider-pass-123');

    const createWs = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { name: 'Inspection Team' }
    });
    expect(createWs.statusCode).toBe(201);
    const wsId = createWs.json<{ id: string }>().id;

    // Owner adds viewer, member, admin, and second admin
    for (const entry of [
      { email: 'viewer@local.dev', role: 'viewer' },
      { email: 'member@local.dev', role: 'member' },
      { email: 'admin@local.dev', role: 'admin' },
      { email: 'admin2@local.dev', role: 'admin' }
    ]) {
      const addRes = await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/members`,
        headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
        payload: entry
      });
      expect(addRes.statusCode).toBe(201);
    }

    // Viewer can read projects & members, cannot create project, add members, or inspect audit events
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/workspaces/${wsId}/projects`,
          headers: { cookie: viewerAuth.cookie }
        })
      ).statusCode
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/workspaces/${wsId}/members`,
          headers: { cookie: viewerAuth.cookie }
        })
      ).statusCode
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/workspaces/${wsId}/projects`,
          headers: { cookie: viewerAuth.cookie, 'x-csrf-token': viewerAuth.csrfToken },
          payload: { name: 'Viewer Blocked' }
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/workspaces/${wsId}/members`,
          headers: { cookie: viewerAuth.cookie, 'x-csrf-token': viewerAuth.csrfToken },
          payload: { email: 'outsider@local.dev', role: 'viewer' }
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/workspaces/${wsId}/audit-events`,
          headers: { cookie: viewerAuth.cookie }
        })
      ).statusCode
    ).toBe(403);

    // Member can create project, cannot manage members or read audit events
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/workspaces/${wsId}/projects`,
          headers: { cookie: memberAuth.cookie, 'x-csrf-token': memberAuth.csrfToken },
          payload: { name: 'Member Project' }
        })
      ).statusCode
    ).toBe(201);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/workspaces/${wsId}/members`,
          headers: { cookie: memberAuth.cookie, 'x-csrf-token': memberAuth.csrfToken },
          payload: { email: 'outsider@local.dev', role: 'viewer' }
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/workspaces/${wsId}/audit-events`,
          headers: { cookie: memberAuth.cookie }
        })
      ).statusCode
    ).toBe(403);

    // Admin can update member role, revoke viewer, and view audit events
    const promoteViewer = await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsId}/members/${viewerId}`,
      headers: { cookie: adminAuth.cookie, 'x-csrf-token': adminAuth.csrfToken },
      payload: { role: 'member' }
    });
    expect(promoteViewer.statusCode).toBe(200);
    expect(promoteViewer.json().role).toBe('member');

    // Admin cannot modify or revoke workspace owner (409) or another admin (403)
    const adminEditOwner = await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsId}/members/${ownerId}`,
      headers: { cookie: adminAuth.cookie, 'x-csrf-token': adminAuth.csrfToken },
      payload: { role: 'viewer' }
    });
    expect(adminEditOwner.statusCode).toBe(409);

    const adminRevokeOwner = await app.inject({
      method: 'DELETE',
      url: `/api/v1/workspaces/${wsId}/members/${ownerId}`,
      headers: { cookie: adminAuth.cookie, 'x-csrf-token': adminAuth.csrfToken }
    });
    expect(adminRevokeOwner.statusCode).toBe(409);

    const adminEditAdmin2 = await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsId}/members/${admin2Id}`,
      headers: { cookie: adminAuth.cookie, 'x-csrf-token': adminAuth.csrfToken },
      payload: { role: 'viewer' }
    });
    expect(adminEditAdmin2.statusCode).toBe(403);

    // Admin revokes member; revoked member immediately loses access (404)
    const revokeMember = await app.inject({
      method: 'DELETE',
      url: `/api/v1/workspaces/${wsId}/members/${memberId}`,
      headers: { cookie: adminAuth.cookie, 'x-csrf-token': adminAuth.csrfToken }
    });
    expect(revokeMember.statusCode).toBe(200);

    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/workspaces/${wsId}/projects`,
          headers: { cookie: memberAuth.cookie }
        })
      ).statusCode
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/workspaces/${wsId}/members`,
          headers: { cookie: memberAuth.cookie }
        })
      ).statusCode
    ).toBe(404);

    // Outsider receives 404 across member/audit endpoints (zero existence leak)
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/workspaces/${wsId}/members`,
          headers: { cookie: outsiderAuth.cookie }
        })
      ).statusCode
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/workspaces/${wsId}/audit-events`,
          headers: { cookie: outsiderAuth.cookie }
        })
      ).statusCode
    ).toBe(404);

    // Audit events visible to admin include membership actions
    const auditRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/audit-events`,
      headers: { cookie: adminAuth.cookie }
    });
    expect(auditRes.statusCode).toBe(200);
    const actions = auditRes
      .json<{ events: Array<{ action: string }> }>()
      .events.map((e) => e.action);
    expect(actions).toContain('workspace.member.added');
    expect(actions).toContain('workspace.member.role_updated');
    expect(actions).toContain('workspace.member.revoked');
    expect(actions).toContain('project.created');
    expect(adminId).toBeTruthy();
  });

  it('rejects expired sessions, disabled accounts, cross-user session revokes, and supports owner bootstrap & password reset', async () => {
    const boot = await bootstrapLocalOwner(dbContext.db, {
      email: 'owner@local.dev',
      displayName: 'Local Owner',
      password: 'initial-strong-password',
      nodeEnv: 'test'
    });
    expect(boot.createdUser).toBe(true);

    // Production password policy check
    await expect(
      bootstrapLocalOwner(dbContext.db, {
        email: 'prod@local.dev',
        displayName: 'Prod',
        password: 'local-dev-change-me',
        nodeEnv: 'production'
      })
    ).rejects.toThrow();

    const otherUserId = await seedUser('other@local.dev', 'other-pass-123', 'Other');
    const s1 = await loginAs('owner@local.dev', 'initial-strong-password');
    const s2 = await loginAs('owner@local.dev', 'initial-strong-password');
    const otherSession = await loginAs('other@local.dev', 'other-pass-123');

    // List active sessions for owner (2 sessions)
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/sessions',
      headers: { cookie: s1.cookie }
    });
    expect(listRes.statusCode).toBe(200);
    const sessions = listRes.json<{ sessions: Array<{ id: string; current: boolean }> }>().sessions;
    expect(sessions.length).toBe(2);
    expect(sessions.filter((s) => s.current).length).toBe(1);

    const nonCurrentSession = sessions.find((s) => !s.current)!;

    // Other user cannot revoke owner's session (404)
    const otherRevokeAttempt = await app.inject({
      method: 'DELETE',
      url: `/api/v1/auth/sessions/${nonCurrentSession.id}`,
      headers: { cookie: otherSession.cookie, 'x-csrf-token': otherSession.csrfToken }
    });
    expect(otherRevokeAttempt.statusCode).toBe(404);
    expect(otherUserId).toBeTruthy();

    // Owner revokes second session
    const revokeOwnOther = await app.inject({
      method: 'DELETE',
      url: `/api/v1/auth/sessions/${nonCurrentSession.id}`,
      headers: { cookie: s1.cookie, 'x-csrf-token': s1.csrfToken }
    });
    expect(revokeOwnOther.statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/me',
          headers: { cookie: s2.cookie }
        })
      ).statusCode
    ).toBe(401);

    // Backdating expires_at invalidates session s1
    const remaining = await dbContext.db
      .select()
      .from(userSessions)
      .where(eq(userSessions.userId, boot.userId));
    for (const row of remaining) {
      await dbContext.db
        .update(userSessions)
        .set({ expiresAt: new Date(Date.now() - 60_000) })
        .where(eq(userSessions.id, row.id));
    }
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/me',
          headers: { cookie: s1.cookie }
        })
      ).statusCode
    ).toBe(401);

    // Fresh login then disable user -> active cookie immediately rejected
    const s3 = await loginAs('owner@local.dev', 'initial-strong-password');
    await dbContext.db.update(users).set({ status: 'disabled' }).where(eq(users.id, boot.userId));
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/me',
          headers: { cookie: s3.cookie }
        })
      ).statusCode
    ).toBe(401);

    // Password reset reactivates account, revokes old sessions, and allows login with new password
    const resetRes = await resetLocalUserPassword(dbContext.db, {
      email: 'owner@local.dev',
      newPassword: 'rotated-strong-password',
      nodeEnv: 'test'
    });
    expect(resetRes.revokedSessions).toBeGreaterThanOrEqual(1);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/me',
          headers: { cookie: s3.cookie }
        })
      ).statusCode
    ).toBe(401);

    const s4 = await loginAs('owner@local.dev', 'rotated-strong-password');
    const revokeAllRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/sessions/revoke-all',
      headers: { cookie: s4.cookie, 'x-csrf-token': s4.csrfToken }
    });
    expect(revokeAllRes.statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/me',
          headers: { cookie: s4.cookie }
        })
      ).statusCode
    ).toBe(401);
  });

  it('reports setup-status and allows first-owner bootstrap once on an empty node', async () => {
    const preStatus = await app.inject({
      method: 'GET',
      url: '/api/v1/system/setup-status'
    });
    expect(preStatus.statusCode).toBe(200);
    expect(preStatus.json<{ needs_setup: boolean }>().needs_setup).toBe(true);

    const bootRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/bootstrap-first-owner',
      payload: {
        email: 'first-owner@local.dev',
        display_name: 'First Operator',
        password: 'strong-first-password-123',
        workspace_name: 'Bio Lab'
      }
    });
    expect(bootRes.statusCode).toBe(201);
    const cookie = extractCookieValue(bootRes.headers['set-cookie']);

    const postStatus = await app.inject({
      method: 'GET',
      url: '/api/v1/system/setup-status'
    });
    expect(postStatus.statusCode).toBe(200);
    expect(postStatus.json<{ needs_setup: boolean }>().needs_setup).toBe(false);

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/status',
      headers: { cookie }
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json<{ authenticated: boolean; user: { email: string } }>().authenticated).toBe(
      true
    );

    const secondBoot = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/bootstrap-first-owner',
      payload: {
        email: 'attacker@local.dev',
        display_name: 'Attacker',
        password: 'attacker-password-123'
      }
    });
    expect(secondBoot.statusCode).toBe(409);
    expect(secondBoot.json<{ error: { code: string } }>().error.code).toBe('ALREADY_BOOTSTRAPPED');
  });
});
