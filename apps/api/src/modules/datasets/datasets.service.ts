import crypto from 'node:crypto';
import type {
  AssetAnnotation,
  AssetPilotMetadataResponse,
  CocoAnnotation,
  CocoCategory,
  CocoDatasetBundle,
  CocoImage,
  CocoImportRequest,
  CocoImportResponse,
  CreateAssetAnnotationRequest,
  CreateDatasetVersionRequest,
  CreateTrainingAuthorizationRequest,
  CreateTrainingDatasetRequest,
  DatasetComplianceEvent,
  DatasetComplianceStatus,
  DatasetProblemType,
  DatasetSplit,
  DatasetVersionDetailResponse,
  DatasetVersionStatus,
  MediaAcquisitionGroup,
  NearDuplicateReview,
  OpenCvGrabCutAssistRequest,
  OpenCvGrabCutAssistResponse,
  PhysicalReferenceRecord,
  PilotDataSource,
  PilotDatasetReadinessReport,
  PilotReadinessChecklistItem,
  ResolveNearDuplicateRequest,
  SnapshotIntegrityVerification,
  SplitConfig,
  TrainingAuthorization,
  TrainingAuthorizationResolution,
  TrainingDataset,
  TrainingDatasetSample,
  TrainingDatasetVersion,
  TrainingEligibilityRecord,
  TrainingEligibilityStatus,
  UpdateAssetPilotMetadataRequest,
  UpsertAcquisitionGroupRequest,
  WorkspaceRole
} from '@camera-intel/api-contracts';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import {
  assetAnnotationVersions,
  assetAnnotations,
  auditEvents,
  captureSessions,
  datasetComplianceEvents,
  datasetComplianceStatus,
  datasetNearDuplicateReviews,
  mediaAcquisitionGroups,
  mediaAssets,
  mediaPerceptualHashes,
  qualityAssessments,
  trainingAuthorizations,
  trainingDatasetSamples,
  trainingDatasetVersions,
  trainingDatasets,
  trainingEligibilityEvents,
  trainingEligibilityRecords
} from '../../db/schema.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';
import {
  type DbExecutor,
  type DeletionBlockerProvider,
  type PurgeExceptionHook,
  classifyAssetVerification
} from '../media/media-lifecycle.service.js';
import {
  allowedAnnotationTypesForProblem,
  validateAnnotationPayloadForProblem
} from './annotation-validation.js';
import {
  type PerceptualHashRunner,
  PythonPerceptualHashRunner,
  comparePerceptualSignatures
} from './perceptual-hash.runner.js';
import {
  buildDatasetSnapshotManifest,
  canonicalJsonSha256,
  canonicalJsonStringify
} from './snapshot-hash.js';

const DEFAULT_SPLIT_CONFIG: SplitConfig = {
  train_ratio: 0.7,
  val_ratio: 0.15,
  test_ratio: 0.15,
  seed: 42,
  near_duplicate_hamming_threshold: 8,
  require_verified_annotation: true
};

function scopeRank(scopeType: string): number {
  if (scopeType === 'asset') return 3;
  if (scopeType === 'capture_session') return 2;
  return 1;
}

function serializeAuthorization(
  row: typeof trainingAuthorizations.$inferSelect
): TrainingAuthorization {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    scope_type: row.scopeType as TrainingAuthorization['scope_type'],
    target_asset_id: row.targetAssetId,
    target_project_id: row.targetProjectId,
    target_capture_session_id: row.targetCaptureSessionId,
    authorized_basis: row.authorizedBasis,
    source_reference: row.sourceReference,
    allowed_purposes: row.allowedPurposesJson ?? ['model_training'],
    supersedes_authorization_id: row.supersedesAuthorizationId,
    granted_by_user_id: row.grantedByUserId,
    granted_at: row.grantedAt.toISOString(),
    expires_at: row.expiresAt ? row.expiresAt.toISOString() : null,
    status: row.status as TrainingAuthorization['status'],
    withdrawn_by_user_id: row.withdrawnByUserId,
    withdrawn_at: row.withdrawnAt ? row.withdrawnAt.toISOString() : null,
    withdrawal_reason: row.withdrawalReason
  };
}

function serializeEligibilityRecord(
  row: typeof trainingEligibilityRecords.$inferSelect
): TrainingEligibilityRecord {
  return {
    id: row.id,
    asset_id: row.assetId,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    authorization_id: row.authorizationId,
    status: row.status as TrainingEligibilityStatus,
    reason: row.reason,
    changed_by_user_id: row.changedByUserId,
    updated_at: row.updatedAt.toISOString()
  };
}

function serializeAnnotation(
  row: typeof assetAnnotations.$inferSelect,
  latestVersionId: string | null
): AssetAnnotation {
  return {
    id: row.id,
    asset_id: row.assetId,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    annotation_type: row.annotationType as AssetAnnotation['annotation_type'],
    source_origin: row.sourceOrigin as AssetAnnotation['source_origin'],
    verification_status: row.verificationStatus as AssetAnnotation['verification_status'],
    current_version: row.currentVersion,
    latest_version_id: latestVersionId,
    payload: row.payloadJson ?? {},
    payload_sha256: row.payloadSha256,
    author_user_id: row.authorUserId,
    verified_by_user_id: row.verifiedByUserId,
    verified_at: row.verifiedAt ? row.verifiedAt.toISOString() : null,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString()
  };
}

function serializeAcquisitionGroup(
  row: typeof mediaAcquisitionGroups.$inferSelect
): MediaAcquisitionGroup {
  return {
    asset_id: row.assetId,
    workspace_id: row.workspaceId,
    specimen_id: row.specimenId,
    scene_id: row.sceneId,
    site_id: row.siteId,
    acquisition_group_key: row.acquisitionGroupKey,
    grouping_source: row.groupingSource as MediaAcquisitionGroup['grouping_source'],
    updated_by_user_id: row.updatedByUserId,
    updated_at: row.updatedAt.toISOString()
  };
}

function serializeDataset(row: typeof trainingDatasets.$inferSelect): TrainingDataset {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    name: row.name,
    problem_type: row.problemType as DatasetProblemType,
    description: row.description,
    created_by_user_id: row.createdByUserId,
    created_at: row.createdAt.toISOString()
  };
}

function serializeComplianceStatus(
  row: typeof datasetComplianceStatus.$inferSelect
): DatasetComplianceStatus {
  return {
    dataset_version_id: row.datasetVersionId,
    workspace_id: row.workspaceId,
    compliance_state: row.complianceState as DatasetComplianceStatus['compliance_state'],
    withdrawn_asset_count: row.withdrawnAssetCount,
    last_event_at: row.lastEventAt ? row.lastEventAt.toISOString() : null,
    updated_at: row.updatedAt.toISOString()
  };
}

function serializeComplianceEvent(
  row: typeof datasetComplianceEvents.$inferSelect
): DatasetComplianceEvent {
  return {
    id: row.id,
    dataset_version_id: row.datasetVersionId,
    workspace_id: row.workspaceId,
    event_type: row.eventType as DatasetComplianceEvent['event_type'],
    affected_asset_id: row.affectedAssetId,
    authorization_id: row.authorizationId,
    actor_user_id: row.actorUserId,
    details: row.detailsJson ?? {},
    created_at: row.createdAt.toISOString()
  };
}

function serializeDatasetVersion(
  row: typeof trainingDatasetVersions.$inferSelect,
  complianceRow: typeof datasetComplianceStatus.$inferSelect | null
): TrainingDatasetVersion {
  return {
    id: row.id,
    dataset_id: row.datasetId,
    workspace_id: row.workspaceId,
    version: row.version,
    status: row.status as DatasetVersionStatus,
    split_config: {
      ...DEFAULT_SPLIT_CONFIG,
      ...(row.splitConfigJson as Partial<SplitConfig>)
    },
    class_distribution: row.classDistributionJson ?? {},
    quality_distribution: row.qualityDistributionJson ?? {},
    leakage_audit: row.leakageAuditJson ?? {},
    snapshot_sha256: row.snapshotSha256,
    published_by_user_id: row.publishedByUserId,
    published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
    created_at: row.createdAt.toISOString(),
    compliance_status: complianceRow ? serializeComplianceStatus(complianceRow) : null
  };
}

function serializeSample(row: typeof trainingDatasetSamples.$inferSelect): TrainingDatasetSample {
  return {
    dataset_version_id: row.datasetVersionId,
    asset_id: row.assetId,
    input_source_type: 'original',
    asset_sha256: row.assetSha256,
    annotation_version_id: row.annotationVersionId,
    annotation_payload_sha256: row.annotationPayloadSha256,
    authorization_id: row.authorizationId,
    acquisition_group_key: row.acquisitionGroupKey,
    split: row.split as DatasetSplit | null,
    excluded_reason: row.excludedReason,
    created_at: row.createdAt.toISOString()
  };
}

function serializeNearDuplicateReview(
  row: typeof datasetNearDuplicateReviews.$inferSelect
): NearDuplicateReview {
  return {
    id: row.id,
    dataset_version_id: row.datasetVersionId,
    left_asset_id: row.leftAssetId,
    right_asset_id: row.rightAssetId,
    metric_name: row.metricName,
    distance_score: row.distanceScore,
    details: row.detailsJson ?? {},
    resolution_status: row.resolutionStatus as NearDuplicateReview['resolution_status'],
    reviewed_by_user_id: row.reviewedByUserId,
    reviewed_at: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    rationale: row.rationale,
    created_at: row.createdAt.toISOString()
  };
}

function assignGroupSplits(groupKeys: string[], config: SplitConfig): Map<string, DatasetSplit> {
  const uniqueGroups = Array.from(new Set(groupKeys));
  const sortedBySeed = uniqueGroups
    .map((groupKey) => ({
      groupKey,
      digest: crypto.createHash('sha256').update(`${config.seed}:${groupKey}`, 'utf8').digest('hex')
    }))
    .sort((a, b) => (a.digest < b.digest ? -1 : a.digest > b.digest ? 1 : 0))
    .map((entry) => entry.groupKey);

  const n = sortedBySeed.length;
  const result = new Map<string, DatasetSplit>();
  if (n === 0) return result;

  const totalRatio = config.train_ratio + config.val_ratio + config.test_ratio;
  const rTrain = totalRatio > 0 ? config.train_ratio / totalRatio : 1;
  const rVal = totalRatio > 0 ? config.val_ratio / totalRatio : 0;
  const rTest = totalRatio > 0 ? config.test_ratio / totalRatio : 0;

  let trainCount = Math.floor(n * rTrain);
  let valCount = Math.floor(n * rVal);
  let testCount = Math.floor(n * rTest);

  // Largest-remainder apportionment to allocate exact total n across active splits
  const remainders: Array<{ split: DatasetSplit; frac: number }> = (
    [
      { split: 'train', frac: n * rTrain - trainCount },
      { split: 'val', frac: n * rVal - valCount },
      { split: 'test', frac: n * rTest - testCount }
    ] as Array<{ split: DatasetSplit; frac: number }>
  ).sort((a, b) => b.frac - a.frac);

  let remaining = n - (trainCount + valCount + testCount);
  for (const r of remainders) {
    if (remaining <= 0) break;
    if (r.split === 'train') trainCount += 1;
    else if (r.split === 'val' && rVal > 0) valCount += 1;
    else if (r.split === 'test' && rTest > 0) testCount += 1;
    else trainCount += 1;
    remaining -= 1;
  }

  // Ensure val and test each get >= 1 group when ratios > 0 and n >= activeSplits
  const activeSplits = (rTrain > 0 ? 1 : 0) + (rVal > 0 ? 1 : 0) + (rTest > 0 ? 1 : 0);
  if (n >= activeSplits) {
    if (rVal > 0 && valCount === 0 && trainCount > 1) {
      valCount = 1;
      trainCount -= 1;
    }
    if (rTest > 0 && testCount === 0 && trainCount > 1) {
      testCount = 1;
      trainCount -= 1;
    }
  }

  for (let i = 0; i < sortedBySeed.length; i += 1) {
    const groupKey = sortedBySeed[i]!;
    if (i < trainCount) {
      result.set(groupKey, 'train');
    } else if (i < trainCount + valCount) {
      result.set(groupKey, 'val');
    } else {
      result.set(groupKey, 'test');
    }
  }
  return result;
}

export class DatasetsService {
  private readonly perceptualHashRunner: PerceptualHashRunner;

  constructor(
    private readonly db: AppDb,
    private readonly mediaStorage: MediaStorageAdapter,
    perceptualHashRunner?: PerceptualHashRunner
  ) {
    this.perceptualHashRunner = perceptualHashRunner ?? new PythonPerceptualHashRunner();
  }

  private assertVerifiedOriginalReady(asset: typeof mediaAssets.$inferSelect): void {
    const cls = classifyAssetVerification(asset);
    if (cls === 'legacy_unverified') {
      throw new AppError(
        409,
        'ASSET_REQUIRES_VERIFICATION',
        'Legacy media asset must pass structural verification before dataset or annotation operations'
      );
    }
    if (cls !== 'verified') {
      throw new AppError(
        409,
        'ASSET_NOT_READY',
        `Media asset ${asset.id} is not in verified ready state (${cls})`
      );
    }
  }

