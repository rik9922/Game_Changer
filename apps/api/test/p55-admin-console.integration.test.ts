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
import { memberships, users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';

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
    sessionSecret: 'test-only-p55-admin-console-secret-0123456789',
    minFreeDiskMb: 1,
    logLevel: 'silent',
    nodeName: 'p55-admin-node',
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
  wsName: string,
  projectName: string
): Promise<{ workspaceId: string; projectId: string }> {
  const wsRes = await targetApp.inject({
    method: 'POST',
    url: '/api/v1/workspaces',
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: { name: wsName }
  });
  expect(wsRes.statusCode).toBe(201);
  const workspaceId = wsRes.json<{ id: string }>().id;

  const projRes = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/workspaces/${workspaceId}/projects`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: { name: projectName }
  });
  expect(projRes.statusCode).toBe(201);
  const projectId = projRes.json<{ id: string }>().id;

  return { workspaceId, projectId };
}

beforeAll(async () => {
  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p55-'));
  const config = makeTestConfig(tempVarRoot);
  dbContext = createDb(TEST_DB_URL);
  await runMigrations(dbContext.pool, config.migrationsDir);

  mediaStorage = new LocalFilesystemMediaStorage(tempVarRoot);
  await mediaStorage.ensureLayout();
});

beforeEach(async () => {
  await dbContext.pool.query(
    'TRUNCATE TABLE live_session_snapshots, live_session_events, live_sessions, analysis_jobs, media_retention_events, media_retention_holds, media_verification_jobs, training_jobs, device_sessions, pairing_sessions, devices, media_derivatives, upload_chunks, upload_sessions, media_assets, capture_sessions, audit_events, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
  );
  await dbContext.pool.query(
    'UPDATE runtime_resource_slots SET owner_job_id = NULL, owner_job_kind = NULL, worker_id = NULL, lease_token = NULL, acquired_at = NULL, heartbeat_at = NULL, lease_expires_at = NULL'
  );
});

afterAll(async () => {
  await dbContext.pool.end();
  await fs.rm(tempVarRoot, { recursive: true, force: true });
});

describe('Phase 14 Admin Console RBAC, Scope Isolation & Live Session Termination (P55)', () => {
  it('enforces owner/admin RBAC, strict workspace boundary isolation, and live session termination', async () => {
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
      await seedUser('owner-a@local.dev', 'pass-admin-123', 'Owner Alpha');
      const memberId = await seedUser('member-a@local.dev', 'pass-member-123', 'Member Alpha');
      const viewerId = await seedUser('viewer-a@local.dev', 'pass-viewer-123', 'Viewer Alpha');
      await seedUser('owner-b@local.dev', 'pass-beta-123', 'Owner Beta');

      const ownerAAuth = await loginAs(app, 'owner-a@local.dev', 'pass-admin-123');
      const memberAuth = await loginAs(app, 'member-a@local.dev', 'pass-member-123');
      const viewerAuth = await loginAs(app, 'viewer-a@local.dev', 'pass-viewer-123');
      const ownerBAuth = await loginAs(app, 'owner-b@local.dev', 'pass-beta-123');

      const wsA = await createWsProject(app, ownerAAuth, 'Workspace Alpha', 'Project Alpha');
      const wsB = await createWsProject(app, ownerBAuth, 'Workspace Beta', 'Project Beta');

      await dbContext.db.insert(memberships).values([
        { workspaceId: wsA.workspaceId, userId: memberId, role: 'member', status: 'active' },
        { workspaceId: wsA.workspaceId, userId: viewerId, role: 'viewer', status: 'active' }
      ]);

      // Pair a device in Workspace Beta and create/start a live session in Workspace Alpha + Beta
      const sesARes = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${wsA.projectId}/live-sessions`,
        headers: { cookie: ownerAAuth.cookie, 'x-csrf-token': ownerAAuth.csrfToken },
        payload: { task_pack_id: 'particle-inspection', source_label: 'Alpha Bench Cam' }
      });
      expect(sesARes.statusCode).toBe(201);
      const sesAId = sesARes.json<{ id: string }>().id;

      const startARes = await app.inject({
        method: 'POST',
        url: `/api/v1/live-sessions/${sesAId}/start`,
        headers: { cookie: ownerAAuth.cookie, 'x-csrf-token': ownerAAuth.csrfToken }
      });
      expect(startARes.statusCode).toBe(200);

      const sesBRes = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${wsB.projectId}/live-sessions`,
        headers: { cookie: ownerBAuth.cookie, 'x-csrf-token': ownerBAuth.csrfToken },
        payload: { task_pack_id: 'baseline-inspection', source_label: 'Beta Bench Cam' }
      });
      expect(sesBRes.statusCode).toBe(201);
      const sesBId = sesBRes.json<{ id: string }>().id;

      // Pair a device in Workspace Beta so Workspace Alpha admin cannot see it
      const pairBRes = await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsB.workspaceId}/pairing-sessions`,
        headers: { cookie: ownerBAuth.cookie, 'x-csrf-token': ownerBAuth.csrfToken },
        payload: { project_id: wsB.projectId }
      });
      expect(pairBRes.statusCode).toBe(201);
      const pairTokenB = pairBRes.json<{ pairing_token: string }>().pairing_token;
      const exchB = await app.inject({
        method: 'POST',
        url: '/api/v1/device-pairing/exchange',
        payload: {
          pairing_token: pairTokenB,
          device_label: 'Beta Private Phone',
          platform: 'iOS',
          browser: 'Safari'
        }
      });
      expect(exchB.statusCode).toBe(201);

      // 1) Member and Viewer are strictly blocked (403 FORBIDDEN) on all /api/v1/admin/* endpoints
      const readEndpoints = [
        '/api/v1/admin/overview',
        '/api/v1/admin/workspaces',
        '/api/v1/admin/users',
        '/api/v1/admin/live-sessions',
        '/api/v1/admin/jobs',
        '/api/v1/admin/devices',
        '/api/v1/admin/audit'
      ];
      for (const actorAuth of [memberAuth, viewerAuth]) {
        for (const ep of readEndpoints) {
          const denied = await app.inject({
            method: 'GET',
            url: ep,
            headers: { cookie: actorAuth.cookie }
          });
          expect(denied.statusCode, `Expected 403 for ${ep}`).toBe(403);
        }
        const deniedPost = await app.inject({
          method: 'POST',
          url: `/api/v1/admin/live-sessions/${sesAId}/terminate`,
          headers: { cookie: actorAuth.cookie, 'x-csrf-token': actorAuth.csrfToken }
        });
        expect(deniedPost.statusCode).toBe(403);
        const deniedGov = await app.inject({
          method: 'GET',
          url: '/api/v1/admin/governance-status',
          headers: { cookie: actorAuth.cookie }
        });
        expect(deniedGov.statusCode).toBe(403);
      }

      // 2) Owner Alpha sees only Workspace Alpha data (zero leakage from Workspace Beta)
      const ovRes = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/overview',
        headers: { cookie: ownerAAuth.cookie }
      });
      expect(ovRes.statusCode).toBe(200);
      const overview = ovRes.json<{
        authorized_workspace_ids: string[];
        counts: { workspaces: number; active_live_sessions: number; users: number };
        resource_slots: Array<{ owner_job_id: string | null }>;
      }>();
      expect(overview.authorized_workspace_ids).toEqual([wsA.workspaceId]);
      expect(overview.counts.workspaces).toBe(1);
      expect(overview.counts.active_live_sessions).toBe(1);
      expect(overview.counts.users).toBe(3);
      expect(overview.resource_slots.some((s) => s.owner_job_id === sesAId)).toBe(true);

      const wsListRes = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/workspaces',
        headers: { cookie: ownerAAuth.cookie }
      });
      expect(wsListRes.statusCode).toBe(200);
      expect(
        wsListRes.json<{ workspaces: Array<{ id: string }> }>().workspaces.map((w) => w.id)
      ).toEqual([wsA.workspaceId]);

      const usersRes = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/users',
        headers: { cookie: ownerAAuth.cookie }
      });
      expect(usersRes.statusCode).toBe(200);
      const userEmails = usersRes
        .json<{ users: Array<{ email: string }> }>()
        .users.map((u) => u.email);
      expect(userEmails).toContain('owner-a@local.dev');
      expect(userEmails).not.toContain('owner-b@local.dev');

      const liveListRes = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/live-sessions',
        headers: { cookie: ownerAAuth.cookie }
      });
      expect(liveListRes.statusCode).toBe(200);
      expect(
        liveListRes.json<{ sessions: Array<{ id: string }> }>().sessions.map((s) => s.id)
      ).toEqual([sesAId]);

      const devListRes = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/devices',
        headers: { cookie: ownerAAuth.cookie }
      });
      expect(devListRes.statusCode).toBe(200);
      expect(devListRes.json<{ devices: Array<{ id: string }> }>().devices).toHaveLength(0);

      // Cross-workspace audit filter and live termination rejected
      const crossAudit = await app.inject({
        method: 'GET',
        url: `/api/v1/admin/audit?workspace_id=${wsB.workspaceId}`,
        headers: { cookie: ownerAAuth.cookie }
      });
      expect(crossAudit.statusCode).toBe(403);

      const crossTerminate = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/live-sessions/${sesBId}/terminate`,
        headers: { cookie: ownerAAuth.cookie, 'x-csrf-token': ownerAAuth.csrfToken }
      });
      expect(crossTerminate.statusCode).toBe(404);

      // 3) Owner Alpha terminates Session A -> releases slot & records admin.live_session.terminated
      const termRes = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/live-sessions/${sesAId}/terminate`,
        headers: { cookie: ownerAAuth.cookie, 'x-csrf-token': ownerAAuth.csrfToken }
      });
      expect(termRes.statusCode).toBe(200);
      expect(termRes.json<{ session: { status: string } }>().session.status).toBe('completed');

      const ovAfterRes = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/overview',
        headers: { cookie: ownerAAuth.cookie }
      });
      const ovAfter = ovAfterRes.json<{
        counts: { active_live_sessions: number };
        resource_slots: Array<{ owner_job_id: string | null }>;
      }>();
      expect(ovAfter.counts.active_live_sessions).toBe(0);
      expect(ovAfter.resource_slots.every((s) => s.owner_job_id === null)).toBe(true);

      const auditAfterRes = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/audit?action=admin.live_session.terminated',
        headers: { cookie: ownerAAuth.cookie }
      });
      expect(auditAfterRes.statusCode).toBe(200);
      const auditEventsList = auditAfterRes.json<{ events: Array<{ resource_id: string }> }>()
        .events;
      expect(auditEventsList.some((e) => e.resource_id === sesAId)).toBe(true);

      // 4) P72 live governance, Task Packs & SBOM supply-chain diagnostics
      const govRes = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/governance-status',
        headers: { cookie: ownerAAuth.cookie }
      });
      expect(govRes.statusCode).toBe(200);
      const gov = govRes.json<{
        migrations_applied_count: number;
        task_pack_count: number;
        task_pack_manifest_count: number;
        sbom_present: boolean;
        sbom_component_count: number;
        sbom_restricted_count: number;
        p63_b_status: string;
        task_packs: Array<{ id: string; versions: string[] }>;
      }>();
      expect(gov.migrations_applied_count).toBe(23);
      expect(gov.task_pack_count).toBe(6);
      expect(gov.task_pack_manifest_count).toBe(8);
      expect(gov.sbom_present).toBe(true);
      expect(gov.sbom_component_count).toBe(347);
      expect(gov.sbom_restricted_count).toBe(0);
      expect(gov.p63_b_status).toBe('BLOCKED_BY_EXTERNAL_INPUT');
      expect(
        gov.task_packs.find((t) => t.id === 'microscopy-materials-morphology')?.versions
      ).toEqual(['0.1.0', '0.2.0']);
    } finally {
      await app.close();
    }
  });
});
