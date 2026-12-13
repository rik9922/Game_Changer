import crypto from 'node:crypto';
import type {
  DatasetProblemType,
  DatasetSplit,
  SplitConfig,
  TrainingArchitecture
} from '@camera-intel/api-contracts';
import { and, eq, inArray } from 'drizzle-orm';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import {
  assetAnnotationVersions,
  assetAnnotations,
  datasetComplianceStatus,
  mediaAssets,
  trainingAuthorizations,
  trainingDatasetSamples,
  trainingDatasetVersions,
  trainingDatasets
} from '../../db/schema.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';
import {
  extractRegressionTarget,
  extractSpatialDetectionBoxes,
  extractSpatialSegmentationInstances,
  getTaskTypeForArchitecture,
  isTrainableAnnotationForArchitecture,
  isTrainableProblemTypeForArchitecture,
  normalizeAnomalyLabel,
  validateAnnotationPayloadForProblem
} from '../datasets/annotation-validation.js';
import { buildDatasetSnapshotManifest, canonicalJsonSha256 } from '../datasets/snapshot-hash.js';
import { classifyAssetVerification } from '../media/media-lifecycle.service.js';
import type { TrainingManifestSample } from './training.runner.js';

export interface SnapshotAnnotationVersionRecord {
  id: string;
  annotationId: string;
  assetId: string;
  version: number;
  annotationType: string;
  sourceOrigin: string;
  payloadJson: Record<string, unknown>;
  payloadSha256: string;
}

export interface SnapshotParentAnnotationStatus {
  id: string;
  currentVersion: number;
  verificationStatus: string;
}

export interface SnapshotAssetRecord {
  id: string;
  storageKey: string;
  sha256: string;
  state: string;
  verifiedProbedAt: Date | null;
  retentionMode: string;
  softDeletedAt: Date | null;
  purgedAt: Date | null;
  width?: number | null;
  height?: number | null;
}

export interface SnapshotSampleRowRecord {
  datasetVersionId: string;
  assetId: string;
  inputSourceType: string;
  assetSha256: string;
  annotationVersionId: string | null;
  annotationPayloadSha256: string | null;
  authorizationId: string | null;
  acquisitionGroupKey: string;
  split: string | null;
  excludedReason: string | null;
}

export interface VerifiedTrainingSnapshot {
  dataset_id: string;
  dataset_name: string;
  dataset_version_id: string;
  dataset_version: number;
  problem_type: DatasetProblemType;
  dataset_snapshot_sha256: string;
  preprocessing_version: string;
  samples: TrainingManifestSample[];
  class_distribution: Record<string, number>;
  annotation_version_ids: string[];
  annotation_payload_sha256s: Record<string, string>;
  asset_sha256s: Record<string, string>;
}

export function getPreprocessingVersionForArchitecture(
  architecture: TrainingArchitecture | string
): string {
  if (
    architecture === 'classical_multiscale_mlp_onnx' ||
    architecture === 'transfer_mobilenet_onnx'
  ) {
    return 'p28.multiscale_transfer_features.v1';
  }
  if (architecture === 'compact_conv_image_onnx') {
    return 'p35.rgb_tensor_64x64_unit.v1';
  }
  if (architecture === 'pretrained_mobilenet_v3_small_onnx') {
    return 'p35.rgb_tensor_224x224_imagenet.v1';
  }
  if (
    architecture === 'compact_grid_detector_onnx' ||
    architecture === 'compact_unet_instance_seg_onnx'
  ) {
    return 'p36.rgb_tensor_128x128_unit.v1';
  }
  if (architecture === 'normal_patch_memory_anomaly_onnx') {
    return 'p37.patch_grid_64x64_unit.v1';
  }
  if (architecture === 'compact_visual_regressor_onnx') {
    return 'p35.rgb_tensor_64x64_unit.v1';
  }
  return 'p18.hsv_spatial_quality.v1';
}