  async resolveAssetTrainingAuthorization(
    executor: DbExecutor,
    asset: typeof mediaAssets.$inferSelect,
    purpose = 'model_training'
  ): Promise<TrainingAuthorizationResolution> {
    const failures: string[] = [];
    const cls = classifyAssetVerification(asset);
    if (cls !== 'verified') {
      failures.push(`asset_verification:${cls}`);
    }
    if (asset.assetKind !== 'image') {
      failures.push(`unsupported_asset_kind:${asset.assetKind}`);
    }
    if (asset.retentionMode === 'ephemeral') {
      failures.push('retention_mode:ephemeral');
    }

    const rows = await executor.execute<{
      id: string;
      scope_type: string;
      target_asset_id: string | null;
      target_project_id: string | null;
      target_capture_session_id: string | null;
      allowed_purposes_json: unknown;
      supersedes_authorization_id: string | null;
      granted_at: Date;
      withdrawn_at: Date | null;
      status: string;
      is_expired: boolean;
    }>(sql`
      SELECT
        id,
        scope_type,
        target_asset_id,
        target_project_id,
        target_capture_session_id,
        allowed_purposes_json,
        supersedes_authorization_id,
        granted_at,
        withdrawn_at,
        status,
        (expires_at IS NOT NULL AND expires_at <= NOW()) AS is_expired
      FROM training_authorizations
      WHERE workspace_id = ${asset.workspaceId}
        AND project_id = ${asset.projectId}
        AND (
          (scope_type = 'asset' AND target_asset_id = ${asset.id}) OR
          (scope_type = 'project' AND target_project_id = ${asset.projectId}) OR
          (${asset.captureSessionId !== null} AND scope_type = 'capture_session' AND target_capture_session_id = ${asset.captureSessionId})
        )
    `);

    const byId = new Map(rows.rows.map((r) => [r.id, r]));
    const activeGrants = rows.rows.filter(
      (r) =>
        r.status === 'active' &&
        !r.is_expired &&
        Array.isArray(r.allowed_purposes_json) &&
        r.allowed_purposes_json.includes(purpose)
    );

    // A withdrawn authorization is superseded for this asset ONLY by a strictly newer
    // active non-expired grant at >= withdrawn scope level citing supersedes_authorization_id.
    const supersededWithdrawnIds = new Set<string>();
    for (const grant of activeGrants) {
      if (!grant.supersedes_authorization_id) continue;
      const withdrawn = byId.get(grant.supersedes_authorization_id);
      if (!withdrawn || withdrawn.status !== 'withdrawn') continue;
      const withdrawTime = withdrawn.withdrawn_at ?? withdrawn.granted_at;
      if (
        scopeRank(grant.scope_type) >= scopeRank(withdrawn.scope_type) &&
        new Date(grant.granted_at).getTime() > new Date(withdrawTime).getTime()
      ) {
        supersededWithdrawnIds.add(withdrawn.id);
      }
    }

    for (const level of [3, 2, 1]) {
      const scopeName = level === 3 ? 'asset' : level === 2 ? 'capture_session' : 'project';
      const atLevel = rows.rows.filter((r) => r.scope_type === scopeName);

      // Fail-closed withdrawal check at level L (also beats same-level active grants unless superseded)
      const unsupersededWithdrawal = atLevel.find(
        (r) => r.status === 'withdrawn' && !supersededWithdrawnIds.has(r.id)
      );
      if (unsupersededWithdrawal) {
        return {
          authorized: false,
          decision_reason: 'withdrawn',
          winning_authorization_id: null,
          winning_scope_type: null,
          blocking_withdrawal_id: unsupersededWithdrawal.id,
          preconditions_met: failures.length === 0,
          precondition_failures: failures
        };
      }

      const matchingActive = atLevel
        .filter(
          (r) =>
            r.status === 'active' &&
            !r.is_expired &&
            Array.isArray(r.allowed_purposes_json) &&
            r.allowed_purposes_json.includes(purpose)
        )
        .sort((a, b) => {
          const dt = new Date(b.granted_at).getTime() - new Date(a.granted_at).getTime();
          if (dt !== 0) return dt;
          return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
        });

      if (matchingActive[0]) {
        return {
          authorized: failures.length === 0,
          decision_reason: failures.length === 0 ? 'authorized' : 'preconditions_failed',
          winning_authorization_id: matchingActive[0].id,
          winning_scope_type: scopeName,
          blocking_withdrawal_id: null,
          preconditions_met: failures.length === 0,
          precondition_failures: failures
        };
      }
    }

    return {
      authorized: false,
      decision_reason: 'no_active_authorization',
      winning_authorization_id: null,
      winning_scope_type: null,
      blocking_withdrawal_id: null,
      preconditions_met: failures.length === 0,
      precondition_failures: failures
    };
  }

  async refreshAssetEligibility(
    executor: DbExecutor,
    asset: typeof mediaAssets.$inferSelect,
    actorUserId: string | null,
    purpose = 'model_training'
  ): Promise<TrainingEligibilityRecord> {
    const resolution = await this.resolveAssetTrainingAuthorization(executor, asset, purpose);

    const verifiedAnnotations = await executor
      .select()
      .from(assetAnnotations)
      .where(
        and(
          eq(assetAnnotations.assetId, asset.id),
          inArray(assetAnnotations.verificationStatus, ['verified', 'approved'])
        )
      )
      .limit(1);

    const anyAnnotations = await executor
      .select()
      .from(assetAnnotations)
      .where(eq(assetAnnotations.assetId, asset.id))
      .limit(1);

    let nextStatus: TrainingEligibilityStatus;
    let reason: string;

    if (resolution.decision_reason === 'withdrawn') {
      nextStatus = 'withdrawn';
      reason = `Withdrawn by authorization ${resolution.blocking_withdrawal_id}`;
    } else if (!resolution.preconditions_met) {
      nextStatus = 'not_eligible';
      reason = resolution.precondition_failures.join(', ');
    } else if (!resolution.authorized || !resolution.winning_authorization_id) {
      nextStatus = 'not_eligible';
      reason = resolution.decision_reason;
    } else if (verifiedAnnotations[0]) {
      nextStatus = 'approved';
      reason = `Authorized (${resolution.winning_scope_type}) with verified annotation`;
    } else if (anyAnnotations[0]) {
      nextStatus = 'awaiting_verification';
      reason = `Authorized (${resolution.winning_scope_type}); annotation awaiting verification/approval`;
    } else {
      nextStatus = 'awaiting_annotation';
      reason = `Authorized (${resolution.winning_scope_type}); waiting for annotation`;
    }

    const existingRows = await executor
      .select()
      .from(trainingEligibilityRecords)
      .where(eq(trainingEligibilityRecords.assetId, asset.id))
      .limit(1);
    const existing = existingRows[0];

    let recordId = existing?.id;
    let savedRow: typeof trainingEligibilityRecords.$inferSelect;
    if (!existing) {
      recordId = `telig_${crypto.randomUUID()}`;
      const [inserted] = await executor
        .insert(trainingEligibilityRecords)
        .values({
          id: recordId,
          assetId: asset.id,
          workspaceId: asset.workspaceId,
          projectId: asset.projectId,
          authorizationId: resolution.winning_authorization_id,
          status: nextStatus,
          reason,
          changedByUserId: actorUserId
        })
        .returning();
      savedRow = inserted!;
    } else {
      const [updated] = await executor
        .update(trainingEligibilityRecords)
        .set({
          authorizationId: resolution.winning_authorization_id,
          status: nextStatus,
          reason,
          changedByUserId: actorUserId,
          updatedAt: new Date()
        })
        .where(eq(trainingEligibilityRecords.id, existing.id))
        .returning();
      savedRow = updated!;
    }

    if (
      !existing ||
      existing.status !== nextStatus ||
      existing.authorizationId !== resolution.winning_authorization_id ||
      existing.reason !== reason
    ) {
      await executor.insert(trainingEligibilityEvents).values({
        id: `tevt_${crypto.randomUUID()}`,
        eligibilityRecordId: savedRow.id,
        assetId: asset.id,
        workspaceId: asset.workspaceId,
        projectId: asset.projectId,
        authorizationId:
          resolution.winning_authorization_id ?? resolution.blocking_withdrawal_id ?? null,
        previousStatus: existing?.status ?? null,
        newStatus: nextStatus,
        reason,
        changedByUserId: actorUserId
      });
    }

    return serializeEligibilityRecord(savedRow);
  }

  async listProjectAuthorizations(
    workspaceId: string,
    projectId: string
  ): Promise<TrainingAuthorization[]> {
    const rows = await this.db
      .select()
      .from(trainingAuthorizations)
      .where(
        and(
          eq(trainingAuthorizations.workspaceId, workspaceId),
          eq(trainingAuthorizations.projectId, projectId)
        )
      )
      .orderBy(desc(trainingAuthorizations.grantedAt), desc(trainingAuthorizations.id));
    return rows.map(serializeAuthorization);
  }

