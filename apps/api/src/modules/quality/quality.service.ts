import crypto from 'node:crypto';
import type {
  CreateQualityProfileRequest,
  CreateRestorationProfileRequest,
  MediaDerivative,
  ProfileStatus,
  QualityAssessment,
  QualityProfile,
  QualityVerdict,
  RestorationOperation,
  RestorationProfile,
  RestorationRun,
  RestorationRunStatus
} from '@camera-intel/api-contracts';
import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import {
  auditEvents,
  jobInputs,
  type mediaAssets,
  mediaDerivatives,
  qualityAssessments,
  qualityProfiles,
  restorationProfiles,
  restorationRuns,
  taskPacks
} from '../../db/schema.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';
import {
  type MediaLifecycleService,
  serializeMediaDerivative
} from '../media/media-lifecycle.service.js';
import type { ResourceSlotsService } from '../runtime/resource-slots.service.js';
import type { TaskPackService } from '../task-packs/task-packs.service.js';
import {
  PythonQualityRestorationRunner,
  type QualityRestorationRunner
} from './quality-restoration.runner.js';

type DbExecutor = Pick<AppDb, 'select' | 'insert' | 'update' | 'execute'>;

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b)
    );
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function computeProfileSha256(payload: unknown): string {
  return crypto.createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

export function serializeQualityProfile(row: typeof qualityProfiles.$inferSelect): QualityProfile {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    task_pack_id: row.taskPackId,
    task_pack_version_id: row.taskPackVersionId,
    name: row.name,
    version: row.version,
    thresholds: row.thresholdsJson,
    profile_sha256: row.profileSha256,
    status: row.status as ProfileStatus,
    created_by_user_id: row.createdByUserId,
    created_at: row.createdAt.toISOString()
  };
}

export function serializeRestorationProfile(
  row: typeof restorationProfiles.$inferSelect
): RestorationProfile {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    name: row.name,
    version: row.version,
    operations_schema: row.operationsSchemaJson,
    allowed_for_quantitative_measurement: row.allowedForQuantitativeMeasurement,
    validation_evidence: row.validationEvidenceJson,
    profile_sha256: row.profileSha256,
    status: row.status as ProfileStatus,
    created_by_user_id: row.createdByUserId,
    created_at: row.createdAt.toISOString()
  };
}

export function serializeQualityAssessment(
  row: typeof qualityAssessments.$inferSelect
): QualityAssessment {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    asset_id: row.assetId,
    derivative_id: row.derivativeId,
    quality_profile_id: row.qualityProfileId,
    quality_profile_version: row.qualityProfileVersion,
    quality_profile_sha256: row.qualityProfileSha256,
    verdict: row.verdict as QualityVerdict,
    metrics: row.metricsJson,
    warnings: row.warningsJson as unknown as QualityAssessment['warnings'],
    recommendations: row.recommendationsJson as unknown as QualityAssessment['recommendations'],
    assessment_version: row.assessmentVersion,
    requested_by_user_id: row.requestedByUserId,
    created_at: row.createdAt.toISOString()
  };
}

export function serializeRestorationRun(row: typeof restorationRuns.$inferSelect): RestorationRun {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    source_asset_id: row.sourceAssetId,
    output_derivative_id: row.outputDerivativeId,
    restoration_profile_id: row.restorationProfileId,
    restoration_profile_version: row.restorationProfileVersion,
    restoration_profile_sha256: row.restorationProfileSha256,
    allowed_for_quantitative_measurement: row.allowedForQuantitativeMeasurement,
    parameters: row.parametersJson,
    algorithm_version: row.algorithmVersion,
    caution_flags: row.cautionFlagsJson,
    status: row.status as RestorationRunStatus,
    requested_by_user_id: row.requestedByUserId,
    error_code: row.errorCode,
    error_message: row.errorMessage,
    created_at: row.createdAt.toISOString(),
    finished_at: row.finishedAt ? row.finishedAt.toISOString() : null
  };
}