export async function reconstructAndValidateSnapshotForTraining(input: {
  dataset: {
    id: string;
    name: string;
    problemType: string;
  };
  version: {
    id: string;
    version: number;
    status: string;
    splitConfigJson: Record<string, unknown>;
    snapshotManifestJson: Record<string, unknown> | null;
    snapshotSha256: string | null;
  };
  samples: SnapshotSampleRowRecord[];
  annotationVersions: Map<string, SnapshotAnnotationVersionRecord>;
  parentAnnotations: Map<string, SnapshotParentAnnotationStatus>;
  assets: Map<string, SnapshotAssetRecord>;
  withdrawnAuthorizationIds: Set<string>;
  complianceState: string;
  allowWithdrawalOverride: boolean;
  architecture: TrainingArchitecture | string;
  verifyDiskAssetSha256?: (storageKey: string) => Promise<string>;
  resolveMediaPath: (storageKey: string) => string;
}): Promise<VerifiedTrainingSnapshot> {
  const { dataset, version, samples } = input;
  const problemType = dataset.problemType as DatasetProblemType;

  if (version.status !== 'published' || !version.snapshotSha256 || !version.snapshotManifestJson) {
    throw new AppError(
      409,
      'DATASET_VERSION_NOT_PUBLISHED',
      'Training requires a published immutable dataset version snapshot'
    );
  }

  const splitCfgRaw = (version.splitConfigJson ?? {}) as Partial<SplitConfig>;
  const splitConfig: SplitConfig = {
    train_ratio: Number(splitCfgRaw.train_ratio ?? 0.7),
    val_ratio: Number(splitCfgRaw.val_ratio ?? 0.15),
    test_ratio: Number(splitCfgRaw.test_ratio ?? 0.15),
    seed: Number(splitCfgRaw.seed ?? 42),
    near_duplicate_hamming_threshold: Number(splitCfgRaw.near_duplicate_hamming_threshold ?? 8),
    require_verified_annotation: Boolean(splitCfgRaw.require_verified_annotation ?? true)
  };

  const activeSamples = samples
    .filter((s) => s.split !== null)
    .sort((a, b) => {
      const spA = a.split ?? '';
      const spB = b.split ?? '';
      if (spA !== spB) return spA < spB ? -1 : 1;
      return a.assetId < b.assetId ? -1 : a.assetId > b.assetId ? 1 : 0;
    });

  if (activeSamples.length === 0) {
    throw new AppError(
      422,
      'EMPTY_DATASET_VERSION',
      'Published dataset snapshot contains zero active samples'
    );
  }

  const excludedSamples = samples
    .filter((s) => s.split === null && s.excludedReason !== null)
    .map((s) => ({ asset_id: s.assetId, excluded_reason: s.excludedReason! }));

  const { snapshotSha256: recomputedSha } = buildDatasetSnapshotManifest({
    datasetId: dataset.id,
    datasetVersion: version.version,
    problemType,
    splitConfig,
    samples: activeSamples.map((s) => ({
      split: s.split as DatasetSplit,
      asset_id: s.assetId,
      asset_sha256: s.assetSha256,
      input_source_type: 'original',
      acquisition_group_key: s.acquisitionGroupKey,
      annotation_version_id: s.annotationVersionId,
      annotation_payload_sha256: s.annotationPayloadSha256,
      authorization_id: s.authorizationId ?? ''
    })),
    excludedSamples
  });

  const storedManifestSha = canonicalJsonSha256(version.snapshotManifestJson);
  if (recomputedSha !== version.snapshotSha256 || storedManifestSha !== version.snapshotSha256) {
    throw new AppError(
      409,
      'DATASET_SNAPSHOT_INTEGRITY_MISMATCH',
      'Published dataset snapshot manifest or sample records do not match stored snapshot_sha256'
    );
  }

  const archTaskType = getTaskTypeForArchitecture(input.architecture);
  if (!isTrainableProblemTypeForArchitecture(problemType, input.architecture)) {
    throw new AppError(
      422,
      'UNSUPPORTED_TASK_ANNOTATION_COMBINATION',
      `Training architecture '${input.architecture}' (${archTaskType}) is incompatible with dataset problem_type '${problemType}'`
    );
  }

  const hasWithdrawnSampleAuth = activeSamples.some(
    (s) => s.authorizationId !== null && input.withdrawnAuthorizationIds.has(s.authorizationId)
  );
  if (
    (input.complianceState === 'withdrawal_affected' || hasWithdrawnSampleAuth) &&
    !input.allowWithdrawalOverride
  ) {
    throw new AppError(
      409,
      'DATASET_WITHDRAWAL_AFFECTED',
      'Dataset snapshot contains withdrawn assets; re-curate a clean version or supply an explicit admin override'
    );
  }

  const shaSplits = new Map<string, Set<string>>();
  const groupSplits = new Map<string, Set<string>>();
  const manifestSamples: TrainingManifestSample[] = [];
  const classDistribution: Record<string, number> = {};
  const annotationVersionIds: string[] = [];
  const annotationPayloadSha256s: Record<string, string> = {};
  const assetSha256s: Record<string, string> = {};
  let regressionTargetVariable: string | null = null;
  let regressionTargetUnit: string | null = null;

  for (const sample of activeSamples) {
    const splitVal = sample.split as DatasetSplit;
    if (splitVal !== 'train' && splitVal !== 'val' && splitVal !== 'test') {
      throw new AppError(422, 'INVALID_SPLIT_VALUE', `Unsupported dataset split '${sample.split}'`);
    }

    const shaSet = shaSplits.get(sample.assetSha256) ?? new Set<string>();
    shaSet.add(splitVal);
    shaSplits.set(sample.assetSha256, shaSet);
    if (shaSet.size > 1) {
      throw new AppError(
        409,
        'DATASET_LEAKAGE_DETECTED',
        `Exact duplicate media SHA-256 ${sample.assetSha256} spans multiple splits`
      );
    }

    const grpSet = groupSplits.get(sample.acquisitionGroupKey) ?? new Set<string>();
    grpSet.add(splitVal);
    groupSplits.set(sample.acquisitionGroupKey, grpSet);
    if (grpSet.size > 1) {
      throw new AppError(
        409,
        'DATASET_LEAKAGE_DETECTED',
        `Physical acquisition group '${sample.acquisitionGroupKey}' spans multiple splits`
      );
    }

    if (!sample.annotationVersionId || !sample.annotationPayloadSha256) {
      throw new AppError(
        422,
        'MISSING_ANNOTATION_VERSION',
        `Snapshot sample '${sample.assetId}' is missing frozen annotation_version_id or annotation_payload_sha256`
      );
    }

    const annVer = input.annotationVersions.get(sample.annotationVersionId);
    if (!annVer) {
      throw new AppError(
        409,
        'MISSING_ANNOTATION_VERSION',
        `Referenced annotation version '${sample.annotationVersionId}' for asset '${sample.assetId}' does not exist`
      );
    }
    if (annVer.assetId !== sample.assetId) {
      throw new AppError(
        409,
        'ANNOTATION_HASH_MISMATCH',
        `Annotation version '${annVer.id}' belongs to asset '${annVer.assetId}', not '${sample.assetId}'`
      );
    }

    const computedPayloadSha = canonicalJsonSha256(annVer.payloadJson);
    if (
      annVer.payloadSha256 !== sample.annotationPayloadSha256 ||
      computedPayloadSha !== sample.annotationPayloadSha256
    ) {
      throw new AppError(
        409,
        'ANNOTATION_HASH_MISMATCH',
        `Annotation payload SHA-256 mismatch for asset '${sample.assetId}' version '${annVer.id}'`
      );
    }

    const parentAnn = input.parentAnnotations.get(annVer.annotationId);
    if (
      parentAnn &&
      parentAnn.currentVersion === annVer.version &&
      parentAnn.verificationStatus === 'rejected'
    ) {
      throw new AppError(
        409,
        'ANNOTATION_REJECTED',
        `Frozen annotation version '${annVer.id}' for asset '${sample.assetId}' was rejected and cannot be used for training`
      );
    }

    if (!isTrainableAnnotationForArchitecture(annVer.annotationType, input.architecture)) {
      throw new AppError(
        422,
        'UNSUPPORTED_TASK_ANNOTATION_COMBINATION',
        `Annotation type '${annVer.annotationType}' on version '${annVer.id}' cannot be trained with ${archTaskType} architecture '${input.architecture}'`
      );
    }

    const validation = validateAnnotationPayloadForProblem({
      problemType,
      annotationType: annVer.annotationType,
      payload: annVer.payloadJson
    });
    if (!validation.valid) {
      throw new AppError(422, validation.code, validation.reason);
    }

    let spatialTargets: TrainingManifestSample['spatial_targets'] | undefined;
    if (archTaskType === 'detection') {
      const boxes = extractSpatialDetectionBoxes(annVer.payloadJson, annVer.annotationType);
      if (boxes.length === 0) {
        throw new AppError(
          422,
          'INVALID_ANNOTATION_PAYLOAD',
          `Detection sample '${sample.assetId}' has zero valid labeled bounding boxes`
        );
      }
      spatialTargets = { boxes };
    } else if (archTaskType === 'segmentation') {
      const instances = extractSpatialSegmentationInstances(annVer.payloadJson);
      if (instances.length === 0) {
        throw new AppError(
          422,
          'INVALID_ANNOTATION_PAYLOAD',
          `Segmentation sample '${sample.assetId}' has zero valid labeled polygons or masks`
        );
      }
      const resolvedInstances: Array<{
        label: string;
        polygons: number[][][];
        mask_path?: string;
      }> = [];
      for (const inst of instances) {
        let maskPath: string | undefined;
        if (inst.mask_storage_key) {
          try {
            maskPath = input.resolveMediaPath(inst.mask_storage_key);
          } catch {
            throw new AppError(
              422,
              'INVALID_ANNOTATION_PAYLOAD',
              `Segmentation sample '${sample.assetId}' has unsafe mask_storage_key '${inst.mask_storage_key}'`
            );
          }
          if (input.verifyDiskAssetSha256) {
            await input.verifyDiskAssetSha256(inst.mask_storage_key);
          }
        }
        resolvedInstances.push({
          label: inst.label,
          polygons: inst.polygons,
          ...(maskPath ? { mask_path: maskPath } : {})
        });
      }
      spatialTargets = {
        instances: resolvedInstances
      };
    }

    let normalizedSampleLabel = validation.normalized_label;
    let regressionTarget: {
      target_value: number;
      target_variable: string;
      target_unit: string;
    } | null = null;

    if (archTaskType === 'anomaly') {
      const norm = normalizeAnomalyLabel(validation.normalized_label);
      if (!norm) {
        throw new AppError(
          422,
          'INVALID_ANNOTATION_PAYLOAD',
          `Anomaly sample '${sample.assetId}' requires label 'normal' or 'anomalous'`
        );
      }
      if (splitVal === 'train' && norm !== 'normal') {
        throw new AppError(
          422,
          'INVALID_ANNOTATION_PAYLOAD',
          `Normal-only anomaly trainer requires train split to contain 'normal' samples only (found '${norm}' on '${sample.assetId}')`
        );
      }
      normalizedSampleLabel = norm;
    } else if (archTaskType === 'regression') {
      regressionTarget = extractRegressionTarget(annVer.payloadJson);
      if (!regressionTarget) {
        throw new AppError(
          422,
          'INVALID_ANNOTATION_PAYLOAD',
          `Regression sample '${sample.assetId}' requires finite numeric 'target_value' and non-empty 'target_variable'`
        );
      }
      if (
        regressionTargetVariable !== null &&
        regressionTarget.target_variable !== regressionTargetVariable
      ) {
        throw new AppError(
          422,
          'INVALID_ANNOTATION_PAYLOAD',
          `Regression dataset cannot mix target variables ('${regressionTargetVariable}' vs '${regressionTarget.target_variable}')`
        );
      }
      if (regressionTargetUnit !== null && regressionTarget.target_unit !== regressionTargetUnit) {
        throw new AppError(
          422,
          'INVALID_ANNOTATION_PAYLOAD',
          `Regression dataset cannot mix target units ('${regressionTargetUnit}' vs '${regressionTarget.target_unit}')`
        );
      }
      regressionTargetVariable = regressionTarget.target_variable;
      regressionTargetUnit = regressionTarget.target_unit;
      normalizedSampleLabel = regressionTarget.target_variable;
    }

    const asset = input.assets.get(sample.assetId);
    if (!asset) {
      throw new AppError(409, 'MEDIA_INTEGRITY_MISMATCH', `Asset '${sample.assetId}' not found`);
    }
    if (
      asset.state !== 'ready' ||
      classifyAssetVerification({
        state: asset.state,
        verifiedProbedAt: asset.verifiedProbedAt,
        purgedAt: asset.purgedAt
      }) !== 'verified' ||
      asset.softDeletedAt !== null ||
      asset.purgedAt !== null
    ) {
      throw new AppError(
        409,
        'ASSET_NOT_READY',
        `Asset '${sample.assetId}' is no longer in verified ready state`
      );
    }
    if (asset.retentionMode === 'ephemeral') {
      throw new AppError(
        422,
        'TRAINING_PRECONDITION_FAILED',
        `Asset '${sample.assetId}' has ephemeral retention and cannot be trained`
      );
    }
    if (asset.sha256 !== sample.assetSha256) {
      throw new AppError(
        409,
        'MEDIA_INTEGRITY_MISMATCH',
        `Asset '${sample.assetId}' checksum drifted from snapshot record`
      );
    }

    if (input.verifyDiskAssetSha256) {
      const diskSha = await input.verifyDiskAssetSha256(asset.storageKey);
      if (diskSha !== sample.assetSha256) {
        throw new AppError(
          409,
          'MEDIA_INTEGRITY_MISMATCH',
          `On-disk original media SHA-256 mismatch for asset '${sample.assetId}'`
        );
      }
    }

    if (spatialTargets?.boxes && spatialTargets.boxes.length > 0) {
      for (const box of spatialTargets.boxes) {
        classDistribution[box.label] = (classDistribution[box.label] ?? 0) + 1;
      }
    } else if (spatialTargets?.instances && spatialTargets.instances.length > 0) {
      for (const inst of spatialTargets.instances) {
        classDistribution[inst.label] = (classDistribution[inst.label] ?? 0) + 1;
      }
    } else {
      classDistribution[normalizedSampleLabel] =
        (classDistribution[normalizedSampleLabel] ?? 0) + 1;
    }
    annotationVersionIds.push(annVer.id);
    annotationPayloadSha256s[annVer.id] = sample.annotationPayloadSha256;
    assetSha256s[sample.assetId] = sample.assetSha256;

    manifestSamples.push({
      asset_id: sample.assetId,
      split: splitVal,
      label: normalizedSampleLabel,
      path: input.resolveMediaPath(asset.storageKey),
      asset_sha256: sample.assetSha256,
      annotation_version_id: annVer.id,
      annotation_payload_sha256: sample.annotationPayloadSha256,
      annotation_type: annVer.annotationType,
      acquisition_group_key: sample.acquisitionGroupKey,
      authorization_id: sample.authorizationId,
      image_width: asset.width ?? null,
      image_height: asset.height ?? null,
      ...(regressionTarget
        ? {
            numeric_target: regressionTarget.target_value,
            target_variable: regressionTarget.target_variable,
            target_unit: regressionTarget.target_unit
          }
        : {}),
      ...(spatialTargets ? { spatial_targets: spatialTargets } : {})
    });
  }

  if (!manifestSamples.some((s) => s.split === 'train')) {
    throw new AppError(
      422,
      'EMPTY_TRAIN_SPLIT',
      'Published dataset snapshot must contain at least one sample in the train split'
    );
  }

  return {
    dataset_id: dataset.id,
    dataset_name: dataset.name,
    dataset_version_id: version.id,
    dataset_version: version.version,
    problem_type: problemType,
    dataset_snapshot_sha256: version.snapshotSha256,
    preprocessing_version: getPreprocessingVersionForArchitecture(input.architecture),
    samples: manifestSamples,
    class_distribution: classDistribution,
    annotation_version_ids: annotationVersionIds,
    annotation_payload_sha256s: annotationPayloadSha256s,
    asset_sha256s: assetSha256s
  };
}