  async createTrainingAuthorization(
    workspaceId: string,
    projectId: string,
    input: CreateTrainingAuthorizationRequest,
    actorUserId: string
  ): Promise<TrainingAuthorization> {
    let targetAssetId: string | null = null;
    let targetProjectId: string | null = null;
    let targetCaptureSessionId: string | null = null;

    if (input.scope_type === 'asset') {
      if (!input.target_asset_id || input.target_project_id || input.target_capture_session_id) {
        throw new AppError(
          422,
          'INVALID_SCOPE_TARGET',
          'Asset scope authorization requires target_asset_id only'
        );
      }
      const assetRows = await this.db
        .select()
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.id, input.target_asset_id),
            eq(mediaAssets.workspaceId, workspaceId),
            eq(mediaAssets.projectId, projectId)
          )
        )
        .limit(1);
      if (!assetRows[0] || assetRows[0].state === 'purged' || assetRows[0].state === 'deleted') {
        throw new AppError(
          422,
          'INVALID_SCOPE_TARGET',
          'target_asset_id does not belong to this project or is no longer available'
        );
      }
      targetAssetId = assetRows[0].id;
    } else if (input.scope_type === 'capture_session') {
      if (!input.target_capture_session_id || input.target_asset_id || input.target_project_id) {
        throw new AppError(
          422,
          'INVALID_SCOPE_TARGET',
          'Capture session scope authorization requires target_capture_session_id only'
        );
      }
      const sessionRows = await this.db
        .select()
        .from(captureSessions)
        .where(
          and(
            eq(captureSessions.id, input.target_capture_session_id),
            eq(captureSessions.workspaceId, workspaceId),
            eq(captureSessions.projectId, projectId)
          )
        )
        .limit(1);
      if (!sessionRows[0]) {
        throw new AppError(
          422,
          'INVALID_SCOPE_TARGET',
          'target_capture_session_id does not belong to this project'
        );
      }
      targetCaptureSessionId = sessionRows[0].id;
    } else {
      if (input.target_asset_id || input.target_capture_session_id) {
        throw new AppError(
          422,
          'INVALID_SCOPE_TARGET',
          'Project scope authorization cannot target asset or capture session IDs'
        );
      }
      if (input.target_project_id && input.target_project_id !== projectId) {
        throw new AppError(
          422,
          'INVALID_SCOPE_TARGET',
          'target_project_id must match the route projectId'
        );
      }
      targetProjectId = projectId;
    }

    if (input.supersedes_authorization_id) {
      const priorRows = await this.db
        .select()
        .from(trainingAuthorizations)
        .where(
          and(
            eq(trainingAuthorizations.id, input.supersedes_authorization_id),
            eq(trainingAuthorizations.workspaceId, workspaceId),
            eq(trainingAuthorizations.projectId, projectId)
          )
        )
        .limit(1);
      if (!priorRows[0]) {
        throw new AppError(
          422,
          'INVALID_SUPERSEDED_AUTHORIZATION',
          'supersedes_authorization_id does not exist in this project'
        );
      }
      if (priorRows[0].status !== 'withdrawn') {
        throw new AppError(
          422,
          'INVALID_SUPERSEDED_AUTHORIZATION',
          'supersedes_authorization_id must reference a withdrawn authorization'
        );
      }
      if (scopeRank(input.scope_type) < scopeRank(priorRows[0].scopeType)) {
        throw new AppError(
          422,
          'INVALID_SUPERSEDED_AUTHORIZATION',
          'Superseding authorization cannot have a broader scope than the withdrawn authorization'
        );
      }
    }

    let expiresAtDate: Date | null = null;
    if (input.expires_at) {
      expiresAtDate = new Date(input.expires_at);
      if (Number.isNaN(expiresAtDate.getTime())) {
        throw new AppError(422, 'INVALID_INPUT', 'Invalid expires_at timestamp');
      }
    }

    const authId = `tau_${crypto.randomUUID()}`;
    const created = await this.db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(trainingAuthorizations)
        .values({
          id: authId,
          workspaceId,
          projectId,
          scopeType: input.scope_type,
          targetAssetId,
          targetProjectId,
          targetCaptureSessionId,
          authorizedBasis: input.authorized_basis.trim(),
          sourceReference: input.source_reference.trim(),
          allowedPurposesJson: input.allowed_purposes ?? ['model_training'],
          supersedesAuthorizationId: input.supersedes_authorization_id ?? null,
          grantedByUserId: actorUserId,
          expiresAt: expiresAtDate,
          status: 'active'
        })
        .returning();

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId,
        actorUserId,
        action: 'dataset.training_authorization.granted',
        resourceType: 'training_authorization',
        resourceId: authId,
        detailsJson: {
          project_id: projectId,
          scope_type: input.scope_type,
          supersedes_authorization_id: input.supersedes_authorization_id ?? null
        }
      });

      const scopedAssets = await this.findAssetsInAuthScope(tx, inserted!);
      for (const a of scopedAssets) {
        await this.refreshAssetEligibility(tx, a, actorUserId);
      }

      return inserted!;
    });

    return serializeAuthorization(created);
  }

  private async findAssetsInAuthScope(
    executor: DbExecutor,
    authRow: typeof trainingAuthorizations.$inferSelect
  ): Promise<Array<typeof mediaAssets.$inferSelect>> {
    if (authRow.scopeType === 'asset' && authRow.targetAssetId) {
      return executor.select().from(mediaAssets).where(eq(mediaAssets.id, authRow.targetAssetId));
    }
    if (authRow.scopeType === 'capture_session' && authRow.targetCaptureSessionId) {
      return executor
        .select()
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.projectId, authRow.projectId),
            eq(mediaAssets.captureSessionId, authRow.targetCaptureSessionId)
          )
        );
    }
    return executor.select().from(mediaAssets).where(eq(mediaAssets.projectId, authRow.projectId));
  }

  async withdrawTrainingAuthorization(
    authorizationId: string,
    adminWorkspaces: Set<string>,
    withdrawalReason: string,
    actorUserId: string
  ): Promise<{ authorization: TrainingAuthorization; affected_dataset_version_ids: string[] }> {
    const existingRows = await this.db
      .select()
      .from(trainingAuthorizations)
      .where(eq(trainingAuthorizations.id, authorizationId))
      .limit(1);
    const existing = existingRows[0];
    if (!existing || !adminWorkspaces.has(existing.workspaceId)) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Training authorization not found');
    }
    if (existing.status === 'withdrawn') {
      return {
        authorization: serializeAuthorization(existing),
        affected_dataset_version_ids: []
      };
    }

    const result = await this.db.transaction(async (tx) => {
      await tx.execute(sql`
        UPDATE training_authorizations
        SET
          status = 'withdrawn',
          withdrawn_by_user_id = ${actorUserId},
          withdrawn_at = NOW(),
          withdrawal_reason = ${withdrawalReason.trim()}
        WHERE id = ${existing.id}
      `);

      const [updated] = await tx
        .select()
        .from(trainingAuthorizations)
        .where(eq(trainingAuthorizations.id, existing.id))
        .limit(1);

      const scopedAssets = await this.findAssetsInAuthScope(tx, updated!);
      const newlyDeniedAssetIds = new Set<string>();
      for (const a of scopedAssets) {
        await this.refreshAssetEligibility(tx, a, actorUserId);
        const res = await this.resolveAssetTrainingAuthorization(tx, a);
        if (!res.authorized) {
          newlyDeniedAssetIds.add(a.id);
        }
      }

      // Flag affected published dataset versions WITHOUT altering snapshot tables or hashes (TC-08)
      const affectedSamples = await tx
        .select({
          datasetVersionId: trainingDatasetSamples.datasetVersionId,
          assetId: trainingDatasetSamples.assetId,
          authorizationId: trainingDatasetSamples.authorizationId
        })
        .from(trainingDatasetSamples)
        .innerJoin(
          trainingDatasetVersions,
          eq(trainingDatasetVersions.id, trainingDatasetSamples.datasetVersionId)
        )
        .where(
          and(
            eq(trainingDatasetVersions.workspaceId, updated!.workspaceId),
            eq(trainingDatasetVersions.status, 'published'),
            sql`${trainingDatasetSamples.split} IS NOT NULL`
          )
        );

      const affectedVersions = new Set<string>();
      for (const sample of affectedSamples) {
        if (sample.authorizationId === updated!.id || newlyDeniedAssetIds.has(sample.assetId)) {
          affectedVersions.add(sample.datasetVersionId);
          await tx.insert(datasetComplianceEvents).values({
            id: `dce_${crypto.randomUUID()}`,
            datasetVersionId: sample.datasetVersionId,
            workspaceId: updated!.workspaceId,
            eventType: 'authorization_withdrawn',
            affectedAssetId: sample.assetId,
            authorizationId: updated!.id,
            actorUserId,
            detailsJson: {
              withdrawal_reason: withdrawalReason.trim(),
              scope_type: updated!.scopeType
            }
          });
        }
      }

      for (const versionId of affectedVersions) {
        await this.recomputeComplianceStatus(tx, versionId, updated!.workspaceId);
      }

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: updated!.workspaceId,
        actorUserId,
        action: 'dataset.training_authorization.withdrawn',
        resourceType: 'training_authorization',
        resourceId: updated!.id,
        detailsJson: {
          withdrawal_reason: withdrawalReason.trim(),
          affected_dataset_version_count: affectedVersions.size
        }
      });

      return {
        authorization: serializeAuthorization(updated!),
        affected_dataset_version_ids: Array.from(affectedVersions)
      };
    });

    return result;
  }

  private async recomputeComplianceStatus(
    executor: DbExecutor,
    datasetVersionId: string,
    workspaceId: string
  ): Promise<void> {
    const countRes = await executor.execute<{ cnt: number }>(sql`
      SELECT COUNT(DISTINCT affected_asset_id)::int AS cnt
      FROM dataset_compliance_events
      WHERE dataset_version_id = ${datasetVersionId}
        AND event_type IN ('authorization_withdrawn', 'asset_purged_by_exception')
        AND affected_asset_id IS NOT NULL
    `);
    const withdrawnCount = Number(countRes.rows[0]?.cnt ?? 0);
    const state = withdrawnCount > 0 ? 'withdrawal_affected' : 'clean';

    await executor.execute(sql`
      INSERT INTO dataset_compliance_status (
        dataset_version_id, workspace_id, compliance_state, withdrawn_asset_count, last_event_at, updated_at
      )
      VALUES (
        ${datasetVersionId}, ${workspaceId}, ${state}, ${withdrawnCount}, NOW(), NOW()
      )
      ON CONFLICT (dataset_version_id) DO UPDATE SET
        compliance_state = ${state},
        withdrawn_asset_count = ${withdrawnCount},
        last_event_at = NOW(),
        updated_at = NOW()
    `);
  }

  async inspectAssetTrainingStatus(asset: typeof mediaAssets.$inferSelect): Promise<{
    resolution: TrainingAuthorizationResolution;
    eligibility: TrainingEligibilityRecord;
    annotations: AssetAnnotation[];
    acquisition_group: MediaAcquisitionGroup;
  }> {
    const resolution = await this.resolveAssetTrainingAuthorization(this.db, asset);
    const eligibility = await this.refreshAssetEligibility(this.db, asset, null);
    const annotations = await this.listAssetAnnotations(asset.id);
    const acquisitionGroup = await this.getOrInitializeAcquisitionGroup(asset);
    return {
      resolution,
      eligibility,
      annotations,
      acquisition_group: acquisitionGroup
    };
  }

  async listAssetAnnotations(assetId: string): Promise<AssetAnnotation[]> {
    const rows = await this.db
      .select()
      .from(assetAnnotations)
      .where(eq(assetAnnotations.assetId, assetId))
      .orderBy(desc(assetAnnotations.updatedAt));
    const versions =
      rows.length > 0
        ? await this.db
            .select()
            .from(assetAnnotationVersions)
            .where(
              inArray(
                assetAnnotationVersions.annotationId,
                rows.map((r) => r.id)
              )
            )
            .orderBy(desc(assetAnnotationVersions.version))
        : [];
    const latestByAnn = new Map<string, string>();
    for (const v of versions) {
      if (!latestByAnn.has(v.annotationId)) {
        latestByAnn.set(v.annotationId, v.id);
      }
    }
    return rows.map((r) => serializeAnnotation(r, latestByAnn.get(r.id) ?? null));
  }

  async createOrUpdateAssetAnnotation(
    asset: typeof mediaAssets.$inferSelect,
    input: CreateAssetAnnotationRequest,
    actorUserId: string
  ): Promise<AssetAnnotation> {
    this.assertVerifiedOriginalReady(asset);
    const strictProblemType =
      input.annotation_type === 'anomaly_label'
        ? 'anomaly'
        : input.annotation_type === 'regression_target'
          ? 'regression'
          : null;
    if (strictProblemType) {
      const payloadCheck = validateAnnotationPayloadForProblem({
        problemType: strictProblemType,
        annotationType: input.annotation_type,
        payload: input.payload
      });
      if (!payloadCheck.valid) {
        throw new AppError(422, payloadCheck.code, payloadCheck.reason);
      }
    }
    const payloadSha = canonicalJsonSha256(input.payload);
    const sourceOrigin = input.source_origin ?? 'human';

    const existingRows = await this.db
      .select()
      .from(assetAnnotations)
      .where(
        and(
          eq(assetAnnotations.assetId, asset.id),
          eq(assetAnnotations.annotationType, input.annotation_type)
        )
      )
      .limit(1);

    const existing = existingRows[0];
    const saved = await this.db.transaction(async (tx) => {
      let annotationRow: typeof assetAnnotations.$inferSelect;
      let versionId: string;

      if (!existing) {
        const annId = `ann_${crypto.randomUUID()}`;
        versionId = `annv_${crypto.randomUUID()}`;
        const [insAnn] = await tx
          .insert(assetAnnotations)
          .values({
            id: annId,
            assetId: asset.id,
            workspaceId: asset.workspaceId,
            projectId: asset.projectId,
            annotationType: input.annotation_type,
            sourceOrigin,
            verificationStatus: 'draft',
            currentVersion: 1,
            payloadJson: input.payload,
            payloadSha256: payloadSha,
            authorUserId: actorUserId
          })
          .returning();
        annotationRow = insAnn!;

        await tx.insert(assetAnnotationVersions).values({
          id: versionId,
          annotationId: annId,
          assetId: asset.id,
          version: 1,
          annotationType: input.annotation_type,
          sourceOrigin,
          payloadJson: input.payload,
          payloadSha256: payloadSha,
          authorUserId: actorUserId
        });
      } else {
        const nextVersion = existing.currentVersion + 1;
        versionId = `annv_${crypto.randomUUID()}`;
        const [updAnn] = await tx
          .update(assetAnnotations)
          .set({
            sourceOrigin,
            verificationStatus: 'draft',
            currentVersion: nextVersion,
            payloadJson: input.payload,
            payloadSha256: payloadSha,
            authorUserId: actorUserId,
            verifiedByUserId: null,
            verifiedAt: null,
            updatedAt: new Date()
          })
          .where(eq(assetAnnotations.id, existing.id))
          .returning();
        annotationRow = updAnn!;

        await tx.insert(assetAnnotationVersions).values({
          id: versionId,
          annotationId: existing.id,
          assetId: asset.id,
          version: nextVersion,
          annotationType: input.annotation_type,
          sourceOrigin,
          payloadJson: input.payload,
          payloadSha256: payloadSha,
          authorUserId: actorUserId
        });
      }

      await this.refreshAssetEligibility(tx, asset, actorUserId);
      return serializeAnnotation(annotationRow, versionId);
    });

    return saved;
  }

  async verifyAssetAnnotation(
    annotationId: string,
    workspaceIds: Set<string>,
    verificationStatus: 'verified' | 'approved' | 'rejected',
    actorUserId: string
  ): Promise<AssetAnnotation> {
    const rows = await this.db
      .select()
      .from(assetAnnotations)
      .where(eq(assetAnnotations.id, annotationId))
      .limit(1);
    const ann = rows[0];
    if (!ann || !workspaceIds.has(ann.workspaceId)) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Asset annotation not found');
    }

    const assetRows = await this.db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, ann.assetId))
      .limit(1);
    const asset = assetRows[0]!;

    const updated = await this.db.transaction(async (tx) => {
      const [saved] = await tx
        .update(assetAnnotations)
        .set({
          verificationStatus,
          verifiedByUserId: actorUserId,
          verifiedAt: new Date(),
          updatedAt: new Date()
        })
        .where(eq(assetAnnotations.id, ann.id))
        .returning();

      await this.refreshAssetEligibility(tx, asset, actorUserId);
      return saved!;
    });

    const latestVersion = await this.db
      .select()
      .from(assetAnnotationVersions)
      .where(eq(assetAnnotationVersions.annotationId, updated.id))
      .orderBy(desc(assetAnnotationVersions.version))
      .limit(1);

    return serializeAnnotation(updated, latestVersion[0]?.id ?? null);
  }

  private async getOrInitializeAcquisitionGroup(
    asset: typeof mediaAssets.$inferSelect,
    executor: DbExecutor = this.db
  ): Promise<MediaAcquisitionGroup> {
    const existing = await executor
      .select()
      .from(mediaAcquisitionGroups)
      .where(eq(mediaAcquisitionGroups.assetId, asset.id))
      .limit(1);
    if (existing[0]) {
      return serializeAcquisitionGroup(existing[0]);
    }

    const meta = (asset.metadataJson ?? {}) as Record<string, unknown>;
    const specimenId =
      typeof meta.specimen_id === 'string' && meta.specimen_id.trim()
        ? meta.specimen_id.trim()
        : null;
    const batchId =
      typeof meta.batch_id === 'string' && meta.batch_id.trim() ? meta.batch_id.trim() : null;
    const sceneId =
      typeof meta.scene_id === 'string' && meta.scene_id.trim() ? meta.scene_id.trim() : null;
    const siteId =
      typeof meta.site_id === 'string' && meta.site_id.trim() ? meta.site_id.trim() : null;
    const sourceVideoId =
      typeof meta.source_video_asset_id === 'string' && meta.source_video_asset_id.trim()
        ? meta.source_video_asset_id.trim()
        : typeof meta.parent_video_asset_id === 'string' && meta.parent_video_asset_id.trim()
          ? meta.parent_video_asset_id.trim()
          : null;

    let key: string;
    let source: MediaAcquisitionGroup['grouping_source'];
    if (specimenId) {
      key = `specimen:${specimenId}`;
      source = 'specimen';
    } else if (batchId) {
      key = `batch:${batchId}`;
      source = 'specimen';
    } else if (sceneId || siteId) {
      key = `scene:${sceneId ?? siteId}`;
      source = 'scene';
    } else if (sourceVideoId) {
      key = `video:${sourceVideoId}`;
      source = 'session_device_window';
    } else if (asset.captureSessionId) {
      key = `session:${asset.captureSessionId}`;
      source = 'session_device_window';
    } else {
      const dayBucket = asset.ingestedAt.toISOString().slice(0, 10);
      key = `ingest_window:${asset.projectId}:${dayBucket}`;
      source = 'session_device_window';
    }

    const [inserted] = await executor
      .insert(mediaAcquisitionGroups)
      .values({
        assetId: asset.id,
        workspaceId: asset.workspaceId,
        specimenId,
        sceneId,
        siteId,
        acquisitionGroupKey: key,
        groupingSource: source
      })
      .onConflictDoNothing()
      .returning();

    if (inserted) {
      return serializeAcquisitionGroup(inserted);
    }
    const afterRows = await executor
      .select()
      .from(mediaAcquisitionGroups)
      .where(eq(mediaAcquisitionGroups.assetId, asset.id))
      .limit(1);
    return serializeAcquisitionGroup(afterRows[0]!);
  }

  async upsertAcquisitionGroup(
    asset: typeof mediaAssets.$inferSelect,
    input: UpsertAcquisitionGroupRequest,
    actorUserId: string
  ): Promise<MediaAcquisitionGroup> {
    this.assertVerifiedOriginalReady(asset);
    const existing = await this.getOrInitializeAcquisitionGroup(asset);

    const specimenId = input.specimen_id !== undefined ? input.specimen_id : existing.specimen_id;
    const meta = (asset.metadataJson ?? {}) as Record<string, unknown>;
    const batchId =
      input.batch_id !== undefined
        ? input.batch_id
        : typeof meta.batch_id === 'string' && meta.batch_id.trim()
          ? meta.batch_id.trim()
          : null;
    const sceneId = input.scene_id !== undefined ? input.scene_id : existing.scene_id;
    const siteId = input.site_id !== undefined ? input.site_id : existing.site_id;

    let key = input.acquisition_group_key?.trim() || existing.acquisition_group_key;
    let source = input.grouping_source ?? existing.grouping_source;
    if (!input.acquisition_group_key) {
      if (specimenId) {
        key = `specimen:${specimenId}`;
        source = input.grouping_source ?? 'specimen';
      } else if (batchId) {
        key = `batch:${batchId}`;
        source = input.grouping_source ?? 'specimen';
      } else if (sceneId || siteId) {
        key = `scene:${sceneId ?? siteId}`;
        source = input.grouping_source ?? 'scene';
      }
    } else if (!input.grouping_source) {
      source = 'curator_override';
    }

    const [saved] = await this.db
      .insert(mediaAcquisitionGroups)
      .values({
        assetId: asset.id,
        workspaceId: asset.workspaceId,
        specimenId: specimenId ?? null,
        sceneId: sceneId ?? null,
        siteId: siteId ?? null,
        acquisitionGroupKey: key,
        groupingSource: source,
        updatedByUserId: actorUserId,
        updatedAt: new Date()
      })
      .onConflictDoUpdate({
        target: mediaAcquisitionGroups.assetId,
        set: {
          specimenId: specimenId ?? null,
          sceneId: sceneId ?? null,
          siteId: siteId ?? null,
          acquisitionGroupKey: key,
          groupingSource: source,
          updatedByUserId: actorUserId,
          updatedAt: new Date()
        }
      })
      .returning();

    return serializeAcquisitionGroup(saved!);
  }

  private async ensurePerceptualHash(
    asset: typeof mediaAssets.$inferSelect
  ): Promise<typeof mediaPerceptualHashes.$inferSelect> {
    const existing = await this.db
      .select()
      .from(mediaPerceptualHashes)
      .where(eq(mediaPerceptualHashes.assetId, asset.id))
      .limit(1);
    if (existing[0]) return existing[0];

    const absPath = this.mediaStorage.resolveAbsolutePath(asset.storageKey);
    const computed = await this.perceptualHashRunner.computeHashes(absPath);
    const [inserted] = await this.db
      .insert(mediaPerceptualHashes)
      .values({
        assetId: asset.id,
        dhashHex: computed.dhash_hex,
        phashHex: computed.phash_hex,
        hsvHistJson: computed.hsv_hist,
        algorithmVersion: computed.algorithm_version
      })
      .onConflictDoNothing()
      .returning();

    if (inserted) return inserted;
    const refetched = await this.db
      .select()
      .from(mediaPerceptualHashes)
      .where(eq(mediaPerceptualHashes.assetId, asset.id))
      .limit(1);
    return refetched[0]!;
  }

  async listProjectDatasets(workspaceId: string, projectId: string): Promise<TrainingDataset[]> {
    const rows = await this.db
      .select()
      .from(trainingDatasets)
      .where(
        and(
          eq(trainingDatasets.workspaceId, workspaceId),
          eq(trainingDatasets.projectId, projectId)
        )
      )
      .orderBy(desc(trainingDatasets.createdAt));
    return rows.map(serializeDataset);
  }

  async createDataset(
    workspaceId: string,
    projectId: string,
    input: CreateTrainingDatasetRequest,
    actorUserId: string
  ): Promise<TrainingDataset> {
    const existing = await this.db
      .select()
      .from(trainingDatasets)
      .where(
        and(eq(trainingDatasets.projectId, projectId), eq(trainingDatasets.name, input.name.trim()))
      )
      .limit(1);
    if (existing[0]) {
      throw new AppError(409, 'DATASET_NAME_EXISTS', 'A dataset with this name already exists');
    }
    const [created] = await this.db
      .insert(trainingDatasets)
      .values({
        id: `ds_${crypto.randomUUID()}`,
        workspaceId,
        projectId,
        name: input.name.trim(),
        problemType: input.problem_type,
        description: input.description?.trim() ?? '',
        createdByUserId: actorUserId
      })
      .returning();
    return serializeDataset(created!);
  }

  async listDatasetVersions(
    datasetId: string,
    workspaceIds: Set<string>
  ): Promise<{ dataset: TrainingDataset; versions: TrainingDatasetVersion[] }> {
    const dsRows = await this.db
      .select()
      .from(trainingDatasets)
      .where(eq(trainingDatasets.id, datasetId))
      .limit(1);
    const ds = dsRows[0];
    if (!ds || !workspaceIds.has(ds.workspaceId)) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Training dataset not found');
    }

    const verRows = await this.db
      .select()
      .from(trainingDatasetVersions)
      .where(eq(trainingDatasetVersions.datasetId, ds.id))
      .orderBy(desc(trainingDatasetVersions.version));

    const compRows =
      verRows.length > 0
        ? await this.db
            .select()
            .from(datasetComplianceStatus)
            .where(
              inArray(
                datasetComplianceStatus.datasetVersionId,
                verRows.map((v) => v.id)
              )
            )
        : [];
    const compMap = new Map(compRows.map((c) => [c.datasetVersionId, c]));

    return {
      dataset: serializeDataset(ds),
      versions: verRows.map((v) => serializeDatasetVersion(v, compMap.get(v.id) ?? null))
    };
  }

  async createDraftDatasetVersion(
    datasetId: string,
    workspaceIds: Set<string>,
    input: CreateDatasetVersionRequest,
    actorUserId: string
  ): Promise<DatasetVersionDetailResponse> {
    const dsRows = await this.db
      .select()
      .from(trainingDatasets)
      .where(eq(trainingDatasets.id, datasetId))
      .limit(1);
    const ds = dsRows[0];
    if (!ds || !workspaceIds.has(ds.workspaceId)) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Training dataset not found');
    }

    const splitConfig: SplitConfig = {
      ...DEFAULT_SPLIT_CONFIG,
      ...(input.split_config ?? {})
    };
    const ratioSum = splitConfig.train_ratio + splitConfig.val_ratio + splitConfig.test_ratio;
    if (ratioSum <= 0 || Math.abs(ratioSum - 1) > 0.05) {
      throw new AppError(
        422,
        'INVALID_SPLIT_CONFIG',
        'train_ratio + val_ratio + test_ratio must sum to ~1.0'
      );
    }

    let candidateAssets: Array<typeof mediaAssets.$inferSelect>;
    if (input.asset_ids && input.asset_ids.length > 0) {
      candidateAssets = await this.db
        .select()
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.workspaceId, ds.workspaceId),
            eq(mediaAssets.projectId, ds.projectId),
            inArray(mediaAssets.id, input.asset_ids)
          )
        );
      if (candidateAssets.length !== new Set(input.asset_ids).size) {
        throw new AppError(
          422,
          'INVALID_ASSET_SELECTION',
          'One or more asset_ids do not belong to this dataset project'
        );
      }
      for (const a of candidateAssets) {
        this.assertVerifiedOriginalReady(a);
      }
    } else {
      const allProjectAssets = await this.db
        .select()
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.workspaceId, ds.workspaceId),
            eq(mediaAssets.projectId, ds.projectId),
            eq(mediaAssets.assetKind, 'image'),
            eq(mediaAssets.state, 'ready')
          )
        );
      candidateAssets = allProjectAssets.filter((a) => classifyAssetVerification(a) === 'verified');
    }

    candidateAssets.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    interface EligibleCandidate {
      asset: typeof mediaAssets.$inferSelect;
      authorizationId: string;
      annotationVersionId: string | null;
      annotationPayloadSha256: string | null;
      label: string;
      acquisitionGroupKey: string;
      phash: typeof mediaPerceptualHashes.$inferSelect;
    }

    const excluded: Array<{
      asset: typeof mediaAssets.$inferSelect;
      authorizationId: string | null;
      annotationVersionId: string | null;
      annotationPayloadSha256: string | null;
      groupKey: string;
      reason: string;
    }> = [];
    const seenSha = new Set<string>();
    const eligible: EligibleCandidate[] = [];

    for (const asset of candidateAssets) {
      const group = await this.getOrInitializeAcquisitionGroup(asset);
      if (asset.assetKind !== 'image') {
        excluded.push({
          asset,
          authorizationId: null,
          annotationVersionId: null,
          annotationPayloadSha256: null,
          groupKey: group.acquisition_group_key,
          reason: `unsupported_asset_kind_${asset.assetKind}`
        });
        continue;
      }

      const authRes = await this.resolveAssetTrainingAuthorization(this.db, asset);
      if (!authRes.authorized || !authRes.winning_authorization_id) {
        const reason = authRes.precondition_failures[0] ?? authRes.decision_reason;
        excluded.push({
          asset,
          authorizationId: null,
          annotationVersionId: null,
          annotationPayloadSha256: null,
          groupKey: group.acquisition_group_key,
          reason
        });
        continue;
      }

      const anns = await this.listAssetAnnotations(asset.id);
      const allowedTypes = new Set(
        allowedAnnotationTypesForProblem(ds.problemType as DatasetProblemType)
      );
      const compatibleAnns = anns.filter((a) => allowedTypes.has(a.annotation_type));
      const nonRejectedCompatible = compatibleAnns.filter(
        (a) => a.verification_status !== 'rejected'
      );
      const preferredAnn =
        nonRejectedCompatible.find(
          (a) => a.verification_status === 'approved' || a.verification_status === 'verified'
        ) ?? nonRejectedCompatible[0];

      if (!preferredAnn) {
        const hasRejectedCompatible = compatibleAnns.some(
          (a) => a.verification_status === 'rejected'
        );
        const reason = hasRejectedCompatible
          ? 'annotation_rejected'
          : anns.length > 0
            ? 'annotation_type_mismatch'
            : 'missing_annotation';
        const fallbackAnn = compatibleAnns[0] ?? anns[0];
        excluded.push({
          asset,
          authorizationId: authRes.winning_authorization_id,
          annotationVersionId: fallbackAnn?.latest_version_id ?? null,
          annotationPayloadSha256: fallbackAnn?.payload_sha256 ?? null,
          groupKey: group.acquisition_group_key,
          reason
        });
        continue;
      }

      if (
        splitConfig.require_verified_annotation &&
        preferredAnn.verification_status !== 'verified' &&
        preferredAnn.verification_status !== 'approved'
      ) {
        excluded.push({
          asset,
          authorizationId: authRes.winning_authorization_id,
          annotationVersionId: preferredAnn.latest_version_id,
          annotationPayloadSha256: preferredAnn.payload_sha256,
          groupKey: group.acquisition_group_key,
          reason: 'annotation_not_verified'
        });
        continue;
      }

      const payloadCheck = validateAnnotationPayloadForProblem({
        problemType: ds.problemType as DatasetProblemType,
        annotationType: preferredAnn.annotation_type,
        payload: preferredAnn.payload
      });
      if (!payloadCheck.valid) {
        excluded.push({
          asset,
          authorizationId: authRes.winning_authorization_id,
          annotationVersionId: preferredAnn.latest_version_id,
          annotationPayloadSha256: preferredAnn.payload_sha256,
          groupKey: group.acquisition_group_key,
          reason: payloadCheck.code.toLowerCase()
        });
        continue;
      }

      if (seenSha.has(asset.sha256)) {
        excluded.push({
          asset,
          authorizationId: authRes.winning_authorization_id,
          annotationVersionId: preferredAnn.latest_version_id,
          annotationPayloadSha256: preferredAnn.payload_sha256,
          groupKey: group.acquisition_group_key,
          reason: 'exact_duplicate_sha256'
        });
        continue;
      }
      seenSha.add(asset.sha256);

      const phash = await this.ensurePerceptualHash(asset);
      const label = payloadCheck.normalized_label;

      eligible.push({
        asset,
        authorizationId: authRes.winning_authorization_id,
        annotationVersionId: preferredAnn.latest_version_id,
        annotationPayloadSha256: preferredAnn.payload_sha256,
        label,
        acquisitionGroupKey: group.acquisition_group_key,
        phash
      });
    }

    const nearDupPairs: Array<{
      leftAssetId: string;
      rightAssetId: string;
      minHamming: number;
      details: Record<string, unknown>;
    }> = [];

    for (let i = 0; i < eligible.length; i += 1) {
      for (let j = i + 1; j < eligible.length; j += 1) {
        const left = eligible[i]!;
        const right = eligible[j]!;
        if (left.acquisitionGroupKey === right.acquisitionGroupKey) continue;
        const cmp = comparePerceptualSignatures(
          {
            dhash_hex: left.phash.dhashHex,
            phash_hex: left.phash.phashHex,
            hsv_hist: left.phash.hsvHistJson
          },
          {
            dhash_hex: right.phash.dhashHex,
            phash_hex: right.phash.phashHex,
            hsv_hist: right.phash.hsvHistJson
          },
          splitConfig.near_duplicate_hamming_threshold
        );
        if (cmp.flagged) {
          const [lId, rId] =
            left.asset.id < right.asset.id
              ? [left.asset.id, right.asset.id]
              : [right.asset.id, left.asset.id];
          nearDupPairs.push({
            leftAssetId: lId,
            rightAssetId: rId,
            minHamming: cmp.min_hamming,
            details: {
              dhash_hamming: cmp.dhash_hamming,
              phash_hamming: cmp.phash_hamming,
              hsv_cosine_distance: cmp.hsv_cosine_distance,
              left_group_key: left.acquisitionGroupKey,
              right_group_key: right.acquisitionGroupKey,
              heuristic_disclaimer:
                'Perceptual similarity is a reviewable heuristic and does not guarantee 100% near-duplicate detection.'
            }
          });
        }
      }
    }

    let groupSplits: Map<string, DatasetSplit>;
    if (ds.problemType === 'anomaly') {
      const anomalousGroupSet = new Set(
        eligible
          .filter((e) => {
            const norm = e.label.trim().toLowerCase();
            return (
              norm === 'anomalous' ||
              norm === 'anomaly' ||
              norm === 'defect' ||
              norm === 'defective' ||
              norm === 'fail'
            );
          })
          .map((e) => e.acquisitionGroupKey)
      );
      const normalGroups = eligible
        .filter((e) => !anomalousGroupSet.has(e.acquisitionGroupKey))
        .map((e) => e.acquisitionGroupKey);
      const anomalousGroups = eligible
        .filter((e) => anomalousGroupSet.has(e.acquisitionGroupKey))
        .map((e) => e.acquisitionGroupKey);

      groupSplits = assignGroupSplits(normalGroups, splitConfig);
      if (anomalousGroups.length > 0) {
        const valRatio = splitConfig.val_ratio > 0 ? splitConfig.val_ratio : 0.5;
        const testRatio = splitConfig.test_ratio > 0 ? splitConfig.test_ratio : 0.5;
        const anomSplits = assignGroupSplits(anomalousGroups, {
          ...splitConfig,
          train_ratio: 0,
          val_ratio: valRatio,
          test_ratio: testRatio
        });
        for (const [gk, sp] of anomSplits) {
          groupSplits.set(gk, sp);
        }
      }
    } else {
      groupSplits = assignGroupSplits(
        eligible.map((e) => e.acquisitionGroupKey),
        splitConfig
      );
    }

    const classDist: Record<string, number> = {};
    for (const item of eligible) {
      classDist[item.label] = (classDist[item.label] ?? 0) + 1;
    }

    const latestVerRows = await this.db
      .select({ version: trainingDatasetVersions.version })
      .from(trainingDatasetVersions)
      .where(eq(trainingDatasetVersions.datasetId, ds.id))
      .orderBy(desc(trainingDatasetVersions.version))
      .limit(1);
    const nextVersionNumber = (latestVerRows[0]?.version ?? 0) + 1;

    const qualityVerdictCounts: Record<string, number> = {
      pass: 0,
      warn: 0,
      fail: 0,
      unassessed: 0
    };
    if (eligible.length > 0) {
      const qaRows = await this.db
        .select({ assetId: qualityAssessments.assetId, verdict: qualityAssessments.verdict })
        .from(qualityAssessments)
        .where(
          inArray(
            qualityAssessments.assetId,
            eligible.map((e) => e.asset.id)
          )
        )
        .orderBy(desc(qualityAssessments.createdAt));
      const latestQa = new Map<string, string>();
      for (const q of qaRows) {
        if (!latestQa.has(q.assetId)) latestQa.set(q.assetId, q.verdict);
      }
      for (const item of eligible) {
        const v = latestQa.get(item.asset.id) ?? 'unassessed';
        qualityVerdictCounts[v] = (qualityVerdictCounts[v] ?? 0) + 1;
      }
    }

    const leakageAudit = {
      exact_duplicates_blocked: excluded.filter((e) => e.reason === 'exact_duplicate_sha256')
        .length,
      near_duplicate_pairs_flagged: nearDupPairs.length,
      unresolved_near_duplicates: nearDupPairs.length,
      cross_split_group_overlap: 0,
      cross_split_sha256_overlap: 0,
      heuristic_disclaimer:
        'Exact SHA-256 duplicates are hard-blocked. Perceptual near-duplicate detection is a reviewable heuristic and cannot guarantee 100% recall.'
    };

    const versionId = `dver_${crypto.randomUUID()}`;
    await this.db.transaction(async (tx) => {
      await tx.insert(trainingDatasetVersions).values({
        id: versionId,
        datasetId: ds.id,
        workspaceId: ds.workspaceId,
        version: nextVersionNumber,
        status: 'draft',
        splitConfigJson: splitConfig,
        classDistributionJson: classDist,
        qualityDistributionJson: qualityVerdictCounts,
        leakageAuditJson: leakageAudit
      });

      for (const item of eligible) {
        await tx.insert(trainingDatasetSamples).values({
          datasetVersionId: versionId,
          assetId: item.asset.id,
          inputSourceType: 'original',
          assetSha256: item.asset.sha256,
          annotationVersionId: item.annotationVersionId,
          annotationPayloadSha256: item.annotationPayloadSha256,
          authorizationId: item.authorizationId,
          acquisitionGroupKey: item.acquisitionGroupKey,
          split: groupSplits.get(item.acquisitionGroupKey) ?? 'train',
          excludedReason: null
        });
      }

      for (const item of excluded) {
        await tx.insert(trainingDatasetSamples).values({
          datasetVersionId: versionId,
          assetId: item.asset.id,
          inputSourceType: 'original',
          assetSha256: item.asset.sha256,
          annotationVersionId: item.annotationVersionId,
          annotationPayloadSha256: item.annotationPayloadSha256,
          authorizationId: item.authorizationId,
          acquisitionGroupKey: item.groupKey,
          split: null,
          excludedReason: item.reason
        });
      }

      for (const pair of nearDupPairs) {
        await tx.insert(datasetNearDuplicateReviews).values({
          id: `ndup_${crypto.randomUUID()}`,
          datasetVersionId: versionId,
          leftAssetId: pair.leftAssetId,
          rightAssetId: pair.rightAssetId,
          metricName: 'min_dhash_phash_hamming',
          distanceScore: pair.minHamming,
          detailsJson: pair.details,
          resolutionStatus: 'unresolved'
        });
      }
    });

    return this.getDatasetVersionDetail(versionId, workspaceIds);
  }

  async resolveNearDuplicateReview(
    reviewId: string,
    workspaceIds: Set<string>,
    input: ResolveNearDuplicateRequest,
    actorUserId: string
  ): Promise<DatasetVersionDetailResponse> {
    const revRows = await this.db
      .select()
      .from(datasetNearDuplicateReviews)
      .where(eq(datasetNearDuplicateReviews.id, reviewId))
      .limit(1);
    const review = revRows[0];
    if (!review) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Near-duplicate review not found');
    }

    const verRows = await this.db
      .select()
      .from(trainingDatasetVersions)
      .where(eq(trainingDatasetVersions.id, review.datasetVersionId))
      .limit(1);
    const version = verRows[0];
    if (!version || !workspaceIds.has(version.workspaceId)) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Dataset version not found');
    }
    if (version.status !== 'draft') {
      throw new AppError(
        409,
        'DATASET_VERSION_IMMUTABLE',
        'Near-duplicate reviews can only be modified on draft dataset versions'
      );
    }

    await this.db.transaction(async (tx) => {
      await tx
        .update(datasetNearDuplicateReviews)
        .set({
          resolutionStatus: input.resolution_status,
          reviewedByUserId: actorUserId,
          reviewedAt: new Date(),
          rationale: input.rationale?.trim() ?? null
        })
        .where(eq(datasetNearDuplicateReviews.id, review.id));

      if (input.resolution_status === 'confirmed_same_group') {
        const mergedKey = `merged:${review.leftAssetId}_${review.rightAssetId}`;
        for (const assetId of [review.leftAssetId, review.rightAssetId]) {
          await tx
            .insert(mediaAcquisitionGroups)
            .values({
              assetId,
              workspaceId: version.workspaceId,
              acquisitionGroupKey: mergedKey,
              groupingSource: 'curator_override',
              updatedByUserId: actorUserId,
              updatedAt: new Date()
            })
            .onConflictDoUpdate({
              target: mediaAcquisitionGroups.assetId,
              set: {
                acquisitionGroupKey: mergedKey,
                groupingSource: 'curator_override',
                updatedByUserId: actorUserId,
                updatedAt: new Date()
              }
            });

          await tx
            .update(trainingDatasetSamples)
            .set({ acquisitionGroupKey: mergedKey })
            .where(
              and(
                eq(trainingDatasetSamples.datasetVersionId, version.id),
                eq(trainingDatasetSamples.assetId, assetId)
              )
            );
        }

        // Recompute deterministic group splits for active samples in the draft
        const activeSamples = await tx
          .select()
          .from(trainingDatasetSamples)
          .where(
            and(
              eq(trainingDatasetSamples.datasetVersionId, version.id),
              sql`${trainingDatasetSamples.split} IS NOT NULL`
            )
          );
        const splitConfig: SplitConfig = {
          ...DEFAULT_SPLIT_CONFIG,
          ...(version.splitConfigJson as Partial<SplitConfig>)
        };
        const updatedSplits = assignGroupSplits(
          activeSamples.map((s) => s.acquisitionGroupKey),
          splitConfig
        );
        for (const s of activeSamples) {
          await tx
            .update(trainingDatasetSamples)
            .set({ split: updatedSplits.get(s.acquisitionGroupKey) ?? 'train' })
            .where(
              and(
                eq(trainingDatasetSamples.datasetVersionId, version.id),
                eq(trainingDatasetSamples.assetId, s.assetId)
              )
            );
        }
      }

      const unresolvedRows = await tx
        .select()
        .from(datasetNearDuplicateReviews)
        .where(
          and(
            eq(datasetNearDuplicateReviews.datasetVersionId, version.id),
            eq(datasetNearDuplicateReviews.resolutionStatus, 'unresolved')
          )
        );
      await tx
        .update(trainingDatasetVersions)
        .set({
          leakageAuditJson: {
            ...(version.leakageAuditJson ?? {}),
            unresolved_near_duplicates: unresolvedRows.length
          }
        })
        .where(eq(trainingDatasetVersions.id, version.id));
    });

    return this.getDatasetVersionDetail(version.id, workspaceIds);
  }

  async publishDatasetVersion(
    versionId: string,
    workspaceIds: Set<string>,
    actorUserId: string
  ): Promise<DatasetVersionDetailResponse> {
    const verRows = await this.db
      .select()
      .from(trainingDatasetVersions)
      .where(eq(trainingDatasetVersions.id, versionId))
      .limit(1);
    const version = verRows[0];
    if (!version || !workspaceIds.has(version.workspaceId)) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Dataset version not found');
    }
    if (version.status !== 'draft') {
      throw new AppError(
        409,
        'DATASET_VERSION_ALREADY_PUBLISHED',
        `Dataset version is already ${version.status}`
      );
    }

    const dsRows = await this.db
      .select()
      .from(trainingDatasets)
      .where(eq(trainingDatasets.id, version.datasetId))
      .limit(1);
    const dataset = dsRows[0]!;

    const unresolved = await this.db
      .select()
      .from(datasetNearDuplicateReviews)
      .where(
        and(
          eq(datasetNearDuplicateReviews.datasetVersionId, version.id),
          eq(datasetNearDuplicateReviews.resolutionStatus, 'unresolved')
        )
      );
    if (unresolved.length > 0) {
      throw new AppError(
        409,
        'UNRESOLVED_NEAR_DUPLICATES',
        'Resolve all near-duplicate reviews before publishing this dataset version',
        { unresolved_count: unresolved.length }
      );
    }

    const allSamples = await this.db
      .select()
      .from(trainingDatasetSamples)
      .where(eq(trainingDatasetSamples.datasetVersionId, version.id));

    const activeSamples = allSamples.filter((s) => s.split !== null);
    if (activeSamples.length === 0) {
      throw new AppError(
        422,
        'EMPTY_DATASET_VERSION',
        'Dataset version has zero eligible samples to publish'
      );
    }

    // Re-verify preconditions, active authorization, exact-SHA, and group-leakage invariants
    const assetsList = await this.db
      .select()
      .from(mediaAssets)
      .where(
        inArray(
          mediaAssets.id,
          activeSamples.map((s) => s.assetId)
        )
      );
    const assetMap = new Map(assetsList.map((a) => [a.id, a]));
    const shaSplitMap = new Map<string, Set<string>>();
    const groupSplitMap = new Map<string, Set<string>>();

    const annVersionIds = activeSamples
      .map((s) => s.annotationVersionId)
      .filter((id): id is string => Boolean(id));
    const annVersionRows =
      annVersionIds.length > 0
        ? await this.db
            .select()
            .from(assetAnnotationVersions)
            .where(inArray(assetAnnotationVersions.id, annVersionIds))
        : [];
    const annVersionMap = new Map(annVersionRows.map((v) => [v.id, v]));

    const parentAnnIds = Array.from(new Set(annVersionRows.map((v) => v.annotationId)));
    const parentAnnRows =
      parentAnnIds.length > 0
        ? await this.db
            .select()
            .from(assetAnnotations)
            .where(inArray(assetAnnotations.id, parentAnnIds))
        : [];
    const parentAnnMap = new Map(parentAnnRows.map((a) => [a.id, a]));

    for (const sample of activeSamples) {
      const asset = assetMap.get(sample.assetId);
      if (!asset) {
        throw new AppError(409, 'ASSET_NOT_READY', `Asset ${sample.assetId} missing`);
      }
      this.assertVerifiedOriginalReady(asset);
      if (asset.retentionMode === 'ephemeral') {
        throw new AppError(
          422,
          'TRAINING_PRECONDITION_FAILED',
          `Asset ${asset.id} has ephemeral retention and cannot be published into a dataset`
        );
      }
      if (!sample.annotationVersionId || !sample.annotationPayloadSha256) {
        throw new AppError(
          422,
          'MISSING_ANNOTATION_VERSION',
          `Sample ${sample.assetId} is missing an immutable annotation version reference`
        );
      }
      const annVer = annVersionMap.get(sample.annotationVersionId);
      if (!annVer) {
        throw new AppError(
          409,
          'MISSING_ANNOTATION_VERSION',
          `Annotation version ${sample.annotationVersionId} for asset ${sample.assetId} does not exist`
        );
      }
      const computedAnnSha = canonicalJsonSha256(annVer.payloadJson);
      if (
        annVer.payloadSha256 !== sample.annotationPayloadSha256 ||
        computedAnnSha !== sample.annotationPayloadSha256
      ) {
        throw new AppError(
          409,
          'ANNOTATION_HASH_MISMATCH',
          `Annotation payload hash mismatch for asset ${sample.assetId} version ${annVer.id}`
        );
      }
      const parentAnn = parentAnnMap.get(annVer.annotationId);
      if (
        parentAnn &&
        parentAnn.currentVersion === annVer.version &&
        parentAnn.verificationStatus === 'rejected'
      ) {
        throw new AppError(
          409,
          'ANNOTATION_REJECTED',
          `Annotation version ${annVer.id} for asset ${sample.assetId} was rejected`
        );
      }
      const payloadCheck = validateAnnotationPayloadForProblem({
        problemType: dataset.problemType as DatasetProblemType,
        annotationType: annVer.annotationType,
        payload: annVer.payloadJson
      });
      if (!payloadCheck.valid) {
        throw new AppError(422, payloadCheck.code, payloadCheck.reason);
      }
      const res = await this.resolveAssetTrainingAuthorization(this.db, asset);
      if (!res.authorized) {
        throw new AppError(
          409,
          'TRAINING_AUTHORIZATION_DENIED',
          `Asset ${asset.id} lost training authorization (${res.decision_reason})`
        );
      }
      const splitVal = sample.split!;
      const shaSet = shaSplitMap.get(sample.assetSha256) ?? new Set<string>();
      shaSet.add(splitVal);
      shaSplitMap.set(sample.assetSha256, shaSet);
      if (shaSet.size > 1) {
        throw new AppError(
          409,
          'DATASET_LEAKAGE_DETECTED',
          `Exact duplicate SHA-256 ${sample.assetSha256} spans multiple splits`
        );
      }

      const grpSet = groupSplitMap.get(sample.acquisitionGroupKey) ?? new Set<string>();
      grpSet.add(splitVal);
      groupSplitMap.set(sample.acquisitionGroupKey, grpSet);
      if (grpSet.size > 1) {
        throw new AppError(
          409,
          'DATASET_LEAKAGE_DETECTED',
          `Acquisition group ${sample.acquisitionGroupKey} spans multiple splits`
        );
      }
    }

    const splitConfig: SplitConfig = {
      ...DEFAULT_SPLIT_CONFIG,
      ...(version.splitConfigJson as Partial<SplitConfig>)
    };
    const { manifest, snapshotSha256 } = buildDatasetSnapshotManifest({
      datasetId: dataset.id,
      datasetVersion: version.version,
      problemType: dataset.problemType as DatasetProblemType,
      splitConfig,
      samples: activeSamples.map((s) => ({
        split: s.split as 'train' | 'val' | 'test',
        asset_id: s.assetId,
        asset_sha256: s.assetSha256,
        input_source_type: 'original',
        acquisition_group_key: s.acquisitionGroupKey,
        annotation_version_id: s.annotationVersionId,
        annotation_payload_sha256: s.annotationPayloadSha256,
        authorization_id: s.authorizationId!
      })),
      excludedSamples: allSamples
        .filter((s) => s.split === null && s.excludedReason !== null)
        .map((s) => ({
          asset_id: s.assetId,
          excluded_reason: s.excludedReason!
        }))
    });

    await this.db.transaction(async (tx) => {
      await tx.execute(sql`
        UPDATE training_dataset_versions
        SET
          status = 'published',
          snapshot_manifest_json = ${JSON.stringify(manifest)}::jsonb,
          snapshot_sha256 = ${snapshotSha256},
          published_by_user_id = ${actorUserId},
          published_at = NOW()
        WHERE id = ${version.id}
      `);

      await tx.insert(datasetComplianceStatus).values({
        datasetVersionId: version.id,
        workspaceId: version.workspaceId,
        complianceState: 'clean',
        withdrawnAssetCount: 0
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: version.workspaceId,
        actorUserId,
        action: 'dataset.version.published',
        resourceType: 'training_dataset_version',
        resourceId: version.id,
        detailsJson: {
          dataset_id: dataset.id,
          version: version.version,
          snapshot_sha256: snapshotSha256,
          active_sample_count: activeSamples.length
        }
      });
    });

    return this.getDatasetVersionDetail(version.id, workspaceIds);
  }

  async getDatasetVersionDetail(
    versionId: string,
    workspaceIds: Set<string>
  ): Promise<DatasetVersionDetailResponse> {
    const verRows = await this.db
      .select()
      .from(trainingDatasetVersions)
      .where(eq(trainingDatasetVersions.id, versionId))
      .limit(1);
    const version = verRows[0];
    if (!version || !workspaceIds.has(version.workspaceId)) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Dataset version not found');
    }

    const dsRows = await this.db
      .select()
      .from(trainingDatasets)
      .where(eq(trainingDatasets.id, version.datasetId))
      .limit(1);
    const dataset = dsRows[0]!;

    const samples = await this.db
      .select()
      .from(trainingDatasetSamples)
      .where(eq(trainingDatasetSamples.datasetVersionId, version.id));

    const reviews = await this.db
      .select()
      .from(datasetNearDuplicateReviews)
      .where(eq(datasetNearDuplicateReviews.datasetVersionId, version.id));

    const compRows = await this.db
      .select()
      .from(datasetComplianceStatus)
      .where(eq(datasetComplianceStatus.datasetVersionId, version.id))
      .limit(1);

    const events = await this.db
      .select()
      .from(datasetComplianceEvents)
      .where(eq(datasetComplianceEvents.datasetVersionId, version.id))
      .orderBy(desc(datasetComplianceEvents.createdAt));

    return {
      dataset: serializeDataset(dataset),
      version: serializeDatasetVersion(version, compRows[0] ?? null),
      samples: samples.map(serializeSample),
      near_duplicate_reviews: reviews.map(serializeNearDuplicateReview),
      compliance_events: events.map(serializeComplianceEvent)
    };
  }

  async verifySnapshotIntegrity(
    versionId: string,
    workspaceIds: Set<string>
  ): Promise<SnapshotIntegrityVerification> {
    const detail = await this.getDatasetVersionDetail(versionId, workspaceIds);
    if (detail.version.status === 'draft') {
      return {
        dataset_version_id: detail.version.id,
        status: detail.version.status,
        stored_snapshot_sha256: null,
        recomputed_snapshot_sha256: null,
        snapshot_intact: false,
        compliance_state: detail.version.compliance_status?.compliance_state ?? null,
        withdrawn_asset_count: detail.version.compliance_status?.withdrawn_asset_count ?? 0
      };
    }

    const { snapshotSha256 } = buildDatasetSnapshotManifest({
      datasetId: detail.dataset.id,
      datasetVersion: detail.version.version,
      problemType: detail.dataset.problem_type,
      splitConfig: detail.version.split_config,
      samples: detail.samples
        .filter((s) => s.split !== null)
        .map((s) => ({
          split: s.split!,
          asset_id: s.asset_id,
          asset_sha256: s.asset_sha256,
          input_source_type: 'original',
          acquisition_group_key: s.acquisition_group_key,
          annotation_version_id: s.annotation_version_id,
          annotation_payload_sha256: s.annotation_payload_sha256,
          authorization_id: s.authorization_id!
        })),
      excludedSamples: detail.samples
        .filter((s) => s.split === null && s.excluded_reason !== null)
        .map((s) => ({
          asset_id: s.asset_id,
          excluded_reason: s.excluded_reason!
        }))
    });

    return {
      dataset_version_id: detail.version.id,
      status: detail.version.status,
      stored_snapshot_sha256: detail.version.snapshot_sha256,
      recomputed_snapshot_sha256: snapshotSha256,
      snapshot_intact: detail.version.snapshot_sha256 === snapshotSha256,
      compliance_state: detail.version.compliance_status?.compliance_state ?? null,
      withdrawn_asset_count: detail.version.compliance_status?.withdrawn_asset_count ?? 0
    };
  }

  async exportDatasetVersionCoco(
    versionId: string,
    workspaceIds: Set<string>
  ): Promise<CocoDatasetBundle> {
    const detail = await this.getDatasetVersionDetail(versionId, workspaceIds);
    const activeSamples = detail.samples.filter((s) => s.split !== null);

    const assetIds = activeSamples.map((s) => s.asset_id);
    const assetRows =
      assetIds.length > 0
        ? await this.db.select().from(mediaAssets).where(inArray(mediaAssets.id, assetIds))
        : [];
    const assetMap = new Map(assetRows.map((a) => [a.id, a]));

    const annRows =
      assetIds.length > 0
        ? await this.db
            .select()
            .from(assetAnnotations)
            .where(inArray(assetAnnotations.assetId, assetIds))
        : [];
    const annsByAsset = new Map<string, Array<typeof assetAnnotations.$inferSelect>>();
    for (const row of annRows) {
      if (row.verificationStatus !== 'verified' && row.verificationStatus !== 'approved') continue;
      const list = annsByAsset.get(row.assetId) ?? [];
      list.push(row);
      annsByAsset.set(row.assetId, list);
    }

    const versionIds = activeSamples
      .map((s) => s.annotation_version_id)
      .filter((id): id is string => Boolean(id));
    const annVersionRows =
      versionIds.length > 0
        ? await this.db
            .select()
            .from(assetAnnotationVersions)
            .where(inArray(assetAnnotationVersions.id, versionIds))
        : [];
    const annVersionMap = new Map(annVersionRows.map((v) => [v.id, v]));

    const categoriesByName = new Map<string, number>();
    const ensureCategoryId = (rawName: unknown): number => {
      const name = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : 'unlabeled';
      const existing = categoriesByName.get(name);
      if (existing !== undefined) return existing;
      const next = categoriesByName.size + 1;
      categoriesByName.set(name, next);
      return next;
    };

    const images: CocoImage[] = [];
    const annotations: CocoAnnotation[] = [];
    let nextAnnId = 1;

    activeSamples.forEach((sample, idx) => {
      const imageId = idx + 1;
      const asset = assetMap.get(sample.asset_id);
      const width = Math.max(1, asset?.width ?? 640);
      const height = Math.max(1, asset?.height ?? 480);

      images.push({
        id: imageId,
        file_name: asset?.originalFilename ?? `${sample.asset_id}.png`,
        width,
        height,
        asset_id: sample.asset_id,
        asset_sha256: sample.asset_sha256,
        ...(sample.split ? { split: sample.split } : {}),
        acquisition_group_key: sample.acquisition_group_key
      });

      const assetAnns = annsByAsset.get(sample.asset_id) ?? [];
      const pinnedVersion = sample.annotation_version_id
        ? annVersionMap.get(sample.annotation_version_id)
        : undefined;
      const payloads: Array<{
        payload: Record<string, unknown>;
        annotationType: string;
        sourceOrigin: string;
        versionId: string | undefined;
      }> = [];

      if (
        (detail.version.status === 'published' || detail.version.status === 'archived') &&
        pinnedVersion
      ) {
        payloads.push({
          payload: pinnedVersion.payloadJson,
          annotationType: pinnedVersion.annotationType,
          sourceOrigin: pinnedVersion.sourceOrigin,
          versionId: pinnedVersion.id
        });
      } else if (assetAnns.length > 0) {
        for (const a of assetAnns) {
          payloads.push({
            payload: a.payloadJson,
            annotationType: a.annotationType,
            sourceOrigin: a.sourceOrigin,
            versionId:
              pinnedVersion && pinnedVersion.annotationId === a.id ? pinnedVersion.id : undefined
          });
        }
      } else if (pinnedVersion) {
        payloads.push({
          payload: pinnedVersion.payloadJson,
          annotationType: pinnedVersion.annotationType,
          sourceOrigin: pinnedVersion.sourceOrigin,
          versionId: pinnedVersion.id
        });
      }

      for (const entry of payloads) {
        const defaultLabel = entry.payload.label;
        const origin = entry.sourceOrigin as CocoAnnotation['source_origin'];

        const objects = Array.isArray(entry.payload.objects)
          ? (entry.payload.objects as Array<Record<string, unknown>>)
          : [];
        for (const obj of objects) {
          const bboxObj = obj.bbox as Record<string, unknown> | undefined;
          if (bboxObj && typeof bboxObj.x === 'number' && typeof bboxObj.y === 'number') {
            const bw = Math.max(1, Number(bboxObj.width ?? 1));
            const bh = Math.max(1, Number(bboxObj.height ?? 1));
            annotations.push({
              id: nextAnnId++,
              image_id: imageId,
              category_id: ensureCategoryId(obj.label ?? defaultLabel),
              bbox: [Number(bboxObj.x), Number(bboxObj.y), bw, bh],
              area: Number((bw * bh).toFixed(2)),
              iscrowd: 0,
              ...(entry.versionId ? { annotation_version_id: entry.versionId } : {}),
              source_origin: origin
            });
          }
        }

        const polygons = Array.isArray(entry.payload.polygons)
          ? (entry.payload.polygons as Array<Record<string, unknown>>)
          : [];
        for (const poly of polygons) {
          const pts = Array.isArray(poly.points)
            ? (poly.points as Array<Record<string, unknown>>)
            : [];
          if (pts.length >= 3) {
            const flat: number[] = [];
            let minX = Number.POSITIVE_INFINITY;
            let minY = Number.POSITIVE_INFINITY;
            let maxX = Number.NEGATIVE_INFINITY;
            let maxY = Number.NEGATIVE_INFINITY;
            for (const pt of pts) {
              const px = Number(pt.x ?? 0);
              const py = Number(pt.y ?? 0);
              flat.push(px, py);
              if (px < minX) minX = px;
              if (py < minY) minY = py;
              if (px > maxX) maxX = px;
              if (py > maxY) maxY = py;
            }
            const bw = Math.max(1, Number((maxX - minX).toFixed(2)));
            const bh = Math.max(1, Number((maxY - minY).toFixed(2)));
            annotations.push({
              id: nextAnnId++,
              image_id: imageId,
              category_id: ensureCategoryId(poly.label ?? defaultLabel),
              bbox: [Number(minX.toFixed(2)), Number(minY.toFixed(2)), bw, bh],
              segmentation: [flat],
              area: Number((bw * bh).toFixed(2)),
              iscrowd: 0,
              ...(entry.versionId ? { annotation_version_id: entry.versionId } : {}),
              source_origin: origin
            });
          }
        }

        const points = Array.isArray(entry.payload.points)
          ? (entry.payload.points as Array<Record<string, unknown>>)
          : [];
        for (const pt of points) {
          if (typeof pt.x === 'number' && typeof pt.y === 'number') {
            annotations.push({
              id: nextAnnId++,
              image_id: imageId,
              category_id: ensureCategoryId(pt.label ?? defaultLabel),
              keypoints: [pt.x, pt.y, 2],
              bbox: [Math.max(0, pt.x - 2), Math.max(0, pt.y - 2), 4, 4],
              area: 16,
              iscrowd: 0,
              ...(entry.versionId ? { annotation_version_id: entry.versionId } : {}),
              source_origin: origin
            });
          }
        }

        if (entry.annotationType === 'classification' && typeof defaultLabel === 'string') {
          annotations.push({
            id: nextAnnId++,
            image_id: imageId,
            category_id: ensureCategoryId(defaultLabel),
            bbox: [0, 0, width, height],
            area: width * height,
            iscrowd: 0,
            ...(entry.versionId ? { annotation_version_id: entry.versionId } : {}),
            source_origin: origin
          });
        }
      }
    });

    const categories: CocoCategory[] = [...categoriesByName.entries()].map(([name, id]) => ({
      id,
      name,
      supercategory: detail.dataset.problem_type
    }));

    return {
      info: {
        description: `${detail.dataset.name} (${detail.dataset.problem_type}) COCO 1.0 export`,
        version: String(detail.version.version),
        dataset_id: detail.dataset.id,
        dataset_version_id: detail.version.id,
        dataset_status: detail.version.status,
        snapshot_sha256: detail.version.snapshot_sha256,
        date_created: detail.version.published_at ?? detail.version.created_at
      },
      licenses: [{ id: 1, name: 'Workspace Internal Training Authorization' }],
      categories,
      images,
      annotations
    };
  }

  async importCocoAnnotationsToProject(
    projectId: string,
    workspaceId: string,
    actorUserId: string,
    input: CocoImportRequest
  ): Promise<CocoImportResponse> {
    const projectAssets = await this.db
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.projectId, projectId), eq(mediaAssets.state, 'ready')));

    const byAssetId = new Map<string, typeof mediaAssets.$inferSelect>();
    const byFilename = new Map<string, typeof mediaAssets.$inferSelect>();
    for (const a of projectAssets) {
      if (classifyAssetVerification(a) !== 'verified') continue;
      byAssetId.set(a.id, a);
      byFilename.set(a.originalFilename.toLowerCase(), a);
    }

    const catById = new Map<number, string>();
    for (const c of input.coco.categories) {
      catById.set(c.id, c.name);
    }

    const annsByImageId = new Map<number, CocoAnnotation[]>();
    for (const ann of input.coco.annotations) {
      const list = annsByImageId.get(ann.image_id) ?? [];
      list.push(ann);
      annsByImageId.set(ann.image_id, list);
    }

    const skippedFilenames: string[] = [];
    let skippedAnnotations = 0;
    let importedAssets = 0;
    let stagedAnnotations = 0;
    const sourceOrigin = input.source_origin ?? 'model_prediction';

    for (const img of input.coco.images) {
      const target =
        (img.asset_id ? byAssetId.get(img.asset_id) : undefined) ??
        byFilename.get(img.file_name.toLowerCase());
      const imageAnns = annsByImageId.get(img.id) ?? [];

      if (!target) {
        skippedFilenames.push(img.file_name);
        skippedAnnotations += imageAnns.length;
        continue;
      }
      if (imageAnns.length === 0) {
        continue;
      }

      const boxes: Array<Record<string, unknown>> = [];
      const polygons: Array<Record<string, unknown>> = [];
      const points: Array<Record<string, unknown>> = [];
      const classLabels = new Set<string>();

      for (const ann of imageAnns) {
        const label = catById.get(ann.category_id) ?? 'unlabeled';
        classLabels.add(label);

        if (Array.isArray(ann.segmentation) && ann.segmentation.length > 0) {
          const flat = ann.segmentation[0] ?? [];
          if (flat.length >= 6) {
            const polyPts: Array<{ x: number; y: number }> = [];
            for (let i = 0; i + 1 < flat.length; i += 2) {
              polyPts.push({ x: Number(flat[i]), y: Number(flat[i + 1]) });
            }
            polygons.push({
              id: `coco_poly_${ann.id}`,
              label,
              points: polyPts
            });
            continue;
          }
        }
        if (Array.isArray(ann.keypoints) && ann.keypoints.length >= 2) {
          points.push({
            id: `coco_pt_${ann.id}`,
            label,
            x: Number(ann.keypoints[0]),
            y: Number(ann.keypoints[1]),
            role: 'point'
          });
          continue;
        }
        if (Array.isArray(ann.bbox) && ann.bbox.length === 4) {
          boxes.push({
            id: `coco_box_${ann.id}`,
            label,
            bbox: {
              x: Number(ann.bbox[0]),
              y: Number(ann.bbox[1]),
              width: Math.max(1, Number(ann.bbox[2])),
              height: Math.max(1, Number(ann.bbox[3]))
            }
          });
        }
      }

      const primaryLabel = [...classLabels][0] ?? 'unlabeled';
      let wroteForAsset = false;

      if (boxes.length > 0) {
        await this.createOrUpdateAssetAnnotation(
          target,
          {
            annotation_type: 'bbox',
            source_origin: sourceOrigin,
            payload: { label: primaryLabel, objects: boxes, imported_format: 'coco_1.0' }
          },
          actorUserId
        );
        stagedAnnotations += 1;
        wroteForAsset = true;
      }
      if (polygons.length > 0) {
        await this.createOrUpdateAssetAnnotation(
          target,
          {
            annotation_type: 'polygon',
            source_origin: sourceOrigin,
            payload: { label: primaryLabel, polygons, imported_format: 'coco_1.0' }
          },
          actorUserId
        );
        stagedAnnotations += 1;
        wroteForAsset = true;
      }
      if (points.length > 0) {
        await this.createOrUpdateAssetAnnotation(
          target,
          {
            annotation_type: 'landmark',
            source_origin: sourceOrigin,
            payload: { label: primaryLabel, points, imported_format: 'coco_1.0' }
          },
          actorUserId
        );
        stagedAnnotations += 1;
        wroteForAsset = true;
      }
      if (!wroteForAsset && primaryLabel !== 'unlabeled') {
        await this.createOrUpdateAssetAnnotation(
          target,
          {
            annotation_type: 'classification',
            source_origin: sourceOrigin,
            payload: { label: primaryLabel, imported_format: 'coco_1.0' }
          },
          actorUserId
        );
        stagedAnnotations += 1;
        wroteForAsset = true;
      }

      if (wroteForAsset) importedAssets += 1;
    }

    await this.db.insert(auditEvents).values({
      id: `aud_${crypto.randomUUID()}`,
      workspaceId,
      actorUserId,
      action: 'dataset.coco.imported',
      resourceType: 'project',
      resourceId: projectId,
      detailsJson: {
        imported_assets: importedAssets,
        staged_annotations: stagedAnnotations,
        skipped_filenames: skippedFilenames,
        verification_status: 'draft'
      }
    });

    return {
      imported_assets: importedAssets,
      staged_annotations: stagedAnnotations,
      verification_status: 'draft',
      skipped_filenames: skippedFilenames,
      skipped_annotations: skippedAnnotations
    };
  }

  async assistAnnotationGrabCut(
    asset: typeof mediaAssets.$inferSelect,
    request: OpenCvGrabCutAssistRequest
  ): Promise<OpenCvGrabCutAssistResponse> {
    this.assertVerifiedOriginalReady(asset);
    if (!this.perceptualHashRunner.grabCutPolygon) {
      throw new AppError(
        501,
        'GRABCUT_NOT_AVAILABLE',
        'OpenCV GrabCut assist runner is not configured in this worker environment'
      );
    }
    const absPath = this.mediaStorage.resolveAbsolutePath(asset.storageKey);
    const out = await this.perceptualHashRunner.grabCutPolygon(
      absPath,
      request.bbox,
      request.iterations ?? 3
    );
    return {
      polygon: out.polygon,
      method: 'opencv_grabcut',
      source_origin: 'model_prediction',
      verification_status: 'draft',
      disclaimer:
        'OpenCV GrabCut contour suggestion is an unverified draft and must be reviewed and explicitly approved by a human before entering training snapshots.'
    };
  }

  getDeletionBlockerProviders(): DeletionBlockerProvider[] {
    const publishedDatasetBlocker: DeletionBlockerProvider = {
      blockerClass: 'published_dataset',
      async findBlockers(db: DbExecutor, assetId: string) {
        const rows = await db.execute<{
          dataset_version_id: string;
          dataset_name: string;
          version: number;
          split: string | null;
        }>(sql`
          SELECT
            s.dataset_version_id,
            d.name AS dataset_name,
            v.version,
            s.split
          FROM training_dataset_samples s
          INNER JOIN training_dataset_versions v ON v.id = s.dataset_version_id
          INNER JOIN training_datasets d ON d.id = v.dataset_id
          WHERE s.asset_id = ${assetId}
            AND v.status = 'published'
        `);
        return rows.rows.map((r) => ({
          blocker_class: 'published_dataset',
          resource_id: r.dataset_version_id,
          summary: `Published dataset ${r.dataset_name} v${r.version} (${r.split ?? 'excluded'})`
        }));
      }
    };

    const datasetAnnotationBlocker: DeletionBlockerProvider = {
      blockerClass: 'annotation',
      async findBlockers(db: DbExecutor, assetId: string) {
        const rows = await db.execute<{ id: string; annotation_type: string }>(sql`
          SELECT id, annotation_type
          FROM asset_annotations
          WHERE asset_id = ${assetId}
        `);
        return rows.rows.map((r) => ({
          blocker_class: 'annotation',
          resource_id: r.id,
          summary: `Dataset annotation (${r.annotation_type}) referencing asset`
        }));
      }
    };

    return [publishedDatasetBlocker, datasetAnnotationBlocker];
  }

  getPurgeExceptionHook(): PurgeExceptionHook {
    return {
      onAssetPurgedByException: async (tx, { asset, actorUserId, forceReason }) => {
        const publishedRefs = await tx.execute<{
          dataset_version_id: string;
          workspace_id: string;
        }>(sql`
          SELECT DISTINCT s.dataset_version_id, v.workspace_id
          FROM training_dataset_samples s
          INNER JOIN training_dataset_versions v ON v.id = s.dataset_version_id
          WHERE s.asset_id = ${asset.id}
            AND v.status = 'published'
        `);
        for (const ref of publishedRefs.rows) {
          await tx.insert(datasetComplianceEvents).values({
            id: `dce_${crypto.randomUUID()}`,
            datasetVersionId: ref.dataset_version_id,
            workspaceId: ref.workspace_id,
            eventType: 'asset_purged_by_exception',
            affectedAssetId: asset.id,
            authorizationId: null,
            actorUserId,
            detailsJson: { force_reason: forceReason }
          });
          await this.recomputeComplianceStatus(tx, ref.dataset_version_id, ref.workspace_id);
        }
      }
    };
  }

  private extractPilotMetadataFields(asset: typeof mediaAssets.$inferSelect): {
    specimenId: string | null;
    batchId: string | null;
    materialName: string | null;
    sceneId: string | null;
    protocolId: string | null;
    physicalReference: PhysicalReferenceRecord | null;
    dataSource: PilotDataSource | null;
    reuseBasis: string | null;
    isSyntheticDebug: boolean;
    deviceLabel: string | null;
  } {
    const meta = (asset.metadataJson ?? {}) as Record<string, unknown>;
    const strOrNull = (val: unknown): string | null =>
      typeof val === 'string' && val.trim() ? val.trim() : null;

    const rawRef = meta.physical_reference_record;
    let physicalReference: PhysicalReferenceRecord | null = null;
    if (rawRef && typeof rawRef === 'object' && !Array.isArray(rawRef)) {
      const r = rawRef as Record<string, unknown>;
      const methodRaw = strOrNull(r.reference_method);
      const validMethod =
        methodRaw === 'manual_physical_tally' ||
        methodRaw === 'seeded_contaminant_count' ||
        methodRaw === 'calibrated_reference_instrument' ||
        methodRaw === 'unrecorded'
          ? methodRaw
          : 'unrecorded';
      physicalReference = {
        reference_method: validMethod,
        ...(typeof r.expected_particle_count === 'number'
          ? { expected_particle_count: Math.max(0, Math.floor(r.expected_particle_count)) }
          : r.expected_particle_count === null
            ? { expected_particle_count: null }
            : {}),
        ...(typeof r.expected_foreign_count === 'number'
          ? { expected_foreign_count: Math.max(0, Math.floor(r.expected_foreign_count)) }
          : r.expected_foreign_count === null
            ? { expected_foreign_count: null }
            : {}),
        ...(strOrNull(r.sample_material) ? { sample_material: strOrNull(r.sample_material)! } : {}),
        ...(strOrNull(r.foreign_object_class)
          ? { foreign_object_class: strOrNull(r.foreign_object_class)! }
          : {}),
        ...(strOrNull(r.reference_notes) ? { reference_notes: strOrNull(r.reference_notes)! } : {})
      };
    }

    const dsRaw = strOrNull(meta.data_source);
    const dataSource: PilotDataSource | null =
      dsRaw === 'local_camera_capture' ||
      dsRaw === 'mobile_paired_capture' ||
      dsRaw === 'local_file_import' ||
      dsRaw === 'verified_external_dataset'
        ? dsRaw
        : null;

    return {
      specimenId: strOrNull(meta.specimen_id),
      batchId: strOrNull(meta.batch_id),
      materialName: strOrNull(meta.material_name),
      sceneId: strOrNull(meta.scene_id),
      protocolId: strOrNull(meta.acquisition_protocol_id),
      physicalReference,
      dataSource,
      reuseBasis: strOrNull(meta.reuse_basis),
      isSyntheticDebug: Boolean(meta.is_synthetic_debug),
      deviceLabel: strOrNull(meta.device_label)
    };
  }

  async getAssetPilotMetadata(
    asset: typeof mediaAssets.$inferSelect
  ): Promise<AssetPilotMetadataResponse> {
    const group = await this.getOrInitializeAcquisitionGroup(asset);
    const extracted = this.extractPilotMetadataFields(asset);

    let deviceId: string | null = extracted.deviceLabel;
    if (asset.captureSessionId) {
      const capRows = await this.db
        .select({ deviceId: captureSessions.deviceId })
        .from(captureSessions)
        .where(eq(captureSessions.id, asset.captureSessionId))
        .limit(1);
      deviceId = capRows[0]?.deviceId ?? deviceId;
    }

    const qaRows = await this.db
      .select({ verdict: qualityAssessments.verdict })
      .from(qualityAssessments)
      .where(eq(qualityAssessments.assetId, asset.id))
      .orderBy(desc(qualityAssessments.createdAt))
      .limit(1);
    const verdictRaw = qaRows[0]?.verdict;
    const qualityStatus: AssetPilotMetadataResponse['capture_quality_status'] =
      verdictRaw === 'pass' || verdictRaw === 'warn' || verdictRaw === 'fail'
        ? verdictRaw
        : 'unassessed';

    return {
      asset_id: asset.id,
      specimen_id: extracted.specimenId ?? group.specimen_id,
      batch_id: extracted.batchId,
      material_name: extracted.materialName,
      scene_id: extracted.sceneId ?? group.scene_id,
      capture_session_id: asset.captureSessionId,
      device_id: deviceId,
      acquisition_protocol_id: extracted.protocolId,
      physical_reference_record: extracted.physicalReference,
      data_source: extracted.dataSource,
      reuse_basis: extracted.reuseBasis,
      is_synthetic_debug: extracted.isSyntheticDebug,
      capture_quality_status: qualityStatus,
      acquisition_group: group
    };
  }

  async upsertAssetPilotMetadata(
    asset: typeof mediaAssets.$inferSelect,
    input: UpdateAssetPilotMetadataRequest,
    actorUserId: string
  ): Promise<AssetPilotMetadataResponse> {
    this.assertVerifiedOriginalReady(asset);
    const draftMeta: Record<string, unknown> = { ...(asset.metadataJson ?? {}) };

    const assignOrClear = (key: string, value: string | null | undefined) => {
      if (value === undefined) return;
      if (value === null || !value.trim()) {
        draftMeta[key] = undefined;
      } else {
        draftMeta[key] = value.trim();
      }
    };

    assignOrClear('specimen_id', input.specimen_id);
    assignOrClear('batch_id', input.batch_id);
    assignOrClear('material_name', input.material_name);
    assignOrClear('scene_id', input.scene_id);
    assignOrClear('acquisition_protocol_id', input.acquisition_protocol_id);
    assignOrClear('reuse_basis', input.reuse_basis);

    if (input.data_source !== undefined) {
      draftMeta.data_source = input.data_source === null ? undefined : input.data_source;
    }
    if (input.physical_reference_record !== undefined) {
      draftMeta.physical_reference_record =
        input.physical_reference_record === null ? undefined : input.physical_reference_record;
    }
    if (input.is_synthetic_debug !== undefined) {
      draftMeta.is_synthetic_debug = input.is_synthetic_debug;
    }
    const nextMeta = Object.fromEntries(
      Object.entries(draftMeta).filter(([, value]) => value !== undefined)
    );

    const updatedAsset = await this.db.transaction(async (tx) => {
      const [saved] = await tx
        .update(mediaAssets)
        .set({ metadataJson: nextMeta })
        .where(eq(mediaAssets.id, asset.id))
        .returning();

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: asset.workspaceId,
        actorUserId,
        action: 'media.asset.pilot_metadata_updated',
        resourceType: 'media_asset',
        resourceId: asset.id,
        detailsJson: {
          specimen_id: nextMeta.specimen_id ?? null,
          batch_id: nextMeta.batch_id ?? null,
          material_name: nextMeta.material_name ?? null,
          acquisition_protocol_id: nextMeta.acquisition_protocol_id ?? null,
          data_source: nextMeta.data_source ?? null,
          is_synthetic_debug: Boolean(nextMeta.is_synthetic_debug)
        }
      });

      return saved!;
    });

    await this.upsertAcquisitionGroup(
      updatedAsset,
      {
        ...(input.specimen_id !== undefined ? { specimen_id: input.specimen_id } : {}),
        ...(input.batch_id !== undefined ? { batch_id: input.batch_id } : {}),
        ...(input.scene_id !== undefined ? { scene_id: input.scene_id } : {})
      },
      actorUserId
    );

    return this.getAssetPilotMetadata(updatedAsset);
  }

  async evaluatePilotDatasetReadiness(
    workspaceId: string,
    projectId: string
  ): Promise<PilotDatasetReadinessReport> {
    const assets = await this.db
      .select()
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.workspaceId, workspaceId),
          eq(mediaAssets.projectId, projectId),
          eq(mediaAssets.assetKind, 'image'),
          eq(mediaAssets.state, 'ready')
        )
      );

    const verifiedAssets = assets.filter(
      (a) =>
        classifyAssetVerification(a) === 'verified' &&
        a.softDeletedAt === null &&
        a.purgedAt === null
    );

    const assetIds = verifiedAssets.map((a) => a.id);
    const qaRows =
      assetIds.length > 0
        ? await this.db
            .select({ assetId: qualityAssessments.assetId, verdict: qualityAssessments.verdict })
            .from(qualityAssessments)
            .where(inArray(qualityAssessments.assetId, assetIds))
            .orderBy(desc(qualityAssessments.createdAt))
        : [];
    const latestQaByAsset = new Map<string, string>();
    for (const q of qaRows) {
      if (!latestQaByAsset.has(q.assetId)) latestQaByAsset.set(q.assetId, q.verdict);
    }

    const annRows =
      assetIds.length > 0
        ? await this.db
            .select({
              assetId: assetAnnotations.assetId,
              verificationStatus: assetAnnotations.verificationStatus
            })
            .from(assetAnnotations)
            .where(inArray(assetAnnotations.assetId, assetIds))
        : [];
    const approvedAnnAssets = new Set(
      annRows
        .filter((a) => a.verificationStatus === 'approved' || a.verificationStatus === 'verified')
        .map((a) => a.assetId)
    );

    let realPhysicalAssets = 0;
    let syntheticOrUnclassified = 0;
    let completeMetadataCount = 0;
    let referenceCountAssets = 0;
    let qualityPassOrWarnCount = 0;
    let approvedAnnCount = 0;
    let authorizedCount = 0;

    const realAssetIdSet = new Set<string>();
    const authorizedRealAssetIds = new Set<string>();
    const distinctPhysicalGroups = new Set<string>();
    const incompleteAssetIds: string[] = [];

    for (const asset of verifiedAssets) {
      const meta = this.extractPilotMetadataFields(asset);
      const isRealSource =
        meta.dataSource === 'local_camera_capture' ||
        meta.dataSource === 'mobile_paired_capture' ||
        meta.dataSource === 'local_file_import' ||
        meta.dataSource === 'verified_external_dataset';
      const isRealPhysical = !meta.isSyntheticDebug && isRealSource;

      if (!isRealPhysical) {
        syntheticOrUnclassified += 1;
        continue;
      }

      realPhysicalAssets += 1;
      realAssetIdSet.add(asset.id);
      const grp = await this.getOrInitializeAcquisitionGroup(asset);
      distinctPhysicalGroups.add(grp.acquisition_group_key);

      const hasCoreMeta = Boolean(
        (meta.specimenId || meta.batchId) && meta.protocolId && meta.reuseBasis
      );
      if (hasCoreMeta) {
        completeMetadataCount += 1;
      } else {
        incompleteAssetIds.push(asset.id);
      }

      const hasRefCount =
        meta.physicalReference !== null &&
        meta.physicalReference.reference_method !== 'unrecorded' &&
        (meta.physicalReference.expected_particle_count !== undefined ||
          meta.physicalReference.expected_foreign_count !== undefined);
      if (hasRefCount) {
        referenceCountAssets += 1;
      }

      const qaVerdict = latestQaByAsset.get(asset.id);
      if (qaVerdict === 'pass' || qaVerdict === 'warn') {
        qualityPassOrWarnCount += 1;
      }

      if (approvedAnnAssets.has(asset.id)) {
        approvedAnnCount += 1;
      }

      const authRes = await this.resolveAssetTrainingAuthorization(this.db, asset);
      if (authRes.authorized && asset.retentionMode !== 'ephemeral') {
        authorizedCount += 1;
        authorizedRealAssetIds.add(asset.id);
      }
    }

    const publishedVersions = await this.db
      .select({
        id: trainingDatasetVersions.id
      })
      .from(trainingDatasetVersions)
      .innerJoin(trainingDatasets, eq(trainingDatasets.id, trainingDatasetVersions.datasetId))
      .where(
        and(
          eq(trainingDatasets.workspaceId, workspaceId),
          eq(trainingDatasets.projectId, projectId),
          eq(trainingDatasetVersions.status, 'published')
        )
      );

    const publishedVersionIds = publishedVersions.map((v) => v.id);
    const compRows =
      publishedVersionIds.length > 0
        ? await this.db
            .select({
              datasetVersionId: datasetComplianceStatus.datasetVersionId,
              complianceState: datasetComplianceStatus.complianceState
            })
            .from(datasetComplianceStatus)
            .where(inArray(datasetComplianceStatus.datasetVersionId, publishedVersionIds))
        : [];
    const compStateByVersion = new Map(
      compRows.map((c) => [c.datasetVersionId, c.complianceState])
    );
    const cleanPublishedVersionIds = publishedVersionIds.filter(
      (id) => compStateByVersion.get(id) !== 'withdrawal_affected'
    );

    let untouchedTestHoldoutReal = 0;
    if (cleanPublishedVersionIds.length > 0 && authorizedRealAssetIds.size > 0) {
      const sampleRows = await this.db
        .select({
          assetId: trainingDatasetSamples.assetId,
          split: trainingDatasetSamples.split
        })
        .from(trainingDatasetSamples)
        .where(
          and(
            inArray(trainingDatasetSamples.datasetVersionId, cleanPublishedVersionIds),
            eq(trainingDatasetSamples.split, 'test')
          )
        );
      untouchedTestHoldoutReal = new Set(
        sampleRows.map((s) => s.assetId).filter((id) => authorizedRealAssetIds.has(id))
      ).size;
    }

    const minRealSpecimens = 15;
    const minHoldoutReal = 3;

    const checklist: PilotReadinessChecklistItem[] = [
      {
        id: 'real_physical_captures',
        label: 'Real physical tray captures (>= 15 distinct physical specimen/batch groups)',
        status:
          realPhysicalAssets === 0
            ? 'blocked_external_input'
            : distinctPhysicalGroups.size >= minRealSpecimens
              ? 'pass'
              : 'fail',
        detail:
          realPhysicalAssets === 0
            ? '0 real physical captures ingested; physical owner sample acquisition required per CAPTURE_SOP.md.'
            : `${realPhysicalAssets} real captures across ${distinctPhysicalGroups.size}/${minRealSpecimens} distinct groups (${syntheticOrUnclassified} synthetic/unclassified excluded).`
      },
      {
        id: 'acquisition_metadata',
        label: 'Complete pilot acquisition metadata (specimen/batch ID, protocol ID, reuse basis)',
        status:
          realPhysicalAssets === 0
            ? 'blocked_external_input'
            : completeMetadataCount === realPhysicalAssets
              ? 'pass'
              : 'fail',
        detail: `${completeMetadataCount}/${realPhysicalAssets} real captures have complete acquisition metadata.`
      },
      {
        id: 'physical_reference_counts',
        label: 'Physical reference counts recorded (manual tally / seeded count / reference)',
        status:
          realPhysicalAssets === 0
            ? 'blocked_external_input'
            : referenceCountAssets === realPhysicalAssets
              ? 'pass'
              : 'fail',
        detail: `${referenceCountAssets}/${realPhysicalAssets} real captures carry physical_reference_record ground truth.`
      },
      {
        id: 'quality_and_annotations',
        label: 'Quality assessed & annotations human-verified/approved',
        status:
          realPhysicalAssets === 0
            ? 'blocked_external_input'
            : qualityPassOrWarnCount === realPhysicalAssets &&
                approvedAnnCount === realPhysicalAssets
              ? 'pass'
              : 'fail',
        detail: `Quality pass/warn: ${qualityPassOrWarnCount}/${realPhysicalAssets}; Approved annotations: ${approvedAnnCount}/${realPhysicalAssets}.`
      },
      {
        id: 'training_authorizations',
        label: 'Explicit training authorizations granted & non-ephemeral',
        status:
          realPhysicalAssets === 0
            ? 'blocked_external_input'
            : authorizedCount === realPhysicalAssets
              ? 'pass'
              : 'fail',
        detail: `${authorizedCount}/${realPhysicalAssets} real captures carry active training authorization.`
      },
      {
        id: 'published_holdout_snapshot',
        label:
          'Published immutable snapshot with untouched physical test holdout (>= 3 real assets)',
        status:
          realPhysicalAssets === 0
            ? 'blocked_external_input'
            : cleanPublishedVersionIds.length > 0 && untouchedTestHoldoutReal >= minHoldoutReal
              ? 'pass'
              : 'fail',
        detail: `Clean published versions: ${cleanPublishedVersionIds.length}/${publishedVersions.length}; untouched authorized test-split real assets: ${untouchedTestHoldoutReal}/${minHoldoutReal}.`
      }
    ];

    const allPassed = checklist.every((c) => c.status === 'pass');

    return {
      project_id: projectId,
      pilot_domain: 'particle_granular_visual_inspection',
      protocol_id: 'p33.particle_tray.v1',
      status: allPassed ? 'ready_for_validation' : 'incomplete_pending_physical_captures',
      summary: {
        total_verified_assets: verifiedAssets.length,
        real_physical_assets: realPhysicalAssets,
        synthetic_or_unclassified_assets: syntheticOrUnclassified,
        distinct_physical_groups: distinctPhysicalGroups.size,
        assets_with_complete_metadata: completeMetadataCount,
        assets_with_reference_counts: referenceCountAssets,
        assets_with_quality_pass_or_warn: qualityPassOrWarnCount,
        assets_with_approved_annotations: approvedAnnCount,
        authorized_assets: authorizedCount,
        published_versions_count: publishedVersions.length,
        untouched_test_holdout_real_assets: untouchedTestHoldoutReal
      },
      checklist,
      incomplete_asset_ids: incompleteAssetIds,
      external_dependency_note:
        realPhysicalAssets === 0
          ? 'BLOCKED_BY_EXTERNAL_INPUT: Owner physical sample selection, tray capture, and reference counting have not yet been performed.'
          : allPassed
            ? 'All P33 physical acquisition readiness gates satisfied; proceed to P34 calibration & physical validation.'
            : 'Real captures present, but one or more P33 readiness criteria are incomplete before P34 validation.'
    };
  }
}

export { canonicalJsonStringify, canonicalJsonSha256 };
export type { WorkspaceRole };
