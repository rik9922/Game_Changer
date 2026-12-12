import crypto from 'node:crypto';
import {
  type CalibrationMethod,
  CalibrationProfileListResponseSchema,
  CalibrationProfileSchema,
  type CalibrationStatus,
  CalibrationStatusSchema,
  type CoordinateSpace,
  CreateCalibrationProfileRequestSchema,
  CreateMeasurementRequestSchema,
  ErrorEnvelopeSchema,
  type MeasurementKind,
  MeasurementListResponseSchema,
  MeasurementSchema,
  type MeasurementValidity,
  type WorkspaceRole
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { and, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import {
  analysisResults,
  auditEvents,
  calibrationProfiles,
  devices,
  measurements,
  mediaAssets,
  memberships,
  projects
} from '../../db/schema.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import type { QualityService } from '../quality/quality.service.js';
import { canCreateProject } from '../workspaces/workspaces.policy.js';
import { normalizeRole, requireWorkspaceMembership } from '../workspaces/workspaces.routes.js';
import {
  CalibrationValidationError,
  assessCalibrationProfileDrift,
  computeServerMeasurement,
  validateAndNormalizeCalibrationParameters
} from './calibration.math.js';

export interface CalibrationRoutesOptions {
  db: AppDb;
  requireAuth: (request: FastifyRequest) => Promise<void>;
  qualityService?: QualityService;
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

function serializeProfile(row: typeof calibrationProfiles.$inferSelect) {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    device_id: row.deviceId,
    name: row.name,
    version: row.version,
    supersedes_profile_id: row.supersedesProfileId,
    method: row.method as CalibrationMethod,
    camera_model: row.cameraModel,
    camera_mode: row.cameraMode,
    parameters: row.parametersJson,
    reference_target: row.referenceTargetJson,
    uncertainty: row.uncertaintyJson,
    valid_from: row.validFrom.toISOString(),
    valid_until: row.validUntil ? row.validUntil.toISOString() : null,
    status: row.status as CalibrationStatus,
    drift_assessment: assessCalibrationProfileDrift(row),
    created_by: row.createdBy,
    created_at: row.createdAt.toISOString(),
    revoked_at: row.revokedAt ? row.revokedAt.toISOString() : null
  };
}

function serializeMeasurement(row: typeof measurements.$inferSelect) {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    media_asset_id: row.mediaAssetId,
    result_id: row.resultId,
    calibration_profile_id: row.calibrationProfileId,
    measurement_kind: row.measurementKind as MeasurementKind,
    label: row.label,
    value: row.value,
    unit: row.unit,
    coordinate_space: row.coordinateSpace as CoordinateSpace,
    geometry: row.geometryJson,
    uncertainty: row.uncertaintyJson,
    provenance: row.provenanceJson,
    method: row.method,
    validity_status: row.validityStatus as MeasurementValidity,
    warnings: row.warningsJson,
    created_by: row.createdBy,
    created_at: row.createdAt.toISOString()
  };
}

export const calibrationRoutes: FastifyPluginAsync<CalibrationRoutesOptions> = async (
  fastify,
  opts
) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.post(
    '/api/v1/workspaces/:workspaceId/calibration-profiles',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ workspaceId: Type.String() }),
        body: CreateCalibrationProfileRequestSchema,
        response: {
          201: CalibrationProfileSchema,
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
      const { role } = await requireWorkspaceMembership(
        opts.db,
        request.params.workspaceId,
        auth.user.id
      );

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Role cannot create calibration profiles');
      }

      if (request.body.device_id) {
        const deviceRows = await opts.db
          .select({ id: devices.id })
          .from(devices)
          .where(
            and(
              eq(devices.id, request.body.device_id),
              eq(devices.workspaceId, request.params.workspaceId)
            )
          )
          .limit(1);
        if (!deviceRows[0]) {
          throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Device not found in workspace');
        }
      }

      let normalized: { parameters: Record<string, unknown>; uncertainty: Record<string, unknown> };
      try {
        normalized = validateAndNormalizeCalibrationParameters(
          request.body.method,
          request.body.parameters,
          request.body.uncertainty
        );
      } catch (err) {
        if (err instanceof CalibrationValidationError) {
          throw new AppError(422, 'INVALID_CALIBRATION', err.message);
        }
        throw err;
      }

      const validUntilDate = request.body.valid_until ? new Date(request.body.valid_until) : null;
      if (validUntilDate && Number.isNaN(validUntilDate.getTime())) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid valid_until timestamp');
      }

      const profileId = `cal_${crypto.randomUUID()}`;
      const inserted = await opts.db.transaction(async (tx) => {
        let nextVersion = 1;
        if (request.body.supersedes_profile_id) {
          const prevRows = await tx
            .select()
            .from(calibrationProfiles)
            .where(
              and(
                eq(calibrationProfiles.id, request.body.supersedes_profile_id),
                eq(calibrationProfiles.workspaceId, request.params.workspaceId)
              )
            )
            .limit(1);
          const prev = prevRows[0];
          if (!prev) {
            throw new AppError(
              404,
              'RESOURCE_NOT_FOUND',
              'Superseded calibration profile not found in workspace'
            );
          }
          nextVersion = prev.version + 1;
          await tx
            .update(calibrationProfiles)
            .set({ status: 'superseded' })
            .where(eq(calibrationProfiles.id, prev.id));
        }

        const [created] = await tx
          .insert(calibrationProfiles)
          .values({
            id: profileId,
            workspaceId: request.params.workspaceId,
            deviceId: request.body.device_id ?? null,
            name: request.body.name.trim(),
            version: nextVersion,
            supersedesProfileId: request.body.supersedes_profile_id ?? null,
            method: request.body.method,
            cameraModel: request.body.camera_model?.trim() || 'pinhole_brown_conrady',
            cameraMode: request.body.camera_mode?.trim() || 'unspecified',
            parametersJson: normalized.parameters,
            referenceTargetJson: request.body.reference_target,
            uncertaintyJson: normalized.uncertainty,
            validUntil: validUntilDate,
            status: 'active',
            createdBy: auth.user.id
          })
          .returning();

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: request.params.workspaceId,
          actorUserId: auth.user.id,
          action: 'calibration.profile.created',
          resourceType: 'calibration_profile',
          resourceId: profileId,
          detailsJson: {
            method: request.body.method,
            version: nextVersion,
            supersedes_profile_id: request.body.supersedes_profile_id ?? null
          }
        });

        return created!;
      });

      return reply.code(201).send(serializeProfile(inserted));
    }
  );

  app.get(
    '/api/v1/workspaces/:workspaceId/calibration-profiles',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ workspaceId: Type.String() }),
        querystring: Type.Object({
          status: Type.Optional(CalibrationStatusSchema)
        }),
        response: {
          200: CalibrationProfileListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      await requireWorkspaceMembership(opts.db, request.params.workspaceId, auth.user.id);

      const conditions = [eq(calibrationProfiles.workspaceId, request.params.workspaceId)];
      if (request.query.status) {
        conditions.push(eq(calibrationProfiles.status, request.query.status));
      }

      const rows = await opts.db
        .select()
        .from(calibrationProfiles)
        .where(and(...conditions))
        .orderBy(desc(calibrationProfiles.createdAt));

      return { profiles: rows.map(serializeProfile) };
    }
  );

  app.get(
    '/api/v1/calibration-profiles/:profileId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ profileId: Type.String() }),
        response: {
          200: CalibrationProfileSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const rows = await opts.db
        .select({ profile: calibrationProfiles })
        .from(calibrationProfiles)
        .innerJoin(
          memberships,
          and(
            eq(memberships.workspaceId, calibrationProfiles.workspaceId),
            eq(memberships.userId, auth.user.id),
            eq(memberships.status, 'active')
          )
        )
        .where(eq(calibrationProfiles.id, request.params.profileId))
        .limit(1);

      const row = rows[0];
      if (!row) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Calibration profile not found');
      }
      return serializeProfile(row.profile);
    }
  );

  app.post(
    '/api/v1/calibration-profiles/:profileId/revoke',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ profileId: Type.String() }),
        response: {
          200: CalibrationProfileSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const rows = await opts.db
        .select({ profile: calibrationProfiles, role: memberships.role })
        .from(calibrationProfiles)
        .innerJoin(
          memberships,
          and(
            eq(memberships.workspaceId, calibrationProfiles.workspaceId),
            eq(memberships.userId, auth.user.id),
            eq(memberships.status, 'active')
          )
        )
        .where(eq(calibrationProfiles.id, request.params.profileId))
        .limit(1);

      const row = rows[0];
      if (!row) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Calibration profile not found');
      }
      if (!canCreateProject(normalizeRole(row.role))) {
        throw new AppError(403, 'FORBIDDEN', 'Role cannot revoke calibration profiles');
      }

      const [updated] = await opts.db.transaction(async (tx) => {
        const res = await tx
          .update(calibrationProfiles)
          .set({ status: 'revoked', revokedAt: new Date() })
          .where(eq(calibrationProfiles.id, row.profile.id))
          .returning();

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: row.profile.workspaceId,
          actorUserId: auth.user.id,
          action: 'calibration.profile.revoked',
          resourceType: 'calibration_profile',
          resourceId: row.profile.id,
          detailsJson: {}
        });

        return res;
      });

      return serializeProfile(updated!);
    }
  );

  app.post(
    '/api/v1/projects/:projectId/measurements',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String() }),
        body: CreateMeasurementRequestSchema,
        response: {
          201: MeasurementSchema,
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
      const { project, role } = await requireProjectMembership(
        opts.db,
        request.params.projectId,
        auth.user.id
      );

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Role cannot create measurements');
      }

      let imageWidthPx: number | null = null;
      let imageHeightPx: number | null = null;

      if (request.body.media_asset_id) {
        const assetRows = await opts.db
          .select()
          .from(mediaAssets)
          .where(
            and(
              eq(mediaAssets.id, request.body.media_asset_id),
              eq(mediaAssets.projectId, project.id)
            )
          )
          .limit(1);
        const asset = assetRows[0];
        if (!asset) {
          throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Media asset not found in project');
        }
        imageWidthPx = asset.width;
        imageHeightPx = asset.height;
      }

      if (request.body.result_id) {
        const resultRows = await opts.db
          .select({ id: analysisResults.id })
          .from(analysisResults)
          .where(
            and(
              eq(analysisResults.id, request.body.result_id),
              eq(analysisResults.projectId, project.id)
            )
          )
          .limit(1);
        if (!resultRows[0]) {
          throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis result not found in project');
        }
      }

      let selectedProfile: typeof calibrationProfiles.$inferSelect | null = null;
      if (request.body.calibration_profile_id) {
        const profileRows = await opts.db
          .select()
          .from(calibrationProfiles)
          .where(
            and(
              eq(calibrationProfiles.id, request.body.calibration_profile_id),
              eq(calibrationProfiles.workspaceId, project.workspaceId)
            )
          )
          .limit(1);
        const profile = profileRows[0];
        if (!profile) {
          throw new AppError(
            404,
            'RESOURCE_NOT_FOUND',
            'Calibration profile not found in workspace'
          );
        }
        const isExpired = profile.validUntil !== null && profile.validUntil.getTime() <= Date.now();
        if (profile.status !== 'active' || isExpired) {
          throw new AppError(
            422,
            'INVALID_CALIBRATION',
            `Calibration profile '${profile.id}' is ${isExpired ? 'expired' : profile.status} and cannot produce official physical measurements`
          );
        }
        selectedProfile = profile;
        if (opts.qualityService) {
          await opts.qualityService.assertQuantitativeMeasurementAllowed(opts.db, {
            derivativeId: request.body.derivative_id,
            restorationRunId: request.body.restoration_run_id,
            resultId: request.body.result_id
          });
        }
      }

      let computed: ReturnType<typeof computeServerMeasurement>;
      try {
        computed = computeServerMeasurement({
          measurementKind: request.body.measurement_kind,
          pointsPx: request.body.points_px,
          calibrationProfile: selectedProfile
            ? {
                id: selectedProfile.id,
                version: selectedProfile.version,
                method: selectedProfile.method as CalibrationMethod,
                deviceId: selectedProfile.deviceId,
                cameraModel: selectedProfile.cameraModel,
                cameraMode: selectedProfile.cameraMode,
                parameters: selectedProfile.parametersJson,
                referenceTarget: selectedProfile.referenceTargetJson,
                uncertainty: selectedProfile.uncertaintyJson
              }
            : null,
          outOfPlane: request.body.out_of_plane ?? false,
          coplanarVerified: request.body.coplanar_verified ?? false,
          pixelLocalizationSigmaPx: request.body.pixel_localization_sigma_px ?? 0.5,
          imageWidthPx,
          imageHeightPx
        });
      } catch (err) {
        if (err instanceof CalibrationValidationError) {
          throw new AppError(422, 'INVALID_MEASUREMENT_GEOMETRY', err.message);
        }
        throw err;
      }

      const measurementId = `meas_${crypto.randomUUID()}`;
      const [inserted] = await opts.db.transaction(async (tx) => {
        const created = await tx
          .insert(measurements)
          .values({
            id: measurementId,
            workspaceId: project.workspaceId,
            projectId: project.id,
            mediaAssetId: request.body.media_asset_id ?? null,
            resultId: request.body.result_id ?? null,
            calibrationProfileId: selectedProfile?.id ?? null,
            measurementKind: request.body.measurement_kind,
            label: request.body.label?.trim() || null,
            value: computed.value,
            unit: computed.unit,
            coordinateSpace: computed.coordinateSpace,
            geometryJson: computed.geometry,
            uncertaintyJson: computed.uncertainty,
            provenanceJson: {
              ...computed.provenance,
              ...(request.body.derivative_id ? { derivative_id: request.body.derivative_id } : {}),
              ...(request.body.restoration_run_id
                ? { restoration_run_id: request.body.restoration_run_id }
                : {})
            },
            method: computed.method,
            validityStatus: computed.validityStatus,
            warningsJson: computed.warnings,
            createdBy: auth.user.id
          })
          .returning();

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: project.workspaceId,
          actorUserId: auth.user.id,
          action: 'measurement.created',
          resourceType: 'measurement',
          resourceId: measurementId,
          detailsJson: {
            project_id: project.id,
            measurement_kind: request.body.measurement_kind,
            coordinate_space: computed.coordinateSpace,
            validity_status: computed.validityStatus,
            calibration_profile_id: selectedProfile?.id ?? null
          }
        });

        return created;
      });

      return reply.code(201).send(serializeMeasurement(inserted!));
    }
  );

  app.get(
    '/api/v1/projects/:projectId/measurements',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String() }),
        response: {
          200: MeasurementListResponseSchema,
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
        .from(measurements)
        .where(eq(measurements.projectId, project.id))
        .orderBy(desc(measurements.createdAt));

      return { measurements: rows.map(serializeMeasurement) };
    }
  );
};