export async function loadVerifiedPublishedSnapshotForTraining(input: {
  db: AppDb;
  mediaStorage: MediaStorageAdapter;
  workspaceId: string;
  projectId: string;
  datasetVersionId: string;
  architecture: TrainingArchitecture | string;
  allowWithdrawalOverride: boolean;
  verifyDiskMedia?: boolean;
}): Promise<VerifiedTrainingSnapshot> {
  const verRows = await input.db
    .select({
      version: trainingDatasetVersions,
      dataset: trainingDatasets
    })
    .from(trainingDatasetVersions)
    .innerJoin(trainingDatasets, eq(trainingDatasets.id, trainingDatasetVersions.datasetId))
    .where(
      and(
        eq(trainingDatasetVersions.id, input.datasetVersionId),
        eq(trainingDatasetVersions.workspaceId, input.workspaceId),
        eq(trainingDatasets.projectId, input.projectId)
      )
    )
    .limit(1);

  const target = verRows[0];
  if (!target) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Dataset version not found in project');
  }

  const sampleRows = await input.db
    .select()
    .from(trainingDatasetSamples)
    .where(eq(trainingDatasetSamples.datasetVersionId, target.version.id));

  const compRows = await input.db
    .select()
    .from(datasetComplianceStatus)
    .where(eq(datasetComplianceStatus.datasetVersionId, target.version.id))
    .limit(1);
  const complianceState = compRows[0]?.complianceState ?? 'clean';

  const activeSampleRows = sampleRows.filter((s) => s.split !== null);
  const annVersionIds = Array.from(
    new Set(
      activeSampleRows.map((s) => s.annotationVersionId).filter((id): id is string => Boolean(id))
    )
  );
  const assetIds = Array.from(new Set(activeSampleRows.map((s) => s.assetId)));
  const authIds = Array.from(
    new Set(
      activeSampleRows.map((s) => s.authorizationId).filter((id): id is string => Boolean(id))
    )
  );

  const annVersionRows =
    annVersionIds.length > 0
      ? await input.db
          .select()
          .from(assetAnnotationVersions)
          .where(inArray(assetAnnotationVersions.id, annVersionIds))
      : [];
  const annVersionMap = new Map(annVersionRows.map((v) => [v.id, v]));

  const parentAnnIds = Array.from(new Set(annVersionRows.map((v) => v.annotationId)));
  const parentAnnRows =
    parentAnnIds.length > 0
      ? await input.db
          .select({
            id: assetAnnotations.id,
            currentVersion: assetAnnotations.currentVersion,
            verificationStatus: assetAnnotations.verificationStatus
          })
          .from(assetAnnotations)
          .where(inArray(assetAnnotations.id, parentAnnIds))
      : [];
  const parentAnnMap = new Map(parentAnnRows.map((a) => [a.id, a]));

  const assetRows =
    assetIds.length > 0
      ? await input.db.select().from(mediaAssets).where(inArray(mediaAssets.id, assetIds))
      : [];
  const assetMap = new Map(assetRows.map((a) => [a.id, a]));

  const authRows =
    authIds.length > 0
      ? await input.db
          .select({
            id: trainingAuthorizations.id,
            status: trainingAuthorizations.status
          })
          .from(trainingAuthorizations)
          .where(inArray(trainingAuthorizations.id, authIds))
      : [];
  const withdrawnAuthIds = new Set(
    authRows.filter((a) => a.status === 'withdrawn').map((a) => a.id)
  );

  const verifyDisk =
    input.verifyDiskMedia === false
      ? undefined
      : async (storageKey: string): Promise<string> => {
          try {
            const bytes = await input.mediaStorage.read(storageKey);
            return crypto.createHash('sha256').update(bytes).digest('hex');
          } catch {
            throw new AppError(
              409,
              'MEDIA_INTEGRITY_MISMATCH',
              `Original media file missing or unreadable at storage key '${storageKey}'`
            );
          }
        };

  return reconstructAndValidateSnapshotForTraining({
    dataset: target.dataset,
    version: target.version,
    samples: sampleRows,
    annotationVersions: annVersionMap,
    parentAnnotations: parentAnnMap,
    assets: assetMap,
    withdrawnAuthorizationIds: withdrawnAuthIds,
    complianceState,
    allowWithdrawalOverride: input.allowWithdrawalOverride,
    architecture: input.architecture,
    verifyDiskAssetSha256: verifyDisk,
    resolveMediaPath: (storageKey) => input.mediaStorage.resolveAbsolutePath(storageKey)
  });
}
