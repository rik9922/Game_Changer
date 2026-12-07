import crypto from 'node:crypto';
import {
  CreateProjectRequestSchema,
  ErrorEnvelopeSchema,
  ProjectListResponseSchema,
  ProjectSchema
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import { auditEvents, memberships, projects } from '../../db/schema.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import { canCreateProject } from '../workspaces/workspaces.policy.js';
import { requireWorkspaceMembership } from '../workspaces/workspaces.routes.js';

export interface ProjectRoutesOptions {
  db: AppDb;
  requireAuth: (request: FastifyRequest) => Promise<void>;
}

const WorkspaceParamsSchema = Type.Object({
  workspaceId: Type.String({ minLength: 1 })
});

const ProjectParamsSchema = Type.Object({
  projectId: Type.String({ minLength: 1 })
});

function serializeProject(row: typeof projects.$inferSelect) {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    name: row.name,
    description: row.description,
    status: row.status,
    created_by: row.createdBy,
    created_at: row.createdAt.toISOString()
  };
}

export const projectRoutes: FastifyPluginAsync<ProjectRoutesOptions> = async (fastify, opts) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.get(
    '/api/v1/workspaces/:workspaceId/projects',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: WorkspaceParamsSchema,
        response: {
          200: ProjectListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      await requireWorkspaceMembership(opts.db, request.params.workspaceId, auth.user.id);

      const rows = await opts.db
        .select()
        .from(projects)
        .where(eq(projects.workspaceId, request.params.workspaceId))
        .orderBy(asc(projects.createdAt));

      return {
        projects: rows.map(serializeProject)
      };
    }
  );

  app.post(
    '/api/v1/workspaces/:workspaceId/projects',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: WorkspaceParamsSchema,
        body: CreateProjectRequestSchema,
        response: {
          201: ProjectSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const membership = await requireWorkspaceMembership(
        opts.db,
        request.params.workspaceId,
        auth.user.id
      );

      if (!canCreateProject(membership.role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot create projects');
      }

      const name = request.body.name.trim();
      if (!name) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Project name is required');
      }

      const description =
        request.body.description === undefined || request.body.description === null
          ? null
          : request.body.description.trim() || null;

      const projectId = `prj_${crypto.randomUUID()}`;
      const createdAt = new Date();

      await opts.db.transaction(async (tx) => {
        await tx.insert(projects).values({
          id: projectId,
          workspaceId: request.params.workspaceId,
          name,
          description,
          status: 'active',
          createdBy: auth.user.id,
          createdAt
        });
        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: request.params.workspaceId,
          actorUserId: auth.user.id,
          action: 'project.created',
          resourceType: 'project',
          resourceId: projectId,
          detailsJson: { name }
        });
      });

      reply.code(201);
      return {
        id: projectId,
        workspace_id: request.params.workspaceId,
        name,
        description,
        status: 'active',
        created_by: auth.user.id,
        created_at: createdAt.toISOString()
      };
    }
  );

  app.get(
    '/api/v1/projects/:projectId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: ProjectParamsSchema,
        response: {
          200: ProjectSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const rows = await opts.db
        .select({ project: projects })
        .from(projects)
        .innerJoin(
          memberships,
          and(
            eq(memberships.workspaceId, projects.workspaceId),
            eq(memberships.userId, auth.user.id),
            eq(memberships.status, 'active')
          )
        )
        .where(eq(projects.id, request.params.projectId))
        .limit(1);

      const row = rows[0];
      if (!row) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Project not found');
      }

      return serializeProject(row.project);
    }
  );
};