const BUILTIN_QUALITY_PROFILES: Array<{
  id: string;
  taskPackId: string;
  name: string;
  version: number;
  thresholds: Record<string, number>;
}> = [
  {
    id: 'qp_builtin_general_v1',
    taskPackId: 'baseline-inspection',
    name: 'default-general-inspection',
    version: 1,
    thresholds: {
      min_width: 16,
      min_height: 16,
      min_laplacian_var_warn: 40,
      min_laplacian_var_fail: 8,
      min_luminance_warn: 35,
      min_luminance_fail: 15,
      max_luminance_warn: 225,
      max_luminance_fail: 245,
      max_overexposed_ratio_warn: 0.15,
      max_glare_ratio_warn: 0.1,
      min_rms_contrast_warn: 15,
      max_noise_sigma_warn: 18,
      max_illumination_nonuniformity_warn: 35
    }
  },
  {
    id: 'qp_builtin_particle_v1',
    taskPackId: 'particle-inspection',
    name: 'particle-metrology-strict',
    version: 1,
    thresholds: {
      min_width: 64,
      min_height: 64,
      min_laplacian_var_warn: 75,
      min_laplacian_var_fail: 20,
      min_luminance_warn: 45,
      min_luminance_fail: 20,
      max_luminance_warn: 215,
      max_luminance_fail: 240,
      max_overexposed_ratio_warn: 0.08,
      max_glare_ratio_warn: 0.05,
      min_rms_contrast_warn: 20,
      max_noise_sigma_warn: 12,
      max_illumination_nonuniformity_warn: 25
    }
  }
];

const BUILTIN_RESTORATION_PROFILES: Array<{
  id: string;
  name: string;
  version: number;
  operations: RestorationOperation[];
  defaultParameters: Record<string, unknown>;
}> = [
  {
    id: 'rp_builtin_denoise_v1',
    name: 'preview-denoise-bilateral',
    version: 1,
    operations: ['denoise_bilateral'],
    defaultParameters: { bilateral_d: 7, sigma_color: 50, sigma_space: 50 }
  },
  {
    id: 'rp_builtin_clahe_v1',
    name: 'preview-clahe-contrast',
    version: 1,
    operations: ['clahe_contrast'],
    defaultParameters: { clip_limit: 2.0, tile_grid_size: 8 }
  },
  {
    id: 'rp_builtin_illum_v1',
    name: 'preview-illumination-normalize',
    version: 1,
    operations: ['illumination_normalize'],
    defaultParameters: { background_kernel: 51 }
  },
  {
    id: 'rp_builtin_unsharp_v1',
    name: 'preview-unsharp-clarity',
    version: 1,
    operations: ['unsharp_mask'],
    defaultParameters: { unsharp_sigma: 1.2, unsharp_amount: 1.0 }
  }
];

export class QualityService {
  private readonly runner: QualityRestorationRunner;

  constructor(
    private readonly db: AppDb,
    private readonly mediaStorage: MediaStorageAdapter,
    private readonly mediaLifecycle: MediaLifecycleService,
    private readonly resourceSlots: ResourceSlotsService,
    runner?: QualityRestorationRunner,
    private readonly taskPackService?: TaskPackService
  ) {
    this.runner = runner ?? new PythonQualityRestorationRunner();
  }

  async syncBuiltInProfiles(): Promise<void> {
    if (this.taskPackService) {
      await this.taskPackService.syncBuiltInPacks();
    }
    for (const qp of BUILTIN_QUALITY_PROFILES) {
      const packRows = await this.db
        .select({ id: taskPacks.id })
        .from(taskPacks)
        .where(eq(taskPacks.id, qp.taskPackId))
        .limit(1);
      if (!packRows[0]) {
        continue;
      }
      const sha256 = computeProfileSha256({
        kind: 'quality_profile',
        task_pack_id: qp.taskPackId,
        name: qp.name,
        version: qp.version,
        thresholds: qp.thresholds
      });
      await this.db
        .insert(qualityProfiles)
        .values({
          id: qp.id,
          workspaceId: null,
          taskPackId: qp.taskPackId,
          taskPackVersionId: null,
          name: qp.name,
          version: qp.version,
          thresholdsJson: qp.thresholds,
          profileSha256: sha256,
          status: 'active',
          createdByUserId: null
        })
        .onConflictDoNothing();
    }

    for (const rp of BUILTIN_RESTORATION_PROFILES) {
      const operationsSchema = {
        operations: rp.operations,
        default_parameters: rp.defaultParameters
      };
      const sha256 = computeProfileSha256({
        kind: 'restoration_profile',
        name: rp.name,
        version: rp.version,
        operations_schema: operationsSchema,
        allowed_for_quantitative_measurement: false
      });
      await this.db
        .insert(restorationProfiles)
        .values({
          id: rp.id,
          workspaceId: null,
          name: rp.name,
          version: rp.version,
          operationsSchemaJson: operationsSchema,
          allowedForQuantitativeMeasurement: false,
          validationEvidenceJson: {
            note: 'Visual preview only; unvalidated for planar_mm metrology'
          },
          profileSha256: sha256,
          status: 'active',
          createdByUserId: null
        })
        .onConflictDoNothing();
    }
  }

