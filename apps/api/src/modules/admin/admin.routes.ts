import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  AdminAuditListResponseSchema,
  AdminDeviceListResponseSchema,
  AdminGovernanceStatusResponseSchema,
  AdminJobListResponseSchema,
  AdminLiveSessionListResponseSchema,
  AdminOverviewResponseSchema,
  AdminTerminateLiveSessionResponseSchema,
  AdminUserListResponseSchema,
  AdminWorkspaceListResponseSchema,
  ErrorEnvelopeSchema
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import { findRepoRoot } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  analysisJobs,
  auditEvents,
  devices,
  liveSessions,
  mediaAssets,
  memberships,
  projects,
  runtimeResourceSlots,
  users,
  workspaces
} from '../../db/schema.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import { type LiveSessionsService, serializeLiveSession } from '../live/live-sessions.service.js';

function normalizeRole(role: string): string {
  return role.trim().toLowerCase();
}

export interface AdminRoutesOptions {
  db: AppDb;
  requireAuth: (request: FastifyRequest) => Promise<void>;
  liveSessionsService: LiveSessionsService;
}

const ACTIVE_JOB_STATES = new Set(['queued', 'leased', 'running', 'retry_wait']);
const ACTIVE_LIVE_STATES = new Set([
  'starting',
  'running',
  'paused',
  'reconnecting',
  'degraded',
  'stopping'
]);
const TERMINAL_LIVE_STATES = new Set(['completed', 'failed', 'cancelled', 'expired']);

interface AuthorizedWorkspaceMembership {
  workspaceId: string;
  role: string;
}

async function resolveAuthorizedAdminWorkspaces(
  db: AppDb,
  userId: string
): Promise<AuthorizedWorkspaceMembership[]> {
  const rows = await db
    .select({
      workspaceId: memberships.workspaceId,
      role: memberships.role
    })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.status, 'active')));

  const authorized = rows
    .map((r) => ({ workspaceId: r.workspaceId, role: normalizeRole(r.role) }))
    .filter((r) => r.role === 'owner' || r.role === 'admin');

  if (authorized.length === 0) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Owner or admin workspace role required for admin console'
    );
  }
  return authorized;
}

