import crypto from 'node:crypto';
import {
  type CaptureSession,
  CaptureSessionListResponseSchema,
  CaptureSessionSchema,
  CreateCaptureSessionRequestSchema,
  EndCaptureSessionRequestSchema,
  ErrorEnvelopeSchema,
  type WorkspaceRole
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { and, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import { auditEvents, captureSessions, memberships, projects } from '../../db/schema.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import { type ActorContext, getActorContext } from '../devices/device-auth.js';
import { canCreateProject } from '../workspaces/workspaces.policy.js';
import { normalizeRole } from '../workspaces/workspaces.routes.js';

export interface CaptureSessionRoutesOptions {
  db: AppDb;
  requireAuth: (request: FastifyRequest) => Promise<void>;
  requireUserOrDeviceAuth?: (request: FastifyRequest) => Promise<void>;
}

function serializeCaptureSession(row: typeof captureSessions.$inferSelect): CaptureSession {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    device_id: row.deviceId,
    operator_user_id: row.operatorUserId,
    started_at: row.startedAt.toISOString(),
    ended_at: row.endedAt ? row.endedAt.toISOString() : null,
    capture_context: row.captureContextJson
  };
}

async function requireProjectMembership(
  db: AppDb,
  projectId: string,
  userId: string
): Promise<{ project: typeof projects.$inferSelect; role: WorkspaceRole }> {
  const rows = await db
    .select({
      project: projects,
      role: memberships.role
    })
    .from(projects)
    .innerJoin(
      memberships,
      and(
        eq(memberships.workspaceId, projects.workspaceId),
        eq(memberships.userId, userId),
        eq(memberships.status, 'active')
      )
    )
    .where(eq(projects.id, projectId))
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Project not found');
  }
  return { project: row.project, role: normalizeRole(row.role) };
}

async function requireProjectAccessForActor(
  db: AppDb,
  projectId: string,
  actor: ActorContext
): Promise<{
  project: typeof projects.$inferSelect;
  role: WorkspaceRole;
  actorUserId: string;
  deviceId: string | null;
}> {
  if (actor.kind === 'device') {
    const rows = await db
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.workspaceId, actor.workspaceId)))
      .limit(1);

    const project = rows[0];
    if (!project) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Project not found');
    }
    return {
      project,
      role: 'member',
      actorUserId: actor.actorUserId,
      deviceId: actor.deviceId
    };
  }

  const access = await requireProjectMembership(db, projectId, actor.userId);
  return {
    ...access,
    actorUserId: actor.userId,
    deviceId: null
  };
}

async function requireCaptureSessionForActor(
  db: AppDb,
  sessionId: string,
  actor: ActorContext
): Promise<{
  session: typeof captureSessions.$inferSelect;
  role: WorkspaceRole;
  actorUserId: string;
}> {
  if (actor.kind === 'device') {
    const rows = await db
      .select()
      .from(captureSessions)
      .where(
        and(eq(captureSessions.id, sessionId), eq(captureSessions.workspaceId, actor.workspaceId))
      )
      .limit(1);

    const session = rows[0];
    if (!session) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Capture session not found');
    }
    return {
      session,
      role: 'member',
      actorUserId: actor.actorUserId
    };
  }

  const rows = await db
    .select({
      session: captureSessions,
      role: memberships.role
    })
    .from(captureSessions)
    .innerJoin(
      memberships,
      and(
        eq(memberships.workspaceId, captureSessions.workspaceId),
        eq(memberships.userId, actor.userId),
        eq(memberships.status, 'active')
      )
    )
    .where(eq(captureSessions.id, sessionId))
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Capture session not found');
  }
  return {
    session: row.session,
    role: normalizeRole(row.role),
    actorUserId: actor.userId
  };
}

export const captureSessionRoutes: FastifyPluginAsync<CaptureSessionRoutesOptions> = async (
  fastify,
  opts
) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();
  const actorPreHandler = opts.requireUserOrDeviceAuth ?? opts.requireAuth;

  app.post(
    '/api/v1/projects/:projectId/capture-sessions',
    {
      preHandler: actorPreHandler,
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        body: Type.Optional(CreateCaptureSessionRequestSchema),
        response: {
          201: CaptureSessionSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const actor = getActorContext(request);
      const {
        project,
        role,
        actorUserId,
        deviceId: pairedDeviceId
      } = await requireProjectAccessForActor(opts.db, request.params.projectId, actor);

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot start capture sessions');
      }

      const sessionId = `cap_${crypto.randomUUID()}`;
      const deviceId = pairedDeviceId ?? request.body?.device_id ?? null;
      const captureContext = request.body?.capture_context ?? {};
      const now = new Date();

      const [inserted] = await opts.db.transaction(async (tx) => {
        const rows = await tx
          .insert(captureSessions)
          .values({
            id: sessionId,
            workspaceId: project.workspaceId,
            projectId: project.id,
            deviceId,
            operatorUserId: actorUserId,
            startedAt: now,
            endedAt: null,
            captureContextJson: captureContext
          })
          .returning();

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: project.workspaceId,
          actorUserId,
          action: 'capture.session.started',
          resourceType: 'capture_session',
          resourceId: sessionId,
          detailsJson: {
            project_id: project.id,
            device_id: deviceId
          }
        });

        return rows;
      });

      reply.code(201);
      return serializeCaptureSession(inserted!);
    }
  );

  app.get(
    '/api/v1/projects/:projectId/capture-sessions',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        response: {
          200: CaptureSessionListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { project } = await requireProjectMembership(
        opts.db,
        request.params.projectId,
        auth.user.id
      );

      const rows = await opts.db
        .select()
        .from(captureSessions)
        .where(eq(captureSessions.projectId, project.id))
        .orderBy(desc(captureSessions.startedAt))
        .limit(50);

      return {
        sessions: rows.map(serializeCaptureSession)
      };
    }
  );

  app.post(
    '/api/v1/capture-sessions/:sessionId/end',
    {
      preHandler: actorPreHandler,
      schema: {
        params: Type.Object({ sessionId: Type.String({ minLength: 1 }) }),
        body: Type.Optional(EndCaptureSessionRequestSchema),
        response: {
          200: CaptureSessionSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const actor = getActorContext(request);
      const {
        session: existing,
        role,
        actorUserId
      } = await requireCaptureSessionForActor(opts.db, request.params.sessionId, actor);

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot end capture sessions');
      }

      const endedAt = existing.endedAt ?? new Date();
      const mergedContext = request.body?.capture_context
        ? { ...existing.captureContextJson, ...request.body.capture_context }
        : existing.captureContextJson;

      const [updated] = await opts.db.transaction(async (tx) => {
        const rows = await tx
          .update(captureSessions)
          .set({
            endedAt,
            captureContextJson: mergedContext
          })
          .where(eq(captureSessions.id, existing.id))
          .returning();

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: existing.workspaceId,
          actorUserId,
          action: 'capture.session.ended',
          resourceType: 'capture_session',
          resourceId: existing.id,
          detailsJson: {
            project_id: existing.projectId,
            already_ended: existing.endedAt !== null
          }
        });

        return rows;
      });

      return serializeCaptureSession(updated!);
    }
  );
};
