import crypto from 'node:crypto';
import {
  AddWorkspaceMemberRequestSchema,
  AuditEventListResponseSchema,
  CreateWorkspaceRequestSchema,
  ErrorEnvelopeSchema,
  UpdateWorkspaceMemberRoleRequestSchema,
  WorkspaceListResponseSchema,
  WorkspaceMemberListResponseSchema,
  WorkspaceMemberSchema,
  type WorkspaceRole,
  WorkspaceSchema
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { and, asc, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import { auditEvents, memberships, users, workspaces } from '../../db/schema.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import {
  canManageMembers,
  canModifyTargetMember,
  canViewAuditEvents
} from './workspaces.policy.js';

export interface WorkspaceRoutesOptions {
  db: AppDb;
  requireAuth: (request: FastifyRequest) => Promise<void>;
}

const VALID_ROLES = new Set<WorkspaceRole>(['owner', 'admin', 'member', 'viewer']);

export function normalizeRole(role: string): WorkspaceRole {
  return VALID_ROLES.has(role as WorkspaceRole) ? (role as WorkspaceRole) : 'viewer';
}

/** Verify active workspace membership or throw 404 to avoid cross-workspace leaks. */
export async function requireWorkspaceMembership(
  db: AppDb,
  workspaceId: string,
  userId: string
): Promise<{ role: WorkspaceRole }> {
  const rows = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(
      and(
        eq(memberships.workspaceId, workspaceId),
        eq(memberships.userId, userId),
        eq(memberships.status, 'active')
      )
    )
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Workspace not found');
  }

  return { role: normalizeRole(row.role) };
}