  async listQualityProfiles(workspaceId?: string): Promise<QualityProfile[]> {
    const existingGlobal = await this.db
      .select({ id: qualityProfiles.id })
      .from(qualityProfiles)
      .where(isNull(qualityProfiles.workspaceId))
      .limit(1);
    if (existingGlobal.length === 0) {
      await this.syncBuiltInProfiles();
    }
    const rows = await this.db
      .select()
      .from(qualityProfiles)
      .where(
        workspaceId
          ? or(isNull(qualityProfiles.workspaceId), eq(qualityProfiles.workspaceId, workspaceId))
          : isNull(qualityProfiles.workspaceId)
      )
      .orderBy(qualityProfiles.taskPackId, qualityProfiles.name, desc(qualityProfiles.version));
    return rows.map(serializeQualityProfile);
  }

  async listRestorationProfiles(workspaceId?: string): Promise<RestorationProfile[]> {
    const existingGlobal = await this.db
      .select({ id: restorationProfiles.id })
      .from(restorationProfiles)
      .where(isNull(restorationProfiles.workspaceId))
      .limit(1);
    if (existingGlobal.length === 0) {
      await this.syncBuiltInProfiles();
    }
    const rows = await this.db
      .select()
      .from(restorationProfiles)
      .where(
        workspaceId
          ? or(
              isNull(restorationProfiles.workspaceId),
              eq(restorationProfiles.workspaceId, workspaceId)
            )
          : isNull(restorationProfiles.workspaceId)
      )
      .orderBy(restorationProfiles.name, desc(restorationProfiles.version));
    return rows.map(serializeRestorationProfile);
  }

  async publishQualityProfile(
    input: CreateQualityProfileRequest,
    actorUserId: string
  ): Promise<QualityProfile> {
    const packRows = await this.db
      .select({ id: taskPacks.id })
      .from(taskPacks)
      .where(eq(taskPacks.id, input.task_pack_id.trim()))
      .limit(1);
    if (!packRows[0]) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', `Task pack '${input.task_pack_id}' not found`);
    }

    const name = input.name.trim();
    const created = await this.db.transaction(async (tx) => {
      const maxRes = await tx.execute<{ max_ver: number }>(sql`
        SELECT COALESCE(MAX(version), 0)::int AS max_ver
        FROM quality_profiles
        WHERE task_pack_id = ${input.task_pack_id.trim()}
          AND name = ${name}
      `);
      const nextVersion = Number(maxRes.rows[0]?.max_ver ?? 0) + 1;
      const profileSha256 = computeProfileSha256({
        kind: 'quality_profile',
        task_pack_id: input.task_pack_id.trim(),
        name,
        version: nextVersion,
        thresholds: input.thresholds
      });
      const id = `qp_${crypto.randomUUID()}`;
      const [inserted] = await tx
        .insert(qualityProfiles)
        .values({
          id,
          workspaceId: input.workspace_id,
          taskPackId: input.task_pack_id.trim(),
          taskPackVersionId: input.task_pack_version_id ?? null,
          name,
          version: nextVersion,
          thresholdsJson: input.thresholds,
          profileSha256,
          status: 'active',
          createdByUserId: actorUserId
        })
        .returning();

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: input.workspace_id,
        actorUserId,
        action: 'quality.profile.published',
        resourceType: 'quality_profile',
        resourceId: id,
        detailsJson: {
          name,
          version: nextVersion,
          profile_sha256: profileSha256
        }
      });

