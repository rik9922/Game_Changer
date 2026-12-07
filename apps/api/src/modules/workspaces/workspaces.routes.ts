import crypto from 'node:crypto';
import {
  CreateWorkspaceRequestSchema,
  ErrorEnvelopeSchema,
  WorkspaceListResponseSchema,
  WorkspaceSchema,
  type WorkspaceRole
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import { auditEvents, memberships, workspaces } from '../../db/schema.js';
import { getAuthContext } from '../auth/auth.plugin.js';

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
};