export const workspaceRoutes: FastifyPluginAsync<WorkspaceRoutesOptions> = async (
  fastify,
  opts
) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.get(
    '/api/v1/workspaces',
    {
      preHandler: opts.requireAuth,
      schema: {
        response: {
          200: WorkspaceListResponseSchema,
          401: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const rows = await opts.db
        .select({
          id: workspaces.id,
          name: workspaces.name,
          ownerUserId: workspaces.ownerUserId,
          role: memberships.role,
          createdAt: workspaces.createdAt
        })
        .from(workspaces)
        .innerJoin(memberships, eq(memberships.workspaceId, workspaces.id))
        .where(and(eq(memberships.userId, auth.user.id), eq(memberships.status, 'active')))
        .orderBy(asc(workspaces.createdAt));

      return {
        workspaces: rows.map((row) => ({
          id: row.id,
          name: row.name,
          owner_user_id: row.ownerUserId,
          role: normalizeRole(row.role),
          created_at: row.createdAt.toISOString()
        }))
      };
    }
  );

  app.post(
    '/api/v1/workspaces',
    {
      preHandler: opts.requireAuth,
      schema: {
        body: CreateWorkspaceRequestSchema,
        response: {
          201: WorkspaceSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const name = request.body.name.trim();
      if (!name) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Workspace name is required');
      }

      const workspaceId = `ws_${crypto.randomUUID()}`;
      const createdAt = new Date();

      await opts.db.transaction(async (tx) => {
        await tx.insert(workspaces).values({
          id: workspaceId,
          name,
          ownerUserId: auth.user.id,
          settingsJson: {},
          createdAt
        });
        await tx.insert(memberships).values({
          workspaceId,
          userId: auth.user.id,
          role: 'owner',
          status: 'active',
          joinedAt: createdAt
        });
        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId,
          actorUserId: auth.user.id,
          action: 'workspace.created',
          resourceType: 'workspace',
          resourceId: workspaceId,
          detailsJson: { name }
        });
      });

      reply.code(201);
      return {
        id: workspaceId,
        name,
        owner_user_id: auth.user.id,
        role: 'owner' as const,
        created_at: createdAt.toISOString()
      };
    }
  );

  const WorkspaceParamsSchema = Type.Object({
    workspaceId: Type.String({ minLength: 1 })
  });

  const WorkspaceMemberParamsSchema = Type.Object({
    workspaceId: Type.String({ minLength: 1 }),
    userId: Type.String({ minLength: 1 })
  });

  app.get(
    '/api/v1/workspaces/:workspaceId/members',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: WorkspaceParamsSchema,
        response: {
          200: WorkspaceMemberListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      await requireWorkspaceMembership(opts.db, request.params.workspaceId, auth.user.id);

      const rows = await opts.db
        .select({
          userId: users.id,
          email: users.email,
          displayName: users.displayName,
          role: memberships.role,
          status: memberships.status,
          joinedAt: memberships.joinedAt
        })
        .from(memberships)
        .innerJoin(users, eq(memberships.userId, users.id))
        .where(
          and(
            eq(memberships.workspaceId, request.params.workspaceId),
            eq(memberships.status, 'active')
          )
        )
        .orderBy(asc(memberships.joinedAt));

      return {
        members: rows.map((row) => ({
          user_id: row.userId,
          email: row.email,
          display_name: row.displayName,
          role: normalizeRole(row.role),
          status: row.status,
          joined_at: row.joinedAt.toISOString()
        }))
      };
    }
  );

  app.post(
    '/api/v1/workspaces/:workspaceId/members',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: WorkspaceParamsSchema,
        body: AddWorkspaceMemberRequestSchema,
        response: {
          201: WorkspaceMemberSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const actorMembership = await requireWorkspaceMembership(
        opts.db,
        request.params.workspaceId,
        auth.user.id
      );

      if (!canManageMembers(actorMembership.role)) {
        throw new AppError(403, 'FORBIDDEN', 'Only owners and admins can manage members');
      }

      const wsRows = await opts.db
        .select({ ownerUserId: workspaces.ownerUserId })
        .from(workspaces)
        .where(eq(workspaces.id, request.params.workspaceId))
        .limit(1);
      const workspaceRow = wsRows[0];
      if (!workspaceRow) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Workspace not found');
      }

      const normalizedEmail = request.body.email.trim().toLowerCase();
      const targetUserRows = await opts.db
        .select()
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);
      const targetUser = targetUserRows[0];
      if (!targetUser || targetUser.status !== 'active') {
        throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
      }

      if (targetUser.id === workspaceRow.ownerUserId) {
        throw new AppError(409, 'OWNER_PROTECTED', 'Workspace owner role cannot be modified');
      }

      const existingRows = await opts.db
        .select()
        .from(memberships)
        .where(
          and(
            eq(memberships.workspaceId, request.params.workspaceId),
            eq(memberships.userId, targetUser.id)
          )
        )
        .limit(1);
      const existing = existingRows[0];
      if (
        existing &&
        existing.status === 'active' &&
        !canModifyTargetMember(actorMembership.role, normalizeRole(existing.role), false)
      ) {
        throw new AppError(403, 'FORBIDDEN', 'Insufficient role permissions for target member');
      }

      const now = new Date();
      await opts.db.transaction(async (tx) => {
        await tx
          .insert(memberships)
          .values({
            workspaceId: request.params.workspaceId,
            userId: targetUser.id,
            role: request.body.role,
            status: 'active',
            joinedAt: now
          })
          .onConflictDoUpdate({
            target: [memberships.workspaceId, memberships.userId],
            set: {
              role: request.body.role,
              status: 'active',
              joinedAt: now
            }
          });

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: request.params.workspaceId,
          actorUserId: auth.user.id,
          action: 'workspace.member.added',
          resourceType: 'membership',
          resourceId: targetUser.id,
          detailsJson: { role: request.body.role }
        });
      });

      reply.code(201);
      return {
        user_id: targetUser.id,
        email: targetUser.email,
        display_name: targetUser.displayName,
        role: request.body.role,
        status: 'active',
        joined_at: now.toISOString()
      };
    }
  );

  app.patch(
    '/api/v1/workspaces/:workspaceId/members/:userId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: WorkspaceMemberParamsSchema,
        body: UpdateWorkspaceMemberRoleRequestSchema,
        response: {
          200: WorkspaceMemberSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const actorMembership = await requireWorkspaceMembership(
        opts.db,
        request.params.workspaceId,
        auth.user.id
      );

      if (!canManageMembers(actorMembership.role)) {
        throw new AppError(403, 'FORBIDDEN', 'Only owners and admins can manage members');
      }

      const wsRows = await opts.db
        .select({ ownerUserId: workspaces.ownerUserId })
        .from(workspaces)
        .where(eq(workspaces.id, request.params.workspaceId))
        .limit(1);
      const workspaceRow = wsRows[0];
      if (!workspaceRow) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Workspace not found');
      }

      const targetRows = await opts.db
        .select({
          userId: users.id,
          email: users.email,
          displayName: users.displayName,
          role: memberships.role,
          status: memberships.status,
          joinedAt: memberships.joinedAt
        })
        .from(memberships)
        .innerJoin(users, eq(memberships.userId, users.id))
        .where(
          and(
            eq(memberships.workspaceId, request.params.workspaceId),
            eq(memberships.userId, request.params.userId),
            eq(memberships.status, 'active')
          )
        )
        .limit(1);

      const target = targetRows[0];
      if (!target) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Workspace member not found');
      }

      const isOwner = target.userId === workspaceRow.ownerUserId;
      if (isOwner) {
        throw new AppError(409, 'OWNER_PROTECTED', 'Workspace owner role cannot be modified');
      }
      if (!canModifyTargetMember(actorMembership.role, normalizeRole(target.role), false)) {
        throw new AppError(403, 'FORBIDDEN', 'Insufficient role permissions for target member');
      }

      await opts.db.transaction(async (tx) => {
        await tx
          .update(memberships)
          .set({ role: request.body.role })
          .where(
            and(
              eq(memberships.workspaceId, request.params.workspaceId),
              eq(memberships.userId, request.params.userId)
            )
          );
        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: request.params.workspaceId,
          actorUserId: auth.user.id,
          action: 'workspace.member.role_updated',
          resourceType: 'membership',
          resourceId: request.params.userId,
          detailsJson: { previous_role: target.role, new_role: request.body.role }
        });
      });

      return {
        user_id: target.userId,
        email: target.email,
        display_name: target.displayName,
        role: request.body.role,
        status: target.status,
        joined_at: target.joinedAt.toISOString()
      };
    }
  );

  app.delete(
    '/api/v1/workspaces/:workspaceId/members/:userId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: WorkspaceMemberParamsSchema,
        response: {
          200: Type.Object({ ok: Type.Literal(true) }),
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const actorMembership = await requireWorkspaceMembership(
        opts.db,
        request.params.workspaceId,
        auth.user.id
      );

      if (!canManageMembers(actorMembership.role)) {
        throw new AppError(403, 'FORBIDDEN', 'Only owners and admins can manage members');
      }

      const wsRows = await opts.db
        .select({ ownerUserId: workspaces.ownerUserId })
        .from(workspaces)
        .where(eq(workspaces.id, request.params.workspaceId))
        .limit(1);
      const workspaceRow = wsRows[0];
      if (!workspaceRow) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Workspace not found');
      }

      const targetRows = await opts.db
        .select({ role: memberships.role })
        .from(memberships)
        .where(
          and(
            eq(memberships.workspaceId, request.params.workspaceId),
            eq(memberships.userId, request.params.userId),
            eq(memberships.status, 'active')
          )
        )
        .limit(1);
      const target = targetRows[0];
      if (!target) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Workspace member not found');
      }

      if (request.params.userId === workspaceRow.ownerUserId) {
        throw new AppError(409, 'OWNER_PROTECTED', 'Workspace owner cannot be revoked');
      }
      if (!canModifyTargetMember(actorMembership.role, normalizeRole(target.role), false)) {
        throw new AppError(403, 'FORBIDDEN', 'Insufficient role permissions for target member');
      }

      await opts.db.transaction(async (tx) => {
        await tx
          .update(memberships)
          .set({ status: 'revoked' })
          .where(
            and(
              eq(memberships.workspaceId, request.params.workspaceId),
              eq(memberships.userId, request.params.userId)
            )
          );
        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: request.params.workspaceId,
          actorUserId: auth.user.id,
          action: 'workspace.member.revoked',
          resourceType: 'membership',
          resourceId: request.params.userId,
          detailsJson: { revoked_role: target.role }
        });
      });

      return { ok: true as const };
    }
  );

  app.get(
    '/api/v1/workspaces/:workspaceId/audit-events',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: WorkspaceParamsSchema,
        response: {
          200: AuditEventListResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const actorMembership = await requireWorkspaceMembership(
        opts.db,
        request.params.workspaceId,
        auth.user.id
      );

      if (!canViewAuditEvents(actorMembership.role)) {
        throw new AppError(403, 'FORBIDDEN', 'Only owners and admins can view audit events');
      }

      const rows = await opts.db
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.workspaceId, request.params.workspaceId))
        .orderBy(desc(auditEvents.createdAt))
        .limit(50);

      return {
        events: rows.map((row) => ({
          id: row.id,
          workspace_id: row.workspaceId,
          actor_user_id: row.actorUserId,
          action: row.action,
          resource_type: row.resourceType,
          resource_id: row.resourceId,
          details: row.detailsJson,
          created_at: row.createdAt.toISOString()
        }))
      };
    }
  );
};
