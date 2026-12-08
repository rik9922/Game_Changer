import {
  CreateQualityProfileRequestSchema,
  CreateRestorationProfileRequestSchema,
  ErrorEnvelopeSchema,
  MediaDerivativeSchema,
  QualityAssessmentListResponseSchema,
  QualityAssessmentSchema,
  QualityProfileListResponseSchema,
  QualityProfileSchema,
  RestorationProfileListResponseSchema,
  RestorationProfileSchema,
  RestorationRunListResponseSchema,
  RestorationRunSchema,
  RunQualityAssessmentRequestSchema,
  RunRestorationRequestSchema,
  type WorkspaceRole
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { and, eq, ne } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import { mediaAssets, memberships } from '../../db/schema.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import { canCreateProject } from '../workspaces/workspaces.policy.js';
import { normalizeRole, requireWorkspaceMembership } from '../workspaces/workspaces.routes.js';
import type { QualityService } from './quality.service.js';

export interface QualityRoutesOptions {
  db: AppDb;
  qualityService: QualityService;
  requireAuth: (request: FastifyRequest) => Promise<void>;
}

async function requireAssetAccess(
  db: AppDb,
  assetId: string,
  userId: string
): Promise<{ asset: typeof mediaAssets.$inferSelect; role: WorkspaceRole }> {
  const rows = await db
    .select({
      asset: mediaAssets,
      role: memberships.role
    })
    .from(mediaAssets)
    .innerJoin(
      memberships,
      and(
        eq(memberships.workspaceId, mediaAssets.workspaceId),
        eq(memberships.userId, userId),
        eq(memberships.status, 'active')
      )
    )
    .where(and(eq(mediaAssets.id, assetId), ne(mediaAssets.state, 'deleted')))
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Media asset not found');
  }
  return { asset: row.asset, role: normalizeRole(row.role) };
}

async function getAdminWorkspaceIds(db: AppDb, userId: string): Promise<Set<string>> {
  const rows = await db
    .select({ workspaceId: memberships.workspaceId, role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.status, 'active')));
  const allowed = new Set<string>();
  for (const r of rows) {
    const role = normalizeRole(r.role);
    if (role === 'owner' || role === 'admin') {
      allowed.add(r.workspaceId);
    }
  }
  return allowed;
}

export const qualityRoutes: FastifyPluginAsync<QualityRoutesOptions> = async (fastify, opts) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.get(
    '/api/v1/quality-profiles',
    {
      preHandler: opts.requireAuth,
      schema: {
        querystring: Type.Object({ workspace_id: Type.Optional(Type.String()) }),
        response: {
          200: QualityProfileListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      if (request.query.workspace_id) {
        await requireWorkspaceMembership(opts.db, request.query.workspace_id, auth.user.id);
      }
      return {
        profiles: await opts.qualityService.listQualityProfiles(request.query.workspace_id)
      };
    }
  );

  app.post(
    '/api/v1/quality-profiles',
    {
      preHandler: opts.requireAuth,
      schema: {
        body: CreateQualityProfileRequestSchema,
        response: {
          201: QualityProfileSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { role } = await requireWorkspaceMembership(
        opts.db,
        request.body.workspace_id,
        auth.user.id
      );
      if (role !== 'owner' && role !== 'admin') {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only workspace owners or admins can publish quality profiles'
        );
      }
      const created = await opts.qualityService.publishQualityProfile(request.body, auth.user.id);
      reply.code(201);
      return created;
    }
  );

  app.post(
    '/api/v1/quality-profiles/:profileId/deprecate',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ profileId: Type.String({ minLength: 1 }) }),
        response: {
          200: QualityProfileSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const adminWs = await getAdminWorkspaceIds(opts.db, auth.user.id);
      return opts.qualityService.deprecateQualityProfile(
        request.params.profileId,
        adminWs,
        auth.user.id
      );
    }
  );

  app.get(
    '/api/v1/restoration-profiles',
    {
      preHandler: opts.requireAuth,
      schema: {
        querystring: Type.Object({ workspace_id: Type.Optional(Type.String()) }),
        response: {
          200: RestorationProfileListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      if (request.query.workspace_id) {
        await requireWorkspaceMembership(opts.db, request.query.workspace_id, auth.user.id);
      }
      return {
        profiles: await opts.qualityService.listRestorationProfiles(request.query.workspace_id)
      };
    }
  );

  app.post(
    '/api/v1/restoration-profiles',
    {
      preHandler: opts.requireAuth,
      schema: {
        body: CreateRestorationProfileRequestSchema,
        response: {
          201: RestorationProfileSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { role } = await requireWorkspaceMembership(
        opts.db,
        request.body.workspace_id,
        auth.user.id
      );
      if (role !== 'owner' && role !== 'admin') {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only workspace owners or admins can publish restoration profiles'
        );
      }
      const created = await opts.qualityService.publishRestorationProfile(
        request.body,
        auth.user.id
      );
      reply.code(201);
      return created;
    }
  );

  app.post(
    '/api/v1/restoration-profiles/:profileId/deprecate',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ profileId: Type.String({ minLength: 1 }) }),
        response: {
          200: RestorationProfileSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const adminWs = await getAdminWorkspaceIds(opts.db, auth.user.id);
      return opts.qualityService.deprecateRestorationProfile(
        request.params.profileId,
        adminWs,
        auth.user.id
      );
    }
  );

  app.post(
    '/api/v1/assets/:assetId/quality-assessments',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        body: RunQualityAssessmentRequestSchema,
        response: {
          201: QualityAssessmentSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema,
          429: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );
      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot run quality assessments');
      }
      const saved = await opts.qualityService.assessAssetQuality(
        asset,
        {
          qualityProfileId: request.body.quality_profile_id,
          derivativeId: request.body.derivative_id
        },
        auth.user.id
      );
      reply.code(201);
      return saved;
    }
  );

  app.get(
    '/api/v1/assets/:assetId/quality-assessments',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        response: {
          200: QualityAssessmentListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset } = await requireAssetAccess(opts.db, request.params.assetId, auth.user.id);
      return {
        assessments: await opts.qualityService.listAssetQualityAssessments(asset.id)
      };
    }
  );

  app.post(
    '/api/v1/assets/:assetId/restorations',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        body: RunRestorationRequestSchema,
        response: {
          201: Type.Object({
            run: RestorationRunSchema,
            derivative: MediaDerivativeSchema
          }),
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema,
          429: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );
      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot run controlled restorations');
      }
      const result = await opts.qualityService.runControlledRestoration(
        asset,
        {
          restorationProfileId: request.body.restoration_profile_id,
          parameters: request.body.parameters
        },
        auth.user.id
      );
      reply.code(201);
      return result;
    }
  );

  app.get(
    '/api/v1/assets/:assetId/restorations',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        response: {
          200: RestorationRunListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset } = await requireAssetAccess(opts.db, request.params.assetId, auth.user.id);
      return {
        runs: await opts.qualityService.listAssetRestorationRuns(asset.id)
      };
    }
  );
};
