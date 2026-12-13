import {
  AssetAnnotationSchema,
  AssetPilotMetadataResponseSchema,
  CocoDatasetBundleSchema,
  CocoImportRequestSchema,
  CocoImportResponseSchema,
  CreateAssetAnnotationRequestSchema,
  CreateDatasetVersionRequestSchema,
  CreateTrainingAuthorizationRequestSchema,
  CreateTrainingDatasetRequestSchema,
  DatasetVersionDetailResponseSchema,
  ErrorEnvelopeSchema,
  MediaAcquisitionGroupSchema,
  OpenCvGrabCutAssistRequestSchema,
  OpenCvGrabCutAssistResponseSchema,
  PilotDatasetReadinessReportSchema,
  ResolveNearDuplicateRequestSchema,
  SnapshotIntegrityVerificationSchema,
  TrainingAuthorizationResolutionSchema,
  TrainingAuthorizationSchema,
  TrainingDatasetSchema,
  TrainingDatasetVersionSchema,
  TrainingEligibilityRecordSchema,
  UpdateAnnotationVerificationRequestSchema,
  UpdateAssetPilotMetadataRequestSchema,
  UpsertAcquisitionGroupRequestSchema,
  WithdrawTrainingAuthorizationRequestSchema,
  type WorkspaceRole
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { and, eq, ne } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import { mediaAssets, memberships, projects } from '../../db/schema.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import { canCreateProject } from '../workspaces/workspaces.policy.js';
import { normalizeRole } from '../workspaces/workspaces.routes.js';
import type { DatasetsService } from './datasets.service.js';

export interface DatasetsRoutesOptions {
  db: AppDb;
  datasetsService: DatasetsService;
  requireAuth: (request: FastifyRequest) => Promise<void>;
}

async function requireProjectAccess(
  db: AppDb,
  projectId: string,
  userId: string
): Promise<{ project: typeof projects.$inferSelect; role: WorkspaceRole }> {
  const rows = await db
    .select({ project: projects, role: memberships.role })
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
  if (!rows[0]) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Project not found');
  }
  return { project: rows[0].project, role: normalizeRole(rows[0].role) };
}

async function requireAssetAccess(
  db: AppDb,
  assetId: string,
  userId: string
): Promise<{ asset: typeof mediaAssets.$inferSelect; role: WorkspaceRole }> {
  const rows = await db
    .select({ asset: mediaAssets, role: memberships.role })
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
  if (!rows[0]) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Media asset not found');
  }
  return { asset: rows[0].asset, role: normalizeRole(rows[0].role) };
}

async function getMemberWorkspaceIds(
  db: AppDb,
  userId: string,
  opts?: { adminOnly?: boolean }
): Promise<Set<string>> {
  const rows = await db
    .select({ workspaceId: memberships.workspaceId, role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.status, 'active')));
  const allowed = new Set<string>();
  for (const r of rows) {
    const role = normalizeRole(r.role);
    if (opts?.adminOnly) {
      if (role === 'owner' || role === 'admin') allowed.add(r.workspaceId);
    } else {
      allowed.add(r.workspaceId);
    }
  }
  return allowed;
}