export const adminRoutes: FastifyPluginAsync<AdminRoutesOptions> = async (fastify, opts) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.get(
    '/api/v1/admin/overview',
    {
      preHandler: opts.requireAuth,
      schema: {
        response: {
          200: AdminOverviewResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const authorized = await resolveAuthorizedAdminWorkspaces(opts.db, auth.user.id);
      const wsIds = authorized.map((w) => w.workspaceId);
      const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

      const [
        projectRows,
        memberRows,
        deviceRows,
        assetRows,
        jobRows,
        liveRows,
        auditCountRows,
        slotRows
      ] = await Promise.all([
        opts.db
          .select({ id: projects.id })
          .from(projects)
          .where(inArray(projects.workspaceId, wsIds)),
        opts.db
          .select({ userId: memberships.userId })
          .from(memberships)
          .where(and(inArray(memberships.workspaceId, wsIds), eq(memberships.status, 'active'))),
        opts.db
          .select({ id: devices.id, status: devices.status })
          .from(devices)
          .where(inArray(devices.workspaceId, wsIds)),
        opts.db
          .select({ count: sql<number>`count(*)::int` })
          .from(mediaAssets)
          .where(inArray(mediaAssets.workspaceId, wsIds)),
        opts.db
          .select({ state: analysisJobs.state })
          .from(analysisJobs)
          .where(inArray(analysisJobs.workspaceId, wsIds)),
        opts.db
          .select({ status: liveSessions.status })
          .from(liveSessions)
          .where(inArray(liveSessions.workspaceId, wsIds)),
        opts.db
          .select({ count: sql<number>`count(*)::int` })
          .from(auditEvents)
          .where(
            and(inArray(auditEvents.workspaceId, wsIds), gte(auditEvents.createdAt, since24h))
          ),
        opts.db.select().from(runtimeResourceSlots)
      ]);

      const distinctUserIds = new Set(memberRows.map((m) => m.userId));
      const activeJobsCount = jobRows.filter((j) => ACTIVE_JOB_STATES.has(j.state)).length;
      const activeLiveCount = liveRows.filter((l) => ACTIVE_LIVE_STATES.has(l.status)).length;

      return {
        authorized_workspace_ids: wsIds,
        counts: {
          workspaces: wsIds.length,
          projects: projectRows.length,
          users: distinctUserIds.size,
          active_devices: deviceRows.filter((d) => d.status === 'active').length,
          media_assets: assetRows[0]?.count ?? 0,
          active_jobs: activeJobsCount,
          active_live_sessions: activeLiveCount,
          total_live_sessions: liveRows.length,
          audit_events_24h: auditCountRows[0]?.count ?? 0
        },
        resource_slots: slotRows.map((slot) => ({
          slot_key: slot.slotKey,
          owner_job_id: slot.ownerJobId ?? null,
          owner_job_kind: slot.ownerJobKind ?? null,
          lease_expires_at: slot.leaseExpiresAt ? slot.leaseExpiresAt.toISOString() : null
        })),
        policy: {
          require_signed_model_deployments: process.env.REQUIRE_SIGNED_MODEL_DEPLOYMENTS === 'true',
          max_concurrent_heavy_jobs: 1
        },
        generated_at: new Date().toISOString()
      };
    }
  );

  app.get(
    '/api/v1/admin/workspaces',
    {
      preHandler: opts.requireAuth,
      schema: {
        response: {
          200: AdminWorkspaceListResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const authorized = await resolveAuthorizedAdminWorkspaces(opts.db, auth.user.id);
      const wsIds = authorized.map((w) => w.workspaceId);
      const roleMap = new Map(authorized.map((w) => [w.workspaceId, w.role]));

      const [wsRows, memberRows, projectRows, deviceRows, assetRows] = await Promise.all([
        opts.db
          .select()
          .from(workspaces)
          .where(inArray(workspaces.id, wsIds))
          .orderBy(desc(workspaces.createdAt)),
        opts.db
          .select({ workspaceId: memberships.workspaceId })
          .from(memberships)
          .where(and(inArray(memberships.workspaceId, wsIds), eq(memberships.status, 'active'))),
        opts.db
          .select({ workspaceId: projects.workspaceId })
          .from(projects)
          .where(inArray(projects.workspaceId, wsIds)),
        opts.db
          .select({ workspaceId: devices.workspaceId })
          .from(devices)
          .where(inArray(devices.workspaceId, wsIds)),
        opts.db
          .select({ workspaceId: mediaAssets.workspaceId })
          .from(mediaAssets)
          .where(inArray(mediaAssets.workspaceId, wsIds))
      ]);

      const countByWs = (list: Array<{ workspaceId: string }>) => {
        const map = new Map<string, number>();
        for (const row of list) {
          map.set(row.workspaceId, (map.get(row.workspaceId) ?? 0) + 1);
        }
        return map;
      };

      const memberCounts = countByWs(memberRows);
      const projectCounts = countByWs(projectRows);
      const deviceCounts = countByWs(deviceRows);
      const assetCounts = countByWs(assetRows);

      return {
        workspaces: wsRows.map((ws) => ({
          id: ws.id,
          name: ws.name,
          role: roleMap.get(ws.id) ?? 'admin',
          member_count: memberCounts.get(ws.id) ?? 0,
          project_count: projectCounts.get(ws.id) ?? 0,
          device_count: deviceCounts.get(ws.id) ?? 0,
          asset_count: assetCounts.get(ws.id) ?? 0,
          created_at: ws.createdAt.toISOString()
        }))
      };
    }
  );

  app.get(
    '/api/v1/admin/users',
    {
      preHandler: opts.requireAuth,
      schema: {
        response: {
          200: AdminUserListResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const authorized = await resolveAuthorizedAdminWorkspaces(opts.db, auth.user.id);
      const wsIds = authorized.map((w) => w.workspaceId);

      const rows = await opts.db
        .select({
          userId: users.id,
          email: users.email,
          displayName: users.displayName,
          userCreatedAt: users.createdAt,
          workspaceId: memberships.workspaceId,
          workspaceName: workspaces.name,
          role: memberships.role,
          status: memberships.status
        })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
        .where(inArray(memberships.workspaceId, wsIds))
        .orderBy(desc(users.createdAt));

      const byUser = new Map<
        string,
        {
          id: string;
          email: string;
          display_name: string;
          created_at: string;
          workspaces: Array<{
            workspace_id: string;
            workspace_name: string;
            role: string;
            status: string;
          }>;
        }
      >();

      for (const r of rows) {
        let entry = byUser.get(r.userId);
        if (!entry) {
          entry = {
            id: r.userId,
            email: r.email,
            display_name: r.displayName,
            created_at: r.userCreatedAt.toISOString(),
            workspaces: []
          };
          byUser.set(r.userId, entry);
        }
        entry.workspaces.push({
          workspace_id: r.workspaceId,
          workspace_name: r.workspaceName,
          role: normalizeRole(r.role),
          status: r.status
        });
      }

      return { users: Array.from(byUser.values()) };
    }
  );

  app.get(
    '/api/v1/admin/live-sessions',
    {
      preHandler: opts.requireAuth,
      schema: {
        querystring: Type.Object({
          status: Type.Optional(Type.String({ maxLength: 60 }))
        }),
        response: {
          200: AdminLiveSessionListResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const authorized = await resolveAuthorizedAdminWorkspaces(opts.db, auth.user.id);
      const wsIds = authorized.map((w) => w.workspaceId);

      const conditions = [inArray(liveSessions.workspaceId, wsIds)];
      if (request.query.status?.trim()) {
        conditions.push(eq(liveSessions.status, request.query.status.trim()));
      }

      const rows = await opts.db
        .select()
        .from(liveSessions)
        .where(and(...conditions))
        .orderBy(desc(liveSessions.createdAt))
        .limit(100);

      return { sessions: rows.map(serializeLiveSession) };
    }
  );

  app.post(
    '/api/v1/admin/live-sessions/:sessionId/terminate',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ sessionId: Type.String({ minLength: 1 }) }),
        response: {
          200: AdminTerminateLiveSessionResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const authorized = await resolveAuthorizedAdminWorkspaces(opts.db, auth.user.id);
      const wsIds = authorized.map((w) => w.workspaceId);

      const existing = await opts.db
        .select()
        .from(liveSessions)
        .where(
          and(
            eq(liveSessions.id, request.params.sessionId),
            inArray(liveSessions.workspaceId, wsIds)
          )
        )
        .limit(1);

      const target = existing[0];
      if (!target) {
        throw new AppError(404, 'NOT_FOUND', 'Live session not found in authorized workspaces');
      }

      const finalSession = TERMINAL_LIVE_STATES.has(target.status)
        ? serializeLiveSession(target)
        : await opts.liveSessionsService.stopSession(target.id, {
            kind: 'user',
            userId: auth.user.id
          });

      await opts.db.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: target.workspaceId,
        actorUserId: auth.user.id,
        action: 'admin.live_session.terminated',
        resourceType: 'live_session',
        resourceId: target.id,
        detailsJson: {
          previous_status: target.status,
          final_status: finalSession.status
        }
      });

      return {
        session: finalSession,
        terminated_by_user_id: auth.user.id
      };
    }
  );

  app.get(
    '/api/v1/admin/jobs',
    {
      preHandler: opts.requireAuth,
      schema: {
        querystring: Type.Object({
          state: Type.Optional(Type.String({ maxLength: 60 })),
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 }))
        }),
        response: {
          200: AdminJobListResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const authorized = await resolveAuthorizedAdminWorkspaces(opts.db, auth.user.id);
      const wsIds = authorized.map((w) => w.workspaceId);

      const conditions = [inArray(analysisJobs.workspaceId, wsIds)];
      if (request.query.state?.trim()) {
        conditions.push(eq(analysisJobs.state, request.query.state.trim()));
      }

      const rows = await opts.db
        .select()
        .from(analysisJobs)
        .where(and(...conditions))
        .orderBy(desc(analysisJobs.createdAt))
        .limit(request.query.limit ?? 100);

      return {
        jobs: rows.map((j) => ({
          id: j.id,
          workspace_id: j.workspaceId,
          project_id: j.projectId,
          task_pack_id: j.taskPackId,
          task_pack_version: j.taskPackVersion,
          state: j.state,
          progress_percent: j.progressPercent,
          created_at: j.createdAt.toISOString(),
          updated_at: (j.finishedAt ?? j.heartbeatAt ?? j.startedAt ?? j.createdAt).toISOString()
        }))
      };
    }
  );

  app.get(
    '/api/v1/admin/devices',
    {
      preHandler: opts.requireAuth,
      schema: {
        response: {
          200: AdminDeviceListResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const authorized = await resolveAuthorizedAdminWorkspaces(opts.db, auth.user.id);
      const wsIds = authorized.map((w) => w.workspaceId);

      const rows = await opts.db
        .select()
        .from(devices)
        .where(inArray(devices.workspaceId, wsIds))
        .orderBy(desc(devices.lastSeenAt));

      return {
        devices: rows.map((d) => ({
          id: d.id,
          workspace_id: d.workspaceId,
          label: d.label,
          status: d.status,
          platform: d.platform,
          browser: d.browser,
          last_seen_at: d.lastSeenAt ? d.lastSeenAt.toISOString() : null,
          revoked_at: d.revokedAt ? d.revokedAt.toISOString() : null
        }))
      };
    }
  );

  app.get(
    '/api/v1/admin/audit',
    {
      preHandler: opts.requireAuth,
      schema: {
        querystring: Type.Object({
          workspace_id: Type.Optional(Type.String({ minLength: 1 })),
          action: Type.Optional(Type.String({ maxLength: 120 })),
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 }))
        }),
        response: {
          200: AdminAuditListResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const authorized = await resolveAuthorizedAdminWorkspaces(opts.db, auth.user.id);
      const wsIds = authorized.map((w) => w.workspaceId);

      if (request.query.workspace_id && !wsIds.includes(request.query.workspace_id)) {
        throw new AppError(403, 'FORBIDDEN', 'Workspace is not within authorized admin scope');
      }

      const targetWsIds = request.query.workspace_id ? [request.query.workspace_id] : wsIds;
      const conditions = [inArray(auditEvents.workspaceId, targetWsIds)];
      if (request.query.action?.trim()) {
        conditions.push(eq(auditEvents.action, request.query.action.trim()));
      }

      const rows = await opts.db
        .select()
        .from(auditEvents)
        .where(and(...conditions))
        .orderBy(desc(auditEvents.createdAt))
        .limit(request.query.limit ?? 100);

      return {
        events: rows.map((e) => ({
          id: e.id,
          workspace_id: e.workspaceId ?? null,
          actor_user_id: e.actorUserId ?? null,
          action: e.action,
          resource_type: e.resourceType,
          resource_id: e.resourceId,
          details: e.detailsJson,
          created_at: e.createdAt.toISOString()
        }))
      };
    }
  );

  app.get(
    '/api/v1/admin/governance-status',
    {
      preHandler: opts.requireAuth,
      schema: {
        response: {
          200: AdminGovernanceStatusResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      await resolveAuthorizedAdminWorkspaces(opts.db, auth.user.id);

      const repoRoot = findRepoRoot();
      const restrictedRe =
        /\b(GPL(-?[23](\.\d+)?)?|GPLv[23]|AGPL|NC|NON[- ]?COMMERCIAL|PROPRIETARY)\b/i;

      // Live SQL migration count
      let migrationsAppliedCount = 0;
      try {
        const migRes = await opts.db.execute(
          sql`SELECT count(*)::int AS cnt FROM schema_migrations`
        );
        const firstRow = migRes.rows[0] as { cnt?: number | string } | undefined;
        migrationsAppliedCount = Number(firstRow?.cnt ?? 0);
      } catch {
        migrationsAppliedCount = 0;
      }

      // Live Task Pack manifests (top-level + nested versions/)
      const packsDir = path.join(repoRoot, 'task-packs');
      const byPack = new Map<
        string,
        { versions: Set<string>; adapters: Set<string>; licences: Set<string>; restricted: boolean }
      >();
      let manifestCount = 0;
      try {
        const dirs = (await fs.readdir(packsDir)).sort();
        for (const dir of dirs) {
          const candidatePaths = [path.join(packsDir, dir, 'pack.json')];
          const versionsDir = path.join(packsDir, dir, 'versions');
          try {
            const verEntries = (await fs.readdir(versionsDir)).sort();
            for (const vDir of verEntries) {
              candidatePaths.push(path.join(versionsDir, vDir, 'pack.json'));
            }
          } catch {
            // No nested versions directory
          }
          for (const mp of candidatePaths) {
            try {
              const raw = JSON.parse(await fs.readFile(mp, 'utf8')) as {
                id?: string;
                version?: string;
                execution?: { adapter?: string };
                licence?: { pack?: string };
              };
              if (!raw.id || !raw.version) continue;
              manifestCount += 1;
              const entry = byPack.get(raw.id) ?? {
                versions: new Set<string>(),
                adapters: new Set<string>(),
                licences: new Set<string>(),
                restricted: false
              };
              entry.versions.add(raw.version);
              if (raw.execution?.adapter) entry.adapters.add(raw.execution.adapter);
              const lic = raw.licence?.pack ?? 'UNKNOWN';
              entry.licences.add(lic);
              if (restrictedRe.test(lic)) entry.restricted = true;
              byPack.set(raw.id, entry);
            } catch {
              // Skip missing or unreadable manifest path
            }
          }
        }
      } catch {
        // task-packs directory unavailable
      }

      // Live CycloneDX SBOM metadata
      let sbomPresent = false;
      let sbomAppVersion: string | null = null;
      let sbomSpecVersion: string | null = null;
      let sbomComponentCount = 0;
      let sbomRestrictedCount = 0;
      try {
        const sbom = JSON.parse(
          await fs.readFile(path.join(repoRoot, 'docs', 'release', 'SBOM.cdx.json'), 'utf8')
        ) as {
          specVersion?: string;
          metadata?: { component?: { version?: string } };
          components?: Array<{ licenses?: Array<{ license?: { name?: string } }> }>;
        };
        sbomPresent = true;
        sbomAppVersion = sbom.metadata?.component?.version ?? null;
        sbomSpecVersion = sbom.specVersion ?? null;
        const comps = Array.isArray(sbom.components) ? sbom.components : [];
        sbomComponentCount = comps.length;
        for (const c of comps) {
          for (const l of c.licenses ?? []) {
            if (l.license?.name && restrictedRe.test(l.license.name)) {
              sbomRestrictedCount += 1;
            }
          }
        }
      } catch {
        sbomPresent = false;
      }

      // Honest P63-B physical specimen presence check (must contain a Tier 2 manifest)
      let physicalPresent = false;
      try {
        const dropDir = path.join(repoRoot, 'data', 'external', 'physical_specimens');
        const entries = await fs.readdir(dropDir);
        for (const entry of entries) {
          if (entry.startsWith('.')) continue;
          try {
            const manifestPath = path.join(dropDir, entry, 'physical_capture_manifest.json');
            const parsed = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as { tier?: string };
            if (parsed.tier === 'tier2_physical_qualification') {
              physicalPresent = true;
              break;
            }
          } catch {
            // Ignore stray files or folders without a valid Tier 2 manifest
          }
        }
      } catch {
        physicalPresent = false;
      }

      return {
        generated_at: new Date().toISOString(),
        migrations_applied_count: migrationsAppliedCount,
        task_pack_count: byPack.size,
        task_pack_manifest_count: manifestCount,
        task_packs: Array.from(byPack.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([id, entry]) => ({
            id,
            versions: Array.from(entry.versions).sort(),
            adapters: Array.from(entry.adapters).sort(),
            licences: Array.from(entry.licences).sort(),
            restricted_flag: entry.restricted
          })),
        sbom_present: sbomPresent,
        sbom_app_version: sbomAppVersion,
        sbom_spec_version: sbomSpecVersion,
        sbom_component_count: sbomComponentCount,
        sbom_restricted_count: sbomRestrictedCount,
        p63_b_status: (physicalPresent ? 'PRESENT' : 'BLOCKED_BY_EXTERNAL_INPUT') as
          | 'PRESENT'
          | 'BLOCKED_BY_EXTERNAL_INPUT'
      };
    }
  );
};