      return inserted!;
    });

    return serializeQualityProfile(created);
  }

  async publishRestorationProfile(
    input: CreateRestorationProfileRequest,
    actorUserId: string
  ): Promise<RestorationProfile> {
    const allowedQuant = input.allowed_for_quantitative_measurement === true;
    if (
      allowedQuant &&
      (!input.validation_evidence || Object.keys(input.validation_evidence).length === 0)
    ) {
      throw new AppError(
        400,
        'VALIDATION_EVIDENCE_REQUIRED',
        'Quantitative-allowed restoration profiles require documented validation_evidence'
      );
    }

    const name = input.name.trim();
    const operationsSchema = {
      operations: input.operations,
      default_parameters: input.default_parameters ?? {}
    };

    const created = await this.db.transaction(async (tx) => {
      const maxRes = await tx.execute<{ max_ver: number }>(sql`
        SELECT COALESCE(MAX(version), 0)::int AS max_ver
        FROM restoration_profiles
        WHERE name = ${name}
      `);
      const nextVersion = Number(maxRes.rows[0]?.max_ver ?? 0) + 1;
      const profileSha256 = computeProfileSha256({
        kind: 'restoration_profile',
        name,
        version: nextVersion,
        operations_schema: operationsSchema,
        allowed_for_quantitative_measurement: allowedQuant
      });
      const id = `rp_${crypto.randomUUID()}`;
      const [inserted] = await tx
        .insert(restorationProfiles)
        .values({
          id,
          workspaceId: input.workspace_id,
          name,
          version: nextVersion,
          operationsSchemaJson: operationsSchema,
          allowedForQuantitativeMeasurement: allowedQuant,
          validationEvidenceJson: input.validation_evidence ?? {},
          profileSha256,
          status: 'active',
          createdByUserId: actorUserId
        })
        .returning();

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: input.workspace_id,
        actorUserId,
        action: 'restoration.profile.published',
        resourceType: 'restoration_profile',
        resourceId: id,
        detailsJson: {
          name,
          version: nextVersion,
          allowed_for_quantitative_measurement: allowedQuant,
          profile_sha256: profileSha256
        }
      });

      return inserted!;
    });

    return serializeRestorationProfile(created);
  }

  async deprecateQualityProfile(
    profileId: string,
    workspaceIdsForAdmin: Set<string>,
    actorUserId: string
  ): Promise<QualityProfile> {
    const rows = await this.db
      .select()
      .from(qualityProfiles)
      .where(eq(qualityProfiles.id, profileId))
      .limit(1);
    const existing = rows[0];
    if (!existing) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Quality profile not found');
    }
    if (!existing.workspaceId) {
      throw new AppError(403, 'FORBIDDEN', 'Built-in global quality profiles cannot be deprecated');
    }
    if (!workspaceIdsForAdmin.has(existing.workspaceId)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Only workspace owners/admins can deprecate this profile'
      );
    }
    if (existing.status === 'deprecated') {
      return serializeQualityProfile(existing);
    }

    const [updated] = await this.db.transaction(async (tx) => {
      const saved = await tx
        .update(qualityProfiles)
        .set({ status: 'deprecated' })
        .where(eq(qualityProfiles.id, profileId))
        .returning();
      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: existing.workspaceId,
        actorUserId,
        action: 'quality.profile.deprecated',
        resourceType: 'quality_profile',
        resourceId: profileId,
        detailsJson: { version: existing.version }
      });
      return saved;
    });
    return serializeQualityProfile(updated!);
  }

  async deprecateRestorationProfile(
    profileId: string,
    workspaceIdsForAdmin: Set<string>,
    actorUserId: string
  ): Promise<RestorationProfile> {
    const rows = await this.db
      .select()
      .from(restorationProfiles)
      .where(eq(restorationProfiles.id, profileId))
      .limit(1);
    const existing = rows[0];
    if (!existing) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Restoration profile not found');
    }
    if (!existing.workspaceId) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Built-in global restoration profiles cannot be deprecated'
      );
    }
    if (!workspaceIdsForAdmin.has(existing.workspaceId)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Only workspace owners/admins can deprecate this profile'
      );
    }
    if (existing.status === 'deprecated') {
      return serializeRestorationProfile(existing);
    }

    const [updated] = await this.db.transaction(async (tx) => {
      const saved = await tx
        .update(restorationProfiles)
        .set({ status: 'deprecated' })
        .where(eq(restorationProfiles.id, profileId))
        .returning();
      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: existing.workspaceId,
        actorUserId,
        action: 'restoration.profile.deprecated',
        resourceType: 'restoration_profile',
        resourceId: profileId,
        detailsJson: { version: existing.version }
      });
      return saved;
    });
    return serializeRestorationProfile(updated!);
  }

  async assessAssetQuality(
    asset: typeof mediaAssets.$inferSelect,
    input: { qualityProfileId: string; derivativeId?: string | null },
    actorUserId: string
  ): Promise<QualityAssessment> {
    this.mediaLifecycle.requireVerifiedMediaAsset(asset);
    if (asset.assetKind !== 'image') {
      throw new AppError(
        400,
        'UNSUPPORTED_MEDIA_TYPE',
        'Classical quality assessment currently supports image assets'
      );
    }

    const profileRows = await this.db
      .select()
      .from(qualityProfiles)
      .where(
        and(
          eq(qualityProfiles.id, input.qualityProfileId),
          or(
            isNull(qualityProfiles.workspaceId),
            eq(qualityProfiles.workspaceId, asset.workspaceId)
          )
        )
      )
      .limit(1);
    const profile = profileRows[0];
    if (!profile) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Quality profile not found');
    }
    if (profile.status !== 'active') {
      throw new AppError(409, 'PROFILE_DEPRECATED', 'Quality profile is deprecated');
    }

    let targetStorageKey = asset.storageKey;
    let targetDerivativeId: string | null = null;
    if (input.derivativeId) {
      const drvRows = await this.db
        .select()
        .from(mediaDerivatives)
        .where(
          and(
            eq(mediaDerivatives.id, input.derivativeId),
            eq(mediaDerivatives.sourceAssetId, asset.id)
          )
        )
        .limit(1);
      const drv = drvRows[0];
      if (!drv || drv.status !== 'ready' || !drv.storageKey) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Ready derivative not found on asset');
      }
      targetStorageKey = drv.storageKey;
      targetDerivativeId = drv.id;
    }

    const assessmentId = `qa_${crypto.randomUUID()}`;
    const leaseToken = `qalease_${crypto.randomUUID()}`;
    const slot = await this.db.transaction(async (tx) => {
      await this.resourceSlots.reclaimExpiredSlots(tx);
      return this.resourceSlots.acquireSlot(tx, {
        slotClass: 'lightweight_media',
        ownerJobId: assessmentId,
        ownerJobKind: 'quality_assessment',
        workerId: 'api-quality-assessor',
        leaseToken,
        leaseSeconds: 30
      });
    });

    if (!slot) {
      throw new AppError(429, 'RESOURCE_BUSY', 'Lightweight media resource slots are busy; retry');
    }

    try {
      const absPath = this.mediaStorage.resolveAbsolutePath(targetStorageKey);
      const result = await this.runner.assessQuality(absPath, profile.thresholdsJson);
      if (!result.ok) {
        throw new AppError(422, result.error_code, result.error_message);
      }

      const [saved] = await this.db.transaction(async (tx) => {
        const rows = await tx
          .insert(qualityAssessments)
          .values({
            id: assessmentId,
            workspaceId: asset.workspaceId,
            projectId: asset.projectId,
            assetId: asset.id,
            derivativeId: targetDerivativeId,
            qualityProfileId: profile.id,
            qualityProfileVersion: profile.version,
            qualityProfileSha256: profile.profileSha256,
            verdict: result.verdict,
            metricsJson: result.metrics,
            warningsJson: result.warnings as unknown as Array<Record<string, unknown>>,
            recommendationsJson: result.recommendations as unknown as Array<
              Record<string, unknown>
            >,
            assessmentVersion: result.assessment_version,
            requestedByUserId: actorUserId
          })
          .returning();

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: asset.workspaceId,
          actorUserId,
          action: 'media.quality.assessed',
          resourceType: 'quality_assessment',
          resourceId: assessmentId,
          detailsJson: {
            asset_id: asset.id,
            derivative_id: targetDerivativeId,
            quality_profile_id: profile.id,
            quality_profile_version: profile.version,
            verdict: result.verdict
          }
        });

        return rows;
      });

      return serializeQualityAssessment(saved!);
    } finally {
      await this.db.transaction(async (tx) => {
        await this.resourceSlots.releaseSlot(tx, {
          ownerJobId: assessmentId,
          workerId: 'api-quality-assessor',
          leaseToken
        });
      });
    }
  }

  async listAssetQualityAssessments(assetId: string): Promise<QualityAssessment[]> {
    const rows = await this.db
      .select()
      .from(qualityAssessments)
      .where(eq(qualityAssessments.assetId, assetId))
      .orderBy(desc(qualityAssessments.createdAt));
    return rows.map(serializeQualityAssessment);
  }

  async runControlledRestoration(
    asset: typeof mediaAssets.$inferSelect,
    input: { restorationProfileId: string; parameters?: Record<string, unknown> },
    actorUserId: string
  ): Promise<{ run: RestorationRun; derivative: MediaDerivative }> {
    this.mediaLifecycle.requireVerifiedMediaAsset(asset);
    if (asset.assetKind !== 'image') {
      throw new AppError(
        400,
        'UNSUPPORTED_MEDIA_TYPE',
        'Controlled restoration supports image assets only'
      );
    }

    const profileRows = await this.db
      .select()
      .from(restorationProfiles)
      .where(
        and(
          eq(restorationProfiles.id, input.restorationProfileId),
          or(
            isNull(restorationProfiles.workspaceId),
            eq(restorationProfiles.workspaceId, asset.workspaceId)
          )
        )
      )
      .limit(1);
    const profile = profileRows[0];
    if (!profile) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Restoration profile not found');
    }
    if (profile.status !== 'active') {
      throw new AppError(409, 'PROFILE_DEPRECATED', 'Restoration profile is deprecated');
    }

    const rawOps = profile.operationsSchemaJson.operations;
    const operations = Array.isArray(rawOps)
      ? rawOps.filter((x): x is string => typeof x === 'string')
      : [];
    const defaultParams =
      profile.operationsSchemaJson.default_parameters &&
      typeof profile.operationsSchemaJson.default_parameters === 'object'
        ? (profile.operationsSchemaJson.default_parameters as Record<string, unknown>)
        : {};
    const mergedParams = { ...defaultParams, ...(input.parameters ?? {}) };

    const derivativeId = `drv_${crypto.randomUUID()}`;
    const runId = `rrun_${crypto.randomUUID()}`;
    const leaseToken = `rrlease_${crypto.randomUUID()}`;

    const slot = await this.db.transaction(async (tx) => {
      await this.resourceSlots.reclaimExpiredSlots(tx);
      const acquired = await this.resourceSlots.acquireSlot(tx, {
        slotClass: 'lightweight_media',
        ownerJobId: runId,
        ownerJobKind: 'restoration_run',
        workerId: 'api-restoration-runner',
        leaseToken,
        leaseSeconds: 45
      });
      if (!acquired) {
        return null;
      }

      await tx.insert(mediaDerivatives).values({
        id: derivativeId,
        sourceAssetId: asset.id,
        derivativeKind: 'enhanced',
        status: 'processing',
        storageKey: null,
        mimeType: 'image/png',
        byteSize: null,
        sha256: null,
        transformVersion: `${profile.name}@v${profile.version}`,
        parametersJson: mergedParams,
        workerId: 'api-restoration-runner',
        leaseToken,
        attempt: 1,
        maxAttempts: 1
      });

      await tx.insert(restorationRuns).values({
        id: runId,
        workspaceId: asset.workspaceId,
        projectId: asset.projectId,
        sourceAssetId: asset.id,
        outputDerivativeId: derivativeId,
        restorationProfileId: profile.id,
        restorationProfileVersion: profile.version,
        restorationProfileSha256: profile.profileSha256,
        allowedForQuantitativeMeasurement: profile.allowedForQuantitativeMeasurement,
        parametersJson: mergedParams,
        algorithmVersion: 'p16-restoration-v1',
        cautionFlagsJson: [],
        status: 'processing',
        requestedByUserId: actorUserId
      });

      return acquired;
    });

    if (!slot) {
      throw new AppError(429, 'RESOURCE_BUSY', 'Lightweight media resource slots are busy; retry');
    }

    const tempOutPath = this.mediaStorage.createTempFilePath(runId, 'png');
    const derivativeKey = this.mediaStorage.buildDerivativeKey(derivativeId, 'enhanced', 'png');

    try {
      const srcAbsPath = this.mediaStorage.resolveAbsolutePath(asset.storageKey);
      const outcome = await this.runner.applyRestoration(
        srcAbsPath,
        tempOutPath,
        operations,
        mergedParams
      );

      if (!outcome.ok) {
        await this.mediaStorage.unlinkAbsoluteIfExists(tempOutPath);
        await this.db.transaction(async (tx) => {
          await tx
            .update(mediaDerivatives)
            .set({
              status: 'failed',
              leaseToken: null,
              errorCode: outcome.error_code,
              errorMessage: outcome.error_message,
              finishedAt: new Date(),
              updatedAt: new Date()
            })
            .where(eq(mediaDerivatives.id, derivativeId));
          await tx
            .update(restorationRuns)
            .set({
              status: 'failed',
              errorCode: outcome.error_code,
              errorMessage: outcome.error_message,
              finishedAt: new Date()
            })
            .where(eq(restorationRuns.id, runId));
        });
        throw new AppError(422, outcome.error_code, outcome.error_message);
      }

      const moved = await this.mediaStorage.writeDerivativeFromTempAtomic(
        tempOutPath,
        derivativeKey
      );

      const cautionFlags = [
        ...outcome.caution_flags,
        ...(profile.allowedForQuantitativeMeasurement
          ? []
          : ['not_validated_for_quantitative_planar_mm_measurement'])
      ];

      const committed = await this.db.transaction(async (tx) => {
        await this.resourceSlots.assertActiveSlotLease(tx, {
          ownerJobId: runId,
          workerId: 'api-restoration-runner',
          leaseToken
        });

        const [savedDeriv] = await tx
          .update(mediaDerivatives)
          .set({
            status: 'ready',
            storageKey: derivativeKey,
            mimeType: outcome.mime_type,
            byteSize: moved.byteSize,
            sha256: moved.sha256,
            leaseToken: null,
            finishedAt: new Date(),
            updatedAt: new Date(),
            parametersJson: {
              ...mergedParams,
              before_metrics: outcome.before_metrics,
              after_metrics: outcome.after_metrics,
              psnr_vs_original_db: outcome.psnr_vs_original_db,
              mean_abs_diff: outcome.mean_abs_diff
            }
          })
          .where(eq(mediaDerivatives.id, derivativeId))
          .returning();

        const [savedRun] = await tx
          .update(restorationRuns)
          .set({
            status: 'succeeded',
            algorithmVersion: outcome.algorithm_version,
            cautionFlagsJson: cautionFlags,
            parametersJson: {
              ...mergedParams,
              before_metrics: outcome.before_metrics,
              after_metrics: outcome.after_metrics,
              psnr_vs_original_db: outcome.psnr_vs_original_db,
              mean_abs_diff: outcome.mean_abs_diff
            },
            finishedAt: new Date()
          })
          .where(eq(restorationRuns.id, runId))
          .returning();

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: asset.workspaceId,
          actorUserId,
          action: 'media.restoration.completed',
          resourceType: 'restoration_run',
          resourceId: runId,
          detailsJson: {
            source_asset_id: asset.id,
            output_derivative_id: derivativeId,
            restoration_profile_id: profile.id,
            restoration_profile_version: profile.version,
            allowed_for_quantitative_measurement: profile.allowedForQuantitativeMeasurement,
            psnr_vs_original_db: outcome.psnr_vs_original_db
          }
        });

        return { savedRun: savedRun!, savedDeriv: savedDeriv! };
      });

      return {
        run: serializeRestorationRun(committed.savedRun),
        derivative: serializeMediaDerivative(committed.savedDeriv)
      };
    } catch (err) {
      await this.mediaStorage.unlinkAbsoluteIfExists(tempOutPath);
      if (err instanceof AppError) {
        throw err;
      }
      await this.mediaStorage.unlinkIfExists(derivativeKey);
      throw err;
    } finally {
      await this.db.transaction(async (tx) => {
        await this.resourceSlots.releaseSlot(tx, {
          ownerJobId: runId,
          workerId: 'api-restoration-runner',
          leaseToken
        });
      });
    }
  }

  async listAssetRestorationRuns(assetId: string): Promise<RestorationRun[]> {
    const rows = await this.db
      .select()
      .from(restorationRuns)
      .where(eq(restorationRuns.sourceAssetId, assetId))
      .orderBy(desc(restorationRuns.createdAt));
    return rows.map(serializeRestorationRun);
  }

  /**
   * Quantitative metrology safety gate: refuses physical `planar_mm` measurements on
   * unvalidated restoration derivatives (`allowed_for_quantitative_measurement = false`).
   */
  async assertQuantitativeMeasurementAllowed(
    db: DbExecutor,
    refs: {
      derivativeId?: string | null;
      restorationRunId?: string | null;
      resultId?: string | null;
    }
  ): Promise<void> {
    const runIdsToCheck: string[] = [];
    if (refs.restorationRunId) {
      runIdsToCheck.push(refs.restorationRunId);
    }

    if (refs.resultId) {
      const linkedInputs = await db
        .select({
          inputDerivativeId: jobInputs.inputDerivativeId,
          restorationRunId: jobInputs.restorationRunId
        })
        .from(jobInputs)
        .innerJoin(
          sql`analysis_results`,
          sql`analysis_results.job_id = ${jobInputs.jobId} AND analysis_results.id = ${refs.resultId}`
        );
      for (const item of linkedInputs) {
        if (item.restorationRunId) {
          runIdsToCheck.push(item.restorationRunId);
        }
        if (item.inputDerivativeId && !refs.derivativeId) {
          await this.assertQuantitativeMeasurementAllowed(db, {
            derivativeId: item.inputDerivativeId
          });
        }
      }
    }

    if (refs.derivativeId) {
      const drvRows = await db
        .select()
        .from(mediaDerivatives)
        .where(eq(mediaDerivatives.id, refs.derivativeId))
        .limit(1);
      const drv = drvRows[0];
      if (!drv) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Referenced derivative not found');
      }
      const linkedRuns = await db
        .select()
        .from(restorationRuns)
        .where(eq(restorationRuns.outputDerivativeId, drv.id))
        .limit(1);
      if (linkedRuns[0]) {
        if (!linkedRuns[0].allowedForQuantitativeMeasurement) {
          throw new AppError(
            422,
            'INVALID_UNVALIDATED_RESTORATION',
            `Restored derivative '${drv.id}' was produced by restoration profile v${linkedRuns[0].restorationProfileVersion} which is NOT validated for quantitative physical measurements`
          );
        }
      } else if (drv.derivativeKind === 'enhanced') {
        throw new AppError(
          422,
          'INVALID_UNVALIDATED_RESTORATION',
          `Enhanced derivative '${drv.id}' lacks a validated restoration profile and cannot be used for physical measurements`
        );
      }
    }

    for (const runId of runIdsToCheck) {
      const runRows = await db
        .select()
        .from(restorationRuns)
        .where(eq(restorationRuns.id, runId))
        .limit(1);
      const run = runRows[0];
      if (!run) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Referenced restoration run not found');
      }
      if (!run.allowedForQuantitativeMeasurement) {
        throw new AppError(
          422,
          'INVALID_UNVALIDATED_RESTORATION',
          `Restoration run '${run.id}' is marked allowed_for_quantitative_measurement=false and cannot produce calibrated physical measurements`
        );
      }
    }
  }
}