export const datasetsRoutes: FastifyPluginAsync<DatasetsRoutesOptions> = async (fastify, opts) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.get(
    '/api/v1/projects/:projectId/training-authorizations',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        response: {
          200: Type.Object({ authorizations: Type.Array(TrainingAuthorizationSchema) }),
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { project } = await requireProjectAccess(
        opts.db,
        request.params.projectId,
        auth.user.id
      );
      return {
        authorizations: await opts.datasetsService.listProjectAuthorizations(
          project.workspaceId,
          project.id
        )
      };
    }
  );

  app.post(
    '/api/v1/projects/:projectId/training-authorizations',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        body: CreateTrainingAuthorizationRequestSchema,
        response: {
          201: TrainingAuthorizationSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { project, role } = await requireProjectAccess(
        opts.db,
        request.params.projectId,
        auth.user.id
      );
      if (role !== 'owner' && role !== 'admin') {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only workspace owners or admins can grant training authorizations'
        );
      }
      const created = await opts.datasetsService.createTrainingAuthorization(
        project.workspaceId,
        project.id,
        request.body,
        auth.user.id
      );
      reply.code(201);
      return created;
    }
  );

  app.post(
    '/api/v1/training-authorizations/:authorizationId/withdraw',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ authorizationId: Type.String({ minLength: 1 }) }),
        body: WithdrawTrainingAuthorizationRequestSchema,
        response: {
          200: Type.Object({
            authorization: TrainingAuthorizationSchema,
            affected_dataset_version_ids: Type.Array(Type.String())
          }),
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const adminWs = await getMemberWorkspaceIds(opts.db, auth.user.id, { adminOnly: true });
      return opts.datasetsService.withdrawTrainingAuthorization(
        request.params.authorizationId,
        adminWs,
        request.body.withdrawal_reason,
        auth.user.id
      );
    }
  );

  app.get(
    '/api/v1/assets/:assetId/training-status',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        response: {
          200: Type.Object({
            resolution: TrainingAuthorizationResolutionSchema,
            eligibility: TrainingEligibilityRecordSchema,
            annotations: Type.Array(AssetAnnotationSchema),
            acquisition_group: MediaAcquisitionGroupSchema
          }),
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset } = await requireAssetAccess(opts.db, request.params.assetId, auth.user.id);
      return opts.datasetsService.inspectAssetTrainingStatus(asset);
    }
  );

  app.post(
    '/api/v1/assets/:assetId/annotations',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        body: CreateAssetAnnotationRequestSchema,
        response: {
          201: AssetAnnotationSchema,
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
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );
      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot create or modify asset annotations');
      }
      const created = await opts.datasetsService.createOrUpdateAssetAnnotation(
        asset,
        request.body,
        auth.user.id
      );
      reply.code(201);
      return created;
    }
  );

  app.post(
    '/api/v1/asset-annotations/:annotationId/verify',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ annotationId: Type.String({ minLength: 1 }) }),
        body: UpdateAnnotationVerificationRequestSchema,
        response: {
          200: AssetAnnotationSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const rows = await getMemberWorkspaceIds(opts.db, auth.user.id);
      // Verify non-viewer role explicitly using membership lookup
      const membershipsRows = await opts.db
        .select({ workspaceId: memberships.workspaceId, role: memberships.role })
        .from(memberships)
        .where(and(eq(memberships.userId, auth.user.id), eq(memberships.status, 'active')));
      const writableWs = new Set<string>();
      for (const m of membershipsRows) {
        if (canCreateProject(normalizeRole(m.role))) {
          writableWs.add(m.workspaceId);
        }
      }
      if (rows.size > 0 && writableWs.size === 0) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot verify or approve annotations');
      }
      return opts.datasetsService.verifyAssetAnnotation(
        request.params.annotationId,
        writableWs,
        request.body.verification_status,
        auth.user.id
      );
    }
  );

  app.put(
    '/api/v1/assets/:assetId/acquisition-group',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        body: UpsertAcquisitionGroupRequestSchema,
        response: {
          200: MediaAcquisitionGroupSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );
      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot update acquisition groups');
      }
      return opts.datasetsService.upsertAcquisitionGroup(asset, request.body, auth.user.id);
    }
  );

  app.get(
    '/api/v1/assets/:assetId/pilot-metadata',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        response: {
          200: AssetPilotMetadataResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset } = await requireAssetAccess(opts.db, request.params.assetId, auth.user.id);
      return opts.datasetsService.getAssetPilotMetadata(asset);
    }
  );

  app.put(
    '/api/v1/assets/:assetId/pilot-metadata',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        body: UpdateAssetPilotMetadataRequestSchema,
        response: {
          200: AssetPilotMetadataResponseSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );
      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot update pilot acquisition metadata');
      }
      return opts.datasetsService.upsertAssetPilotMetadata(asset, request.body, auth.user.id);
    }
  );

  app.get(
    '/api/v1/projects/:projectId/pilot-readiness',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        response: {
          200: PilotDatasetReadinessReportSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { project } = await requireProjectAccess(
        opts.db,
        request.params.projectId,
        auth.user.id
      );
      return opts.datasetsService.evaluatePilotDatasetReadiness(project.workspaceId, project.id);
    }
  );

  app.get(
    '/api/v1/projects/:projectId/datasets',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        response: {
          200: Type.Object({ datasets: Type.Array(TrainingDatasetSchema) }),
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { project } = await requireProjectAccess(
        opts.db,
        request.params.projectId,
        auth.user.id
      );
      return {
        datasets: await opts.datasetsService.listProjectDatasets(project.workspaceId, project.id)
      };
    }
  );

  app.post(
    '/api/v1/projects/:projectId/datasets',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        body: CreateTrainingDatasetRequestSchema,
        response: {
          201: TrainingDatasetSchema,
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
      const { project, role } = await requireProjectAccess(
        opts.db,
        request.params.projectId,
        auth.user.id
      );
      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot create training datasets');
      }
      const created = await opts.datasetsService.createDataset(
        project.workspaceId,
        project.id,
        request.body,
        auth.user.id
      );
      reply.code(201);
      return created;
    }
  );

  app.get(
    '/api/v1/datasets/:datasetId/versions',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ datasetId: Type.String({ minLength: 1 }) }),
        response: {
          200: Type.Object({
            dataset: TrainingDatasetSchema,
            versions: Type.Array(TrainingDatasetVersionSchema)
          }),
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const ws = await getMemberWorkspaceIds(opts.db, auth.user.id);
      return opts.datasetsService.listDatasetVersions(request.params.datasetId, ws);
    }
  );

  app.post(
    '/api/v1/datasets/:datasetId/versions',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ datasetId: Type.String({ minLength: 1 }) }),
        body: CreateDatasetVersionRequestSchema,
        response: {
          201: DatasetVersionDetailResponseSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const membershipsRows = await opts.db
        .select({ workspaceId: memberships.workspaceId, role: memberships.role })
        .from(memberships)
        .where(and(eq(memberships.userId, auth.user.id), eq(memberships.status, 'active')));
      const writableWs = new Set<string>();
      for (const m of membershipsRows) {
        if (canCreateProject(normalizeRole(m.role))) writableWs.add(m.workspaceId);
      }
      if (membershipsRows.length > 0 && writableWs.size === 0) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot create dataset versions');
      }
      const created = await opts.datasetsService.createDraftDatasetVersion(
        request.params.datasetId,
        writableWs,
        request.body,
        auth.user.id
      );
      reply.code(201);
      return created;
    }
  );

  app.get(
    '/api/v1/dataset-versions/:versionId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ versionId: Type.String({ minLength: 1 }) }),
        response: {
          200: DatasetVersionDetailResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const ws = await getMemberWorkspaceIds(opts.db, auth.user.id);
      return opts.datasetsService.getDatasetVersionDetail(request.params.versionId, ws);
    }
  );

  app.post(
    '/api/v1/near-duplicate-reviews/:reviewId/resolve',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ reviewId: Type.String({ minLength: 1 }) }),
        body: ResolveNearDuplicateRequestSchema,
        response: {
          200: DatasetVersionDetailResponseSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const membershipsRows = await opts.db
        .select({ workspaceId: memberships.workspaceId, role: memberships.role })
        .from(memberships)
        .where(and(eq(memberships.userId, auth.user.id), eq(memberships.status, 'active')));
      const writableWs = new Set<string>();
      for (const m of membershipsRows) {
        if (canCreateProject(normalizeRole(m.role))) writableWs.add(m.workspaceId);
      }
      if (membershipsRows.length > 0 && writableWs.size === 0) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot resolve near-duplicate reviews');
      }
      return opts.datasetsService.resolveNearDuplicateReview(
        request.params.reviewId,
        writableWs,
        request.body,
        auth.user.id
      );
    }
  );

  app.post(
    '/api/v1/dataset-versions/:versionId/publish',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ versionId: Type.String({ minLength: 1 }) }),
        response: {
          200: DatasetVersionDetailResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const adminWs = await getMemberWorkspaceIds(opts.db, auth.user.id, { adminOnly: true });
      if (adminWs.size === 0) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only workspace owners or admins can publish dataset versions'
        );
      }
      return opts.datasetsService.publishDatasetVersion(
        request.params.versionId,
        adminWs,
        auth.user.id
      );
    }
  );

  app.get(
    '/api/v1/dataset-versions/:versionId/verify-snapshot',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ versionId: Type.String({ minLength: 1 }) }),
        response: {
          200: SnapshotIntegrityVerificationSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const ws = await getMemberWorkspaceIds(opts.db, auth.user.id);
      return opts.datasetsService.verifySnapshotIntegrity(request.params.versionId, ws);
    }
  );

  app.get(
    '/api/v1/dataset-versions/:versionId/export-coco',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ versionId: Type.String({ minLength: 1 }) }),
        response: {
          200: CocoDatasetBundleSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const ws = await getMemberWorkspaceIds(opts.db, auth.user.id);
      return opts.datasetsService.exportDatasetVersionCoco(request.params.versionId, ws);
    }
  );

  app.post(
    '/api/v1/projects/:projectId/datasets/import-coco',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        body: CocoImportRequestSchema,
        response: {
          200: CocoImportResponseSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { project, role } = await requireProjectAccess(
        opts.db,
        request.params.projectId,
        auth.user.id
      );
      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot import annotations');
      }
      return opts.datasetsService.importCocoAnnotationsToProject(
        project.id,
        project.workspaceId,
        auth.user.id,
        request.body
      );
    }
  );

  app.post(
    '/api/v1/assets/:assetId/annotations/grabcut-assist',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ assetId: Type.String({ minLength: 1 }) }),
        body: OpenCvGrabCutAssistRequestSchema,
        response: {
          200: OpenCvGrabCutAssistResponseSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          501: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { asset, role } = await requireAssetAccess(
        opts.db,
        request.params.assetId,
        auth.user.id
      );
      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot run annotation assist');
      }
      return opts.datasetsService.assistAnnotationGrabCut(asset, request.body);
    }
  );
};
