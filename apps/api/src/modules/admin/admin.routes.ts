import crypto from 'node:crypto';
import {
  AdminAuditListResponseSchema,
  AdminDeviceListResponseSchema,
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
};
