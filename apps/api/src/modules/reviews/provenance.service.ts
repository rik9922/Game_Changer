import crypto from 'node:crypto';
import type {
  AnnotationRecord,
  ExportFormat,
  ResultComparisonResponse,
  ResultComparisonSummary,
  ResultCorrection,
  ResultProvenanceManifest,
  ReviewDecision,
  ReviewRecord,
  SourceMediaProvenance
} from '@camera-intel/api-contracts';
import { asc, desc, eq, inArray } from 'drizzle-orm';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import {
  analysisJobs,
  analysisResults,
  annotations,
  calibrationProfiles,
  captureSessions,
  jobInputs,
  measurements,
  mediaAssets,
  mediaDerivatives,
  modelArtifacts,
  modelQualificationReports,
  projects,
  qualityAssessments,
  restorationRuns,
  resultCorrections,
  reviewRecords,
  taskPackVersions,
  trainingDatasetVersions,
  trainingDatasets,
  workspaces
} from '../../db/schema.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';
import { classifyAssetVerification } from '../media/media-lifecycle.service.js';
import {
  extractResultOverlayBoxes,
  renderFallbackOverlayPng,
  renderInspectionOverlayPng
} from './export-overlay-png.js';
import { renderInspectionPdf } from './export-pdf.js';

const SENSITIVE_KEY_PATTERNS = [
  'gps',
  'latitude',
  'longitude',
  'altitude',
  'location',
  'coordinates',
  'serial',
  'imei',
  'mac_address',
  'ip_address',
  'email',
  'phone',
  'owner_name'
];

function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (lower === 'lat' || lower === 'lon' || lower === 'lng') {
    return true;
  }
  return SENSITIVE_KEY_PATTERNS.some((pattern) => lower.includes(pattern));
}

function redactUnknown(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => redactUnknown(item));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (isSensitiveKey(key)) {
        continue;
      }
      out[key] = redactUnknown(val);
    }
    return out;
  }
  return value;
}

/** Strips location, EXIF GPS, serial, and PII keys when redaction is enabled. */
export function redactSensitiveMetadata(
  input: Record<string, unknown>,
  redact: boolean
): Record<string, unknown> {
  if (!redact) {
    return { ...input };
  }
  return redactUnknown(input) as Record<string, unknown>;
}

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

function sha256Hex(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

export function serializeAnnotationRow(row: typeof annotations.$inferSelect): AnnotationRecord {
  return {
    id: row.id,
    result_id: row.resultId,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    media_asset_id: row.mediaAssetId,
    author_user_id: row.authorUserId,
    kind: row.kind as AnnotationRecord['kind'],
    body: row.body,
    geometry: row.geometryJson,
    status: row.status as AnnotationRecord['status'],
    resolved_by_user_id: row.resolvedByUserId,
    resolved_at: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    revision: row.revision,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString()
  };
}

export function serializeReviewRow(row: typeof reviewRecords.$inferSelect): ReviewRecord {
  return {
    id: row.id,
    result_id: row.resultId,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    reviewer_user_id: row.reviewerUserId,
    decision: row.decision as ReviewDecision,
    rationale: row.rationale,
    evidence_refs: row.evidenceRefsJson,
    provenance_snapshot_sha256: row.provenanceSnapshotSha256,
    revision: row.revision,
    created_at: row.createdAt.toISOString()
  };
}

function serializeCorrectionRow(row: typeof resultCorrections.$inferSelect): ResultCorrection {
  return {
    id: row.id,
    result_id: row.resultId,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    author_user_id: row.authorUserId,
    correction_type: row.correctionType as ResultCorrection['correction_type'],
    target_instance_id: row.targetInstanceId,
    original_label: row.originalLabel,
    corrected_label: row.correctedLabel,
    count_delta: row.countDelta,
    foreign_count_delta: row.foreignCountDelta,
    geometry: row.geometryJson,
    rationale: row.rationale,
    created_at: row.createdAt.toISOString()
  };
}

export interface FullResultBundle {
  resultRow: typeof analysisResults.$inferSelect;
  jobRow: typeof analysisJobs.$inferSelect;
  manifest: ResultProvenanceManifest;
  primaryImageStorageKey: string | null;
  annotationsList: AnnotationRecord[];
  correctionsList: ResultCorrection[];
  reviewsList: ReviewRecord[];
  measurementsList: Array<{
    id: string;
    measurement_kind: string;
    label: string | null;
    value: number;
    unit: string;
    coordinate_space: string;
    method: string;
    validity_status: string;
    calibration_profile_id: string | null;
    created_at: string;
  }>;
}

/** Collects full cryptographic provenance and live on-disk media integrity checks for a result. */
export async function buildResultProvenance(
  db: AppDb,
  mediaStorage: MediaStorageAdapter,
  resultId: string,
  redact: boolean
): Promise<FullResultBundle> {
  const resultRows = await db
    .select()
    .from(analysisResults)
    .where(eq(analysisResults.id, resultId))
    .limit(1);
  const resultRow = resultRows[0];
  if (!resultRow) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis result not found');
  }

  const jobRows = await db
    .select()
    .from(analysisJobs)
    .where(eq(analysisJobs.id, resultRow.jobId))
    .limit(1);
  const jobRow = jobRows[0];
  if (!jobRow) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Parent analysis job not found');
  }

  let taskPackRow: typeof taskPackVersions.$inferSelect | undefined;
  if (jobRow.taskPackVersionId) {
    const tpRows = await db
      .select()
      .from(taskPackVersions)
      .where(eq(taskPackVersions.id, jobRow.taskPackVersionId))
      .limit(1);
    taskPackRow = tpRows[0];
  }

  const inputRows = await db
    .select({
      role: jobInputs.role,
      asset: mediaAssets,
      deviceId: captureSessions.deviceId,
      captureContextJson: captureSessions.captureContextJson,
      inputDerivativeId: jobInputs.inputDerivativeId,
      qualityAssessmentId: jobInputs.qualityAssessmentId,
      restorationRunId: jobInputs.restorationRunId
    })
    .from(jobInputs)
    .innerJoin(mediaAssets, eq(mediaAssets.id, jobInputs.mediaAssetId))
    .leftJoin(captureSessions, eq(captureSessions.id, mediaAssets.captureSessionId))
    .where(eq(jobInputs.jobId, jobRow.id))
    .orderBy(asc(jobInputs.inputOrder));

  let primaryImageStorageKey: string | null = inputRows[0]?.asset.storageKey ?? null;
  if (inputRows[0]?.inputDerivativeId) {
    const derivRows = await db
      .select({ storageKey: mediaDerivatives.storageKey })
      .from(mediaDerivatives)
      .where(eq(mediaDerivatives.id, inputRows[0].inputDerivativeId))
      .limit(1);
    if (derivRows[0]?.storageKey) {
      primaryImageStorageKey = derivRows[0].storageKey;
    }
  }

  const qaIds = Array.from(
    new Set(inputRows.map((r) => r.qualityAssessmentId).filter((x): x is string => Boolean(x)))
  );
  const rrIds = Array.from(
    new Set(inputRows.map((r) => r.restorationRunId).filter((x): x is string => Boolean(x)))
  );
  const qaRows =
    qaIds.length > 0
      ? await db.select().from(qualityAssessments).where(inArray(qualityAssessments.id, qaIds))
      : [];
  const rrRows =
    rrIds.length > 0
      ? await db.select().from(restorationRuns).where(inArray(restorationRuns.id, rrIds))
      : [];
  const qaMap = new Map(qaRows.map((q) => [q.id, q]));
  const rrMap = new Map(rrRows.map((r) => [r.id, r]));

  const sourceMedia: SourceMediaProvenance[] = [];
  for (const row of inputRows) {
    const verificationStatus = classifyAssetVerification(row.asset);
    let liveSha256: string | null = null;
    let integrityStatus: SourceMediaProvenance['integrity_status'] = 'missing';
    const isOwnerExceptionPurged =
      row.asset.state === 'purged' && row.asset.purgeExceptionReason !== null;

    if (isOwnerExceptionPurged) {
      integrityStatus = 'purged_by_owner_exception';
    } else {
      try {
        const exists = await mediaStorage.exists(row.asset.storageKey);
        if (exists) {
          const hashed = await mediaStorage.hashStoredFile(row.asset.storageKey);
          liveSha256 = hashed.sha256;
          integrityStatus = liveSha256 === row.asset.sha256 ? 'verified' : 'mismatch';
        }
      } catch {
        liveSha256 = null;
        integrityStatus = 'missing';
      }
    }

    const mergedContext = {
      ...redactSensitiveMetadata(row.captureContextJson ?? {}, redact),
      asset_metadata: redactSensitiveMetadata(row.asset.metadataJson ?? {}, redact)
    };

    const qa = row.qualityAssessmentId ? qaMap.get(row.qualityAssessmentId) : undefined;
    const rr = row.restorationRunId ? rrMap.get(row.restorationRunId) : undefined;

    sourceMedia.push({
      media_asset_id: row.asset.id,
      role: row.role,
      original_filename: row.asset.originalFilename,
      mime_type: row.asset.mimeType,
      byte_size: row.asset.byteSize,
      recorded_sha256: row.asset.sha256,
      live_sha256: liveSha256,
      integrity_status: integrityStatus,
      verification_status: verificationStatus,
      ...(isOwnerExceptionPurged ? { purge_exception_reason: row.asset.purgeExceptionReason } : {}),
      ...(qa
        ? {
            quality_assessment: {
              id: qa.id,
              quality_profile_id: qa.qualityProfileId,
              quality_profile_version: qa.qualityProfileVersion,
              quality_profile_sha256: qa.qualityProfileSha256,
              verdict: qa.verdict
            }
          }
        : {}),
      ...(rr
        ? {
            restoration_run: {
              id: rr.id,
              restoration_profile_id: rr.restorationProfileId,
              restoration_profile_version: rr.restorationProfileVersion,
              restoration_profile_sha256: rr.restorationProfileSha256,
              allowed_for_quantitative_measurement: rr.allowedForQuantitativeMeasurement,
              output_derivative_id: rr.outputDerivativeId,
              caution_flags: rr.cautionFlagsJson
            }
          }
        : {}),
      captured_at: row.asset.capturedAt ? row.asset.capturedAt.toISOString() : null,
      width: row.asset.width,
      height: row.asset.height,
      device_id: row.deviceId ?? null,
      capture_context: mergedContext
    });
  }

  const measurementRows = await db
    .select()
    .from(measurements)
    .where(eq(measurements.resultId, resultRow.id))
    .orderBy(asc(measurements.createdAt));

  const calibrationIds = Array.from(
    new Set(
      measurementRows
        .map((m) => m.calibrationProfileId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
    )
  );
  const nestedCal =
    jobRow.parametersJson.calibration &&
    typeof jobRow.parametersJson.calibration === 'object' &&
    !Array.isArray(jobRow.parametersJson.calibration)
      ? (jobRow.parametersJson.calibration as Record<string, unknown>)
      : null;
  const paramCalId =
    (typeof jobRow.parametersJson.calibration_profile_id === 'string'
      ? jobRow.parametersJson.calibration_profile_id
      : null) ??
    (typeof nestedCal?.calibration_profile_id === 'string'
      ? nestedCal.calibration_profile_id
      : null);
  if (
    typeof paramCalId === 'string' &&
    paramCalId.length > 0 &&
    !calibrationIds.includes(paramCalId)
  ) {
    calibrationIds.push(paramCalId);
  }

  const calRows =
    calibrationIds.length > 0
      ? await db
          .select()
          .from(calibrationProfiles)
          .where(inArray(calibrationProfiles.id, calibrationIds))
      : [];

  const annotationRows = await db
    .select()
    .from(annotations)
    .where(eq(annotations.resultId, resultRow.id))
    .orderBy(asc(annotations.createdAt));
  const annotationsList = annotationRows.map(serializeAnnotationRow);

  const correctionRows = await db
    .select()
    .from(resultCorrections)
    .where(eq(resultCorrections.resultId, resultRow.id))
    .orderBy(asc(resultCorrections.createdAt));
  const correctionsList = correctionRows.map(serializeCorrectionRow);

  const reviewRows = await db
    .select()
    .from(reviewRecords)
    .where(eq(reviewRecords.resultId, resultRow.id))
    .orderBy(desc(reviewRecords.revision));
  const reviewsList = reviewRows.map(serializeReviewRow);

  const netCountDelta = correctionsList.reduce((acc, item) => acc + item.count_delta, 0);
  const netForeignCountDelta = correctionsList.reduce(
    (acc, item) => acc + item.foreign_count_delta,
    0
  );

  let modelDeploymentProv: ResultProvenanceManifest['model_deployment'];
  if (resultRow.modelArtifactId) {
    const modRows = await db
      .select({
        trainingRunId: modelArtifacts.trainingRunId,
        datasetVersionId: modelArtifacts.datasetVersionId,
        licenceJson: modelArtifacts.licenceJson,
        qualificationStatus: modelArtifacts.qualificationStatus
      })
      .from(modelArtifacts)
      .where(eq(modelArtifacts.id, resultRow.modelArtifactId))
      .limit(1);
    const modMeta = modRows[0];
    let dsName: string | null = null;
    let dsVerNum: number | null = null;
    let dsSnapSha: string | null = null;
    if (modMeta?.datasetVersionId) {
      const dsRows = await db
        .select({
          version: trainingDatasetVersions.version,
          snapshotSha256: trainingDatasetVersions.snapshotSha256,
          datasetName: trainingDatasets.name
        })
        .from(trainingDatasetVersions)
        .innerJoin(trainingDatasets, eq(trainingDatasets.id, trainingDatasetVersions.datasetId))
        .where(eq(trainingDatasetVersions.id, modMeta.datasetVersionId))
        .limit(1);
      dsName = dsRows[0]?.datasetName ?? null;
      dsVerNum = dsRows[0]?.version ?? null;
      dsSnapSha = dsRows[0]?.snapshotSha256 ?? null;
    }
    const qualRows = await db
      .select({ qualificationVerdict: modelQualificationReports.qualificationVerdict })
      .from(modelQualificationReports)
      .where(eq(modelQualificationReports.modelArtifactId, resultRow.modelArtifactId))
      .orderBy(desc(modelQualificationReports.createdAt))
      .limit(1);
    modelDeploymentProv = {
      model_deployment_id: resultRow.modelDeploymentId ?? null,
      model_artifact_id: resultRow.modelArtifactId,
      model_artifact_kind: resultRow.modelArtifactKind ?? null,
      model_name: resultRow.modelName ?? null,
      model_version: resultRow.modelVersion ?? null,
      model_sha256: resultRow.modelSha256 ?? null,
      model_signature_status: resultRow.modelSignatureStatus ?? null,
      training_run_id: modMeta?.trainingRunId ?? null,
      dataset_version_id: modMeta?.datasetVersionId ?? null,
      dataset_name: dsName,
      dataset_version: dsVerNum,
      dataset_snapshot_sha256: dsSnapSha,
      qualification_verdict:
        qualRows[0]?.qualificationVerdict ?? modMeta?.qualificationStatus ?? null,
      model_licence: redactSensitiveMetadata(modMeta?.licenceJson ?? {}, redact)
    };
  }

  const [wsRow, prjRow] = await Promise.all([
    db
      .select({ name: workspaces.name })
      .from(workspaces)
      .where(eq(workspaces.id, resultRow.workspaceId))
      .limit(1)
      .then((rows) => rows[0] ?? null),
    db
      .select({ name: projects.name })
      .from(projects)
      .where(eq(projects.id, resultRow.projectId))
      .limit(1)
      .then((rows) => rows[0] ?? null)
  ]);

  const rawJobSample =
    jobRow.parametersJson.sample_metadata &&
    typeof jobRow.parametersJson.sample_metadata === 'object' &&
    !Array.isArray(jobRow.parametersJson.sample_metadata)
      ? (jobRow.parametersJson.sample_metadata as Record<string, unknown>)
      : null;
  const pickStr = (v: unknown): string | null =>
    typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
  const pickFromSourceMedia = (keys: string[]): string | null => {
    for (const sm of sourceMedia) {
      const am =
        sm.capture_context.asset_metadata &&
        typeof sm.capture_context.asset_metadata === 'object' &&
        !Array.isArray(sm.capture_context.asset_metadata)
          ? (sm.capture_context.asset_metadata as Record<string, unknown>)
          : null;
      for (const k of keys) {
        const fromAsset = am ? pickStr(am[k]) : null;
        if (fromAsset) return fromAsset;
        const fromCtx = pickStr(sm.capture_context[k]);
        if (fromCtx) return fromCtx;
      }
    }
    return null;
  };

  const sampleIdentification: NonNullable<ResultProvenanceManifest['sample_identification']> = {
    sample_id:
      pickStr(rawJobSample?.sample_id) ?? pickFromSourceMedia(['sample_id', 'specimen_id']),
    specimen_id:
      pickFromSourceMedia(['specimen_id', 'sample_id']) ?? pickStr(rawJobSample?.sample_id),
    batch_id: pickStr(rawJobSample?.batch_id) ?? pickFromSourceMedia(['batch_id']),
    material_name:
      pickStr(rawJobSample?.material_name) ?? pickFromSourceMedia(['material_name', 'material']),
    project_name: prjRow?.name ?? null,
    workspace_name: wsRow?.name ?? null
  };

  const execMeta = (resultRow.executionJson ?? {}) as Record<string, unknown>;
  const modelRefs = Array.isArray(taskPackRow?.manifestJson?.model_references)
    ? (taskPackRow.manifestJson.model_references as Array<Record<string, unknown>>)
    : [];
  const primaryRef = modelRefs[0];
  const algorithmOrModel: NonNullable<ResultProvenanceManifest['algorithm_or_model']> =
    modelDeploymentProv
      ? {
          kind: modelDeploymentProv.model_artifact_kind ?? 'trained_model',
          name: modelDeploymentProv.model_name ?? modelDeploymentProv.model_artifact_id,
          version: modelDeploymentProv.model_version ?? 'unknown',
          sha256: modelDeploymentProv.model_sha256,
          licence: modelDeploymentProv.model_licence ?? taskPackRow?.licenceJson ?? {}
        }
      : {
          kind: 'builtin_algorithm',
          name:
            pickStr(execMeta.adapter) ??
            pickStr(primaryRef?.name) ??
            `${jobRow.taskPackId}-baseline`,
          version: pickStr(execMeta.algorithm_version) ?? pickStr(primaryRef?.version) ?? '0.1.0',
          sha256: taskPackRow?.manifestSha256 ?? jobRow.manifestSha256 ?? null,
          licence: redactSensitiveMetadata(taskPackRow?.licenceJson ?? {}, redact)
        };

  const coreWithoutTimestamp = {
    provenance_version: 'p12.provenance.v1',
    redacted: redact,
    result: {
      id: resultRow.id,
      job_id: resultRow.jobId,
      workspace_id: resultRow.workspaceId,
      project_id: resultRow.projectId,
      schema_version: resultRow.schemaVersion,
      status: resultRow.status,
      created_at: resultRow.createdAt.toISOString()
    },
    job: {
      id: jobRow.id,
      task_pack_id: jobRow.taskPackId,
      task_pack_version: jobRow.taskPackVersion,
      task_pack_version_id: jobRow.taskPackVersionId ?? resultRow.taskPackVersionId ?? null,
      manifest_sha256: jobRow.manifestSha256 ?? resultRow.taskPackManifestSha256 ?? null,
      worker_id: jobRow.workerId ?? null,
      parameters: redactSensitiveMetadata(jobRow.parametersJson ?? {}, redact),
      execution: resultRow.executionJson ?? {},
      created_at: jobRow.createdAt.toISOString(),
      started_at: jobRow.startedAt ? jobRow.startedAt.toISOString() : null,
      finished_at: jobRow.finishedAt ? jobRow.finishedAt.toISOString() : null
    },
    task_pack: taskPackRow
      ? {
          task_pack_id: taskPackRow.taskPackId,
          version: taskPackRow.version,
          manifest_sha256: taskPackRow.manifestSha256,
          licence: taskPackRow.licenceJson
        }
      : null,
    source_media: sourceMedia,
    all_source_media_verified:
      sourceMedia.length === 0 ? true : sourceMedia.every((m) => m.integrity_status === 'verified'),
    calibrations: calRows.map((c) => ({
      id: c.id,
      name: c.name,
      version: c.version,
      method: c.method,
      camera_model: c.cameraModel,
      status: c.status
    })),
    measurement_summary: {
      count: measurementRows.length,
      validated_count: measurementRows.filter((m) => m.validityStatus === 'validated').length,
      uncalibrated_count: measurementRows.filter((m) => m.validityStatus === 'uncalibrated').length,
      invalid_count: measurementRows.filter((m) => m.validityStatus === 'invalid').length
    },
    human_layer: {
      annotations_count: annotationsList.length,
      open_annotations_count: annotationsList.filter((a) => a.status === 'open').length,
      corrections_count: correctionsList.length,
      net_count_delta: netCountDelta,
      net_foreign_count_delta: netForeignCountDelta,
      latest_review: reviewsList[0] ?? null,
      review_history_count: reviewsList.length,
      original_result_immutable: true as const
    },
    sample_identification: sampleIdentification,
    algorithm_or_model: algorithmOrModel,
    ...(modelDeploymentProv ? { model_deployment: modelDeploymentProv } : {})
  };

  const provenanceSha256 = sha256Hex(canonicalJson(coreWithoutTimestamp));

  const manifest: ResultProvenanceManifest = {
    ...coreWithoutTimestamp,
    provenance_sha256: provenanceSha256,
    generated_at: new Date().toISOString()
  };

  return {
    resultRow,
    jobRow,
    manifest,
    primaryImageStorageKey,
    annotationsList,
    correctionsList,
    reviewsList,
    measurementsList: measurementRows.map((m) => ({
      id: m.id,
      measurement_kind: m.measurementKind,
      label: m.label,
      value: m.value,
      unit: m.unit,
      coordinate_space: m.coordinateSpace,
      method: m.method,
      validity_status: m.validityStatus,
      calibration_profile_id: m.calibrationProfileId,
      created_at: m.createdAt.toISOString()
    }))
  };
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const isNumeric = /^-?\d+(\.\d+)?$/.test(raw);
  const neutralized = !isNumeric && /^[=+@-]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(neutralized) || neutralized !== raw) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export interface RenderExportInput {
  format: ExportFormat;
  manifest: ResultProvenanceManifest;
  resultPayload: Record<string, unknown>;
  resultQuality: Record<string, unknown>;
  resultLimitations: string[];
  annotations: AnnotationRecord[];
  corrections: ResultCorrection[];
  reviews: ReviewRecord[];
  measurements: FullResultBundle['measurementsList'];
  includeAnnotations: boolean;
  includeCorrections: boolean;
  includeReviews: boolean;
}

/** Renders a verifiable self-contained JSON, CSV, HTML, PDF, or Overlay PNG export artifact synchronously. */
export function renderExportDocument(input: RenderExportInput): {
  buffer: Buffer;
  mimeType: string;
} {
  if (input.format === 'pdf') {
    return {
      buffer: renderInspectionPdf(input),
      mimeType: 'application/pdf'
    };
  }
  if (input.format === 'overlay_png') {
    const overlays = extractResultOverlayBoxes(
      input.resultPayload,
      input.annotations,
      input.includeAnnotations
    );
    const width = input.manifest.source_media[0]?.width ?? 640;
    const height = input.manifest.source_media[0]?.height ?? 480;
    return {
      buffer: renderFallbackOverlayPng(width, height, overlays),
      mimeType: 'image/png'
    };
  }
  if (input.format === 'json') {
    const abstained = Boolean(input.resultPayload.abstained);
    const abstentionReasons = Array.isArray(input.resultPayload.abstention_reasons)
      ? input.resultPayload.abstention_reasons
      : [];
    const doc = {
      export_schema: 'p12.export.v1',
      reproducible_report: {
        report_schema: 'p39.reproducible_inspection_report.v1',
        inspection_identity: {
          result_id: input.manifest.result.id,
          job_id: input.manifest.job.id,
          project_id: input.manifest.result.project_id,
          workspace_id: input.manifest.result.workspace_id,
          inspected_at: input.manifest.result.created_at,
          generated_at: input.manifest.generated_at
        },
        sample_identification: input.manifest.sample_identification ?? null,
        capture_devices: input.manifest.source_media.map((s) => ({
          media_asset_id: s.media_asset_id,
          original_filename: s.original_filename,
          recorded_sha256: s.recorded_sha256,
          device_id: s.device_id,
          captured_at: s.captured_at,
          integrity_status: s.integrity_status
        })),
        task_pack: input.manifest.task_pack,
        model_and_lineage: {
          algorithm_or_model: input.manifest.algorithm_or_model ?? null,
          model_deployment: input.manifest.model_deployment ?? null
        },
        calibration_profiles: input.manifest.calibrations,
        quality_and_abstentions: {
          result_quality: input.resultQuality,
          abstained,
          abstention_reasons: abstentionReasons
        },
        measurement_summary: input.manifest.measurement_summary,
        reviewer_decision: input.manifest.human_layer.latest_review,
        limitations: input.resultLimitations,
        licence_and_provenance: {
          task_pack_licence: input.manifest.task_pack?.licence ?? null,
          model_licence: input.manifest.model_deployment?.model_licence ?? null,
          provenance_sha256: input.manifest.provenance_sha256,
          provenance_version: input.manifest.provenance_version
        }
      },
      provenance_manifest: input.manifest,
      original_ai_result: {
        id: input.manifest.result.id,
        status: input.manifest.result.status,
        schema_version: input.manifest.result.schema_version,
        payload: input.resultPayload,
        quality: input.resultQuality,
        limitations: input.resultLimitations
      },
      measurements: input.measurements,
      annotations: input.includeAnnotations ? input.annotations : [],
      corrections: input.includeCorrections ? input.corrections : [],
      reviews: input.includeReviews ? input.reviews : []
    };
    return {
      buffer: Buffer.from(`${JSON.stringify(doc, null, 2)}\n`, 'utf8'),
      mimeType: 'application/json; charset=utf-8'
    };
  }

  if (input.format === 'csv') {
    const rows: string[][] = [
      [
        'section',
        'record_id',
        'kind_or_status',
        'label_or_decision',
        'value_or_delta',
        'unit',
        'actor_or_method',
        'timestamp',
        'notes_or_sha256'
      ],
      [
        'provenance',
        input.manifest.result.id,
        input.manifest.all_source_media_verified ? 'verified' : 'unverified',
        `${input.manifest.job.task_pack_id}@${input.manifest.job.task_pack_version}`,
        String(input.manifest.human_layer.net_count_delta),
        'net_count_delta',
        input.manifest.job.worker_id ?? 'worker',
        input.manifest.generated_at,
        `provenance_sha256=${input.manifest.provenance_sha256};redacted=${String(input.manifest.redacted)}`
      ]
    ];

    if (typeof input.resultPayload.defect_candidate_count === 'number') {
      const mfgNotes = [
        `human_review_required=${String(Boolean(input.resultPayload.human_review_required))}`
      ];
      if (typeof input.resultPayload.scoring_mode === 'string') {
        mfgNotes.push(`scoring_mode=${input.resultPayload.scoring_mode}`);
      }
      if (typeof input.resultPayload.glare_suppressed_fraction === 'number') {
        mfgNotes.push(
          `glare_suppressed_fraction=${input.resultPayload.glare_suppressed_fraction.toFixed(4)}`
        );
      }
      rows.push([
        'result_metric',
        input.manifest.result.id,
        String(input.resultPayload.capture_quality_verdict ?? 'unknown'),
        'defect_candidate_count',
        String(input.resultPayload.defect_candidate_count),
        'candidates',
        String(input.resultPayload.benchmark_status ?? 'surface_pack'),
        input.manifest.result.created_at,
        mfgNotes.join(';')
      ]);
    }
    if (
      typeof input.resultPayload.feature_count === 'number' &&
      input.resultPayload.morphology_summary &&
      typeof input.resultPayload.morphology_summary === 'object'
    ) {
      const ms = input.resultPayload.morphology_summary as Record<string, unknown>;
      const hasUm = typeof ms.d50_um === 'number';
      const microNotes = [
        `circularity=${String(ms.mean_circularity ?? 0)}`,
        `solidity=${String(ms.mean_solidity ?? 0)}`
      ];
      if (typeof input.resultPayload.segmentation_mode === 'string') {
        microNotes.push(`segmentation_mode=${input.resultPayload.segmentation_mode}`);
      }
      if (typeof input.resultPayload.polarity_used === 'string') {
        microNotes.push(`polarity_used=${input.resultPayload.polarity_used}`);
      }
      if (typeof input.resultPayload.calibration_verified === 'boolean') {
        microNotes.push(`calibration_verified=${String(input.resultPayload.calibration_verified)}`);
      }
      rows.push([
        'result_metric',
        input.manifest.result.id,
        String(input.resultPayload.coordinate_space ?? 'pixel'),
        'morphology_summary',
        String(input.resultPayload.feature_count),
        'features',
        hasUm ? `d50_um=${String(ms.d50_um)}` : `d50_px=${String(ms.d50_px ?? 0)}`,
        input.manifest.result.created_at,
        microNotes.join(';')
      ]);
    }

    for (const src of input.manifest.source_media) {
      rows.push([
        'source_media',
        src.media_asset_id,
        src.integrity_status,
        src.original_filename,
        String(src.byte_size),
        'bytes',
        src.device_id ?? 'unknown',
        src.captured_at ?? '',
        src.recorded_sha256
      ]);
    }

    for (const meas of input.measurements) {
      rows.push([
        'measurement',
        meas.id,
        meas.validity_status,
        meas.label ?? meas.measurement_kind,
        String(meas.value),
        meas.unit,
        meas.method,
        meas.created_at,
        meas.coordinate_space
      ]);
    }

    if (input.includeCorrections) {
      for (const corr of input.corrections) {
        rows.push([
          'correction',
          corr.id,
          corr.correction_type,
          corr.corrected_label ?? corr.original_label ?? '',
          String(corr.count_delta),
          'particles',
          corr.author_user_id,
          corr.created_at,
          corr.rationale
        ]);
      }
    }

    if (input.includeAnnotations) {
      for (const ann of input.annotations) {
        rows.push([
          'annotation',
          ann.id,
          `${ann.kind}:${ann.status}`,
          `rev:${ann.revision}`,
          '',
          '',
          ann.author_user_id,
          ann.created_at,
          ann.body
        ]);
      }
    }

    if (input.manifest.sample_identification) {
      const si = input.manifest.sample_identification;
      rows.push([
        'sample_identification',
        si.sample_id ?? si.specimen_id ?? '',
        si.batch_id ?? '',
        si.material_name ?? '',
        '',
        '',
        si.project_name ?? '',
        input.manifest.result.created_at,
        `workspace=${si.workspace_name ?? ''}`
      ]);
    }
    if (input.manifest.algorithm_or_model || input.manifest.model_deployment) {
      const md = input.manifest.model_deployment;
      const am = input.manifest.algorithm_or_model;
      rows.push([
        'model_or_algorithm',
        md?.model_artifact_id ?? '',
        am?.kind ?? md?.model_artifact_kind ?? 'builtin',
        `${am?.name ?? md?.model_name ?? ''}@${am?.version ?? md?.model_version ?? ''}`,
        '',
        md?.dataset_version !== null && md?.dataset_version !== undefined
          ? `ds_v${md.dataset_version}`
          : '',
        md?.qualification_verdict ?? '',
        input.manifest.result.created_at,
        `dataset_snapshot=${md?.dataset_snapshot_sha256 ?? ''};sha256=${am?.sha256 ?? md?.model_sha256 ?? ''}`
      ]);
    }

    for (const cal of input.manifest.calibrations) {
      rows.push([
        'calibration_profile',
        cal.id,
        cal.status,
        `${cal.name} v${cal.version}`,
        '',
        cal.method,
        cal.camera_model ?? '',
        input.manifest.result.created_at,
        ''
      ]);
    }

    if (input.includeReviews) {
      for (const rev of input.reviews) {
        rows.push([
          'review',
          rev.id,
          `rev:${rev.revision}`,
          rev.decision,
          '',
          '',
          rev.reviewer_user_id,
          rev.created_at,
          `${rev.rationale} (provenance=${rev.provenance_snapshot_sha256})`
        ]);
      }
    }

    const csvText = `${rows.map((r) => r.map((c) => escapeCsvCell(c)).join(',')).join('\n')}\n`;
    return {
      buffer: Buffer.from(csvText, 'utf8'),
      mimeType: 'text/csv; charset=utf-8'
    };
  }

  const metrics = (input.resultPayload.metrics as Record<string, unknown> | undefined) ?? {};
  const sampleIdent = input.manifest.sample_identification;
  const algOrModel = input.manifest.algorithm_or_model;
  const modelDep = input.manifest.model_deployment;
  const abstained = Boolean(input.resultPayload.abstained);
  const abstentionReasons = Array.isArray(input.resultPayload.abstention_reasons)
    ? input.resultPayload.abstention_reasons.map((r) => String(r))
    : [];

  const mediaRowsHtml = input.manifest.source_media
    .map(
      (src) => `<tr>
        <td>${escapeHtml(src.original_filename)}</td>
        <td>${escapeHtml(src.device_id ?? 'unknown')}</td>
        <td>${escapeHtml(src.captured_at ?? 'n/a')}</td>
        <td><code>${escapeHtml(src.recorded_sha256)}</code></td>
        <td><code>${escapeHtml(src.live_sha256 ?? 'missing')}</code></td>
        <td>${escapeHtml(src.integrity_status)}</td>
      </tr>`
    )
    .join('\n');

  const calibrationRowsHtml = input.manifest.calibrations
    .map(
      (cal) => `<tr>
        <td><code>${escapeHtml(cal.id)}</code></td>
        <td>${escapeHtml(cal.name)} (v${escapeHtml(cal.version)})</td>
        <td>${escapeHtml(cal.method)}</td>
        <td>${escapeHtml(cal.camera_model ?? 'n/a')}</td>
        <td>${escapeHtml(cal.status)}</td>
      </tr>`
    )
    .join('\n');

  const measurementRowsHtml = input.measurements
    .map(
      (m) => `<tr>
        <td>${escapeHtml(m.label ?? m.measurement_kind)}</td>
        <td>${escapeHtml(m.value)}</td>
        <td>${escapeHtml(m.unit)}</td>
        <td>${escapeHtml(m.coordinate_space)}</td>
        <td>${escapeHtml(m.validity_status)}</td>
        <td>${escapeHtml(m.method)}</td>
      </tr>`
    )
    .join('\n');

  const reviewRowsHtml = (input.includeReviews ? input.reviews : [])
    .map(
      (rev) => `<tr>
        <td>#${escapeHtml(rev.revision)}</td>
        <td><strong>${escapeHtml(rev.decision)}</strong></td>
        <td>${escapeHtml(rev.reviewer_user_id)}</td>
        <td>${escapeHtml(rev.rationale)}</td>
        <td>${escapeHtml(rev.created_at)}</td>
      </tr>`
    )
    .join('\n');

  const correctionRowsHtml = (input.includeCorrections ? input.corrections : [])
    .map(
      (corr) => `<tr>
        <td>${escapeHtml(corr.correction_type)}</td>
        <td>${escapeHtml(corr.count_delta)}</td>
        <td>${escapeHtml(corr.foreign_count_delta)}</td>
        <td>${escapeHtml(corr.rationale)}</td>
      </tr>`
    )
    .join('\n');

  const annotationRowsHtml = (input.includeAnnotations ? input.annotations : [])
    .map(
      (ann) => `<tr>
        <td>${escapeHtml(ann.kind)} (${escapeHtml(ann.status)}, r${escapeHtml(ann.revision)})</td>
        <td>${escapeHtml(ann.body)}</td>
        <td>${escapeHtml(ann.author_user_id)}</td>
      </tr>`
    )
    .join('\n');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Evidence Report — ${escapeHtml(input.manifest.result.id)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; color: #111827; margin: 24px; line-height: 1.45; }
    h1, h2 { color: #0f172a; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; background: #e2e8f0; font-size: 12px; font-weight: 600; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #f1f5f9; }
    code { font-family: ui-monospace, monospace; font-size: 12px; word-break: break-all; }
  </style>
</head>
<body>
  <h1>Verifiable Visual Inspection Report</h1>
  <p>
    <span class="badge">Result: ${escapeHtml(input.manifest.result.id)}</span>
    <span class="badge">Task Pack: ${escapeHtml(input.manifest.job.task_pack_id)}@${escapeHtml(input.manifest.job.task_pack_version)}</span>
    <span class="badge">Official Status: ${escapeHtml(input.manifest.human_layer.latest_review?.decision ?? 'pending_review')}</span>
    <span class="badge">Redacted: ${escapeHtml(input.manifest.redacted)}</span>
  </p>
  <p><strong>Provenance SHA-256:</strong> <code>${escapeHtml(input.manifest.provenance_sha256)}</code></p>
  <p><strong>Inspection Date:</strong> ${escapeHtml(input.manifest.result.created_at)} | <strong>Project:</strong> ${escapeHtml(sampleIdent?.project_name ?? input.manifest.result.project_id)} | <strong>Source Media Verified:</strong> ${escapeHtml(input.manifest.all_source_media_verified)}</p>

  <h2>Sample, Material &amp; Batch Identification</h2>
  <p>
    <strong>Sample ID:</strong> ${escapeHtml(sampleIdent?.sample_id ?? sampleIdent?.specimen_id ?? 'n/a')} |
    <strong>Batch ID:</strong> ${escapeHtml(sampleIdent?.batch_id ?? 'n/a')} |
    <strong>Material:</strong> ${escapeHtml(sampleIdent?.material_name ?? 'n/a')}
  </p>

  <h2>Model, Algorithm &amp; Dataset Lineage</h2>
  <p>
    <strong>Execution Engine:</strong> ${escapeHtml(algOrModel ? `${algOrModel.name}@${algOrModel.version} (${algOrModel.kind})` : `${input.manifest.job.task_pack_id}@${input.manifest.job.task_pack_version}`)}<br />
    <strong>Artifact / Manifest SHA-256:</strong> <code>${escapeHtml(algOrModel?.sha256 ?? input.manifest.job.manifest_sha256 ?? 'n/a')}</code><br />
    <strong>Dataset Lineage:</strong> ${escapeHtml(modelDep?.dataset_name ? `${modelDep.dataset_name} v${modelDep.dataset_version ?? '?'} (snapshot=${modelDep.dataset_snapshot_sha256 ?? 'n/a'})` : 'n/a (classical baseline / no training snapshot)')} |
    <strong>Qualification:</strong> ${escapeHtml(modelDep?.qualification_verdict ?? 'baseline_adapter')}
  </p>

  <h2>Original AI Output, Quality &amp; Abstentions (Immutable)</h2>
  <p>Summary: ${escapeHtml(input.resultPayload.summary ?? 'n/a')} | Visible Particles: ${escapeHtml(input.resultPayload.visible_particle_count ?? 'n/a')} | Foreign Objects: ${escapeHtml(input.resultPayload.foreign_object_count ?? 'n/a')} | Coordinate Space: ${escapeHtml(input.resultPayload.coordinate_space ?? 'pixel')}</p>
  ${
    typeof input.resultPayload.defect_candidate_count === 'number'
      ? `<p><strong>Manufacturing Surface Candidates:</strong> ${escapeHtml(input.resultPayload.defect_candidate_count)} | <strong>Quality Verdict:</strong> ${escapeHtml(input.resultPayload.capture_quality_verdict ?? 'unknown')}${typeof input.resultPayload.scoring_mode === 'string' ? ` | <strong>Scoring Mode:</strong> <code>${escapeHtml(input.resultPayload.scoring_mode)}</code>` : ''}${typeof input.resultPayload.glare_suppressed_fraction === 'number' ? ` | <strong>Glare Suppressed:</strong> ${escapeHtml((input.resultPayload.glare_suppressed_fraction * 100).toFixed(1))}%` : ''} | <strong>Benchmark Status:</strong> ${escapeHtml(input.resultPayload.benchmark_status ?? 'unknown')} | <strong>Human Review Required:</strong> ${escapeHtml(String(Boolean(input.resultPayload.human_review_required)))}</p>`
      : ''
  }
  ${
    typeof input.resultPayload.feature_count === 'number' &&
    input.resultPayload.morphology_summary &&
    typeof input.resultPayload.morphology_summary === 'object'
      ? (
          () => {
            const ms = input.resultPayload.morphology_summary as Record<string, unknown>;
            const dStr =
              typeof ms.d50_um === 'number'
                ? `${String(ms.d10_um ?? 0)} / ${String(ms.d50_um)} / ${String(ms.d90_um ?? 0)} um`
                : `${String(ms.d10_px ?? 0)} / ${String(ms.d50_px ?? 0)} / ${String(ms.d90_px ?? 0)} px`;
            const segPart =
              typeof input.resultPayload.segmentation_mode === 'string'
                ? ` | <strong>Segmentation Mode:</strong> <code>${escapeHtml(input.resultPayload.segmentation_mode)}</code>`
                : '';
            const polPart =
              typeof input.resultPayload.polarity_used === 'string'
                ? ` | <strong>Polarity:</strong> ${escapeHtml(input.resultPayload.polarity_used)}`
                : '';
            const calPart =
              typeof input.resultPayload.calibration_verified === 'boolean'
                ? ` | <strong>Micrometer Verified:</strong> ${escapeHtml(String(input.resultPayload.calibration_verified))}`
                : '';
            return `<p><strong>Microscopy Features:</strong> ${escapeHtml(input.resultPayload.feature_count)} | <strong>D10/D50/D90:</strong> ${escapeHtml(dStr)} | <strong>Circularity / Solidity:</strong> ${escapeHtml(ms.mean_circularity ?? 0)} / ${escapeHtml(ms.mean_solidity ?? 0)}${segPart}${polPart}${calPart} | <strong>Benchmark Status:</strong> ${escapeHtml(input.resultPayload.benchmark_status ?? 'unknown')}</p>`;
          }
        )()
      : ''
  }
  <p>Metrics: <code>${escapeHtml(JSON.stringify(metrics))}</code></p>
  <p>Quality Flags: <code>${escapeHtml(JSON.stringify(input.resultQuality))}</code> | <strong>Abstained:</strong> ${escapeHtml(abstained)}${abstentionReasons.length > 0 ? ` (${escapeHtml(abstentionReasons.join('; '))})` : ''}</p>
  <p>Limitations: ${escapeHtml(input.resultLimitations.join(' | ') || 'none recorded')}</p>
  <p><strong>Licence &amp; Attribution:</strong> Task Pack <code>${escapeHtml(JSON.stringify(input.manifest.task_pack?.licence ?? {}))}</code>${modelDep?.model_licence ? ` | Model <code>${escapeHtml(JSON.stringify(modelDep.model_licence))}</code>` : ''}</p>

  <h2>Source Media Integrity</h2>
  <table>
    <thead><tr><th>Filename</th><th>Device</th><th>Captured At</th><th>Recorded SHA-256</th><th>Live SHA-256</th><th>Status</th></tr></thead>
    <tbody>${mediaRowsHtml || '<tr><td colspan="6">No source media attached</td></tr>'}</tbody>
  </table>

  <h2>Calibration Profiles &amp; Measurements</h2>
  <table>
    <thead><tr><th>Calibration ID</th><th>Profile</th><th>Method</th><th>Camera Model</th><th>Status</th></tr></thead>
    <tbody>${calibrationRowsHtml || '<tr><td colspan="5">Uncalibrated (pixel space only)</td></tr>'}</tbody>
  </table>
  <table>
    <thead><tr><th>Kind / Label</th><th>Value</th><th>Unit</th><th>Coordinate Space</th><th>Validity</th><th>Method</th></tr></thead>
    <tbody>${measurementRowsHtml || '<tr><td colspan="6">No geometric measurements recorded</td></tr>'}</tbody>
  </table>

  <h2>Official Reviews</h2>
  <table>
    <thead><tr><th>Revision</th><th>Decision</th><th>Reviewer</th><th>Rationale</th><th>Timestamp</th></tr></thead>
    <tbody>${reviewRowsHtml || '<tr><td colspan="5">No review recorded</td></tr>'}</tbody>
  </table>

  <h2>Human Corrections (Net Particle Delta: ${escapeHtml(input.manifest.human_layer.net_count_delta)})</h2>
  <table>
    <thead><tr><th>Type</th><th>Particle Delta</th><th>Foreign Delta</th><th>Rationale</th></tr></thead>
    <tbody>${correctionRowsHtml || '<tr><td colspan="4">No corrections recorded</td></tr>'}</tbody>
  </table>

  <h2>Annotations</h2>
  <table>
    <thead><tr><th>Kind &amp; Status</th><th>Body</th><th>Author</th></tr></thead>
    <tbody>${annotationRowsHtml || '<tr><td colspan="3">No annotations recorded</td></tr>'}</tbody>
  </table>
</body>
</html>
`;

  return {
    buffer: Buffer.from(html, 'utf8'),
    mimeType: 'text/html; charset=utf-8'
  };
}

/** Async export renderer supporting image-backed Overlay PNG via Python Pillow when available. */
export async function renderExportDocumentAsync(
  input: RenderExportInput & { primaryImagePath?: string | null }
): Promise<{
  buffer: Buffer;
  mimeType: string;
}> {
  if (input.format === 'overlay_png') {
    const buffer = await renderInspectionOverlayPng({
      manifest: input.manifest,
      resultPayload: input.resultPayload,
      annotations: input.annotations,
      includeAnnotations: input.includeAnnotations,
      primaryImagePath: input.primaryImagePath ?? null
    });
    return {
      buffer,
      mimeType: 'image/png'
    };
  }
  return renderExportDocument(input);
}

function readNumericMetric(payload: Record<string, unknown>, key: string): number | null {
  const metrics = payload.metrics;
  if (metrics && typeof metrics === 'object' && !Array.isArray(metrics)) {
    const val = (metrics as Record<string, unknown>)[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
  }
  const direct = payload[key];
  if (typeof direct === 'number' && Number.isFinite(direct)) {
    return direct;
  }
  return null;
}

async function loadComparisonSide(
  db: AppDb,
  projectId: string,
  resultId: string
): Promise<ResultComparisonSummary> {
  const resultRows = await db
    .select()
    .from(analysisResults)
    .where(eq(analysisResults.id, resultId))
    .limit(1);
  const res = resultRows[0];
  if (!res || res.projectId !== projectId) {
    throw new AppError(
      404,
      'RESOURCE_NOT_FOUND',
      `Analysis result not found in project: ${resultId}`
    );
  }

  const jobRows = await db
    .select()
    .from(analysisJobs)
    .where(eq(analysisJobs.id, res.jobId))
    .limit(1);
  const job = jobRows[0];
  if (!job) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', `Analysis job not found for result: ${resultId}`);
  }

  const [corrRows, annRows, revRows, measRows, inputRows] = await Promise.all([
    db.select().from(resultCorrections).where(eq(resultCorrections.resultId, res.id)),
    db.select().from(annotations).where(eq(annotations.resultId, res.id)),
    db
      .select()
      .from(reviewRecords)
      .where(eq(reviewRecords.resultId, res.id))
      .orderBy(desc(reviewRecords.revision))
      .limit(1),
    db.select().from(measurements).where(eq(measurements.resultId, res.id)),
    db
      .select({ sha256: mediaAssets.sha256 })
      .from(jobInputs)
      .innerJoin(mediaAssets, eq(mediaAssets.id, jobInputs.mediaAssetId))
      .where(eq(jobInputs.jobId, job.id))
  ]);

  const netCountDelta = corrRows.reduce((sum, c) => sum + c.countDelta, 0);
  const netForeignDelta = corrRows.reduce((sum, c) => sum + c.foreignCountDelta, 0);
  const particleCount =
    readNumericMetric(res.payloadJson, 'visible_particle_count') ??
    readNumericMetric(res.payloadJson, 'particle_count');
  const foreignCount = readNumericMetric(res.payloadJson, 'foreign_object_count');
  const medianDiam =
    readNumericMetric(res.payloadJson, 'calibrated_median_diameter_mm') ??
    readNumericMetric(
      (res.payloadJson.size_distribution as Record<string, unknown> | undefined) ?? {},
      'median_mm'
    );

  return {
    result_id: res.id,
    job_id: job.id,
    task_pack_id: job.taskPackId,
    task_pack_version: job.taskPackVersion,
    status: res.status,
    created_at: res.createdAt.toISOString(),
    latest_review_decision: (revRows[0]?.decision as ReviewDecision | undefined) ?? null,
    correction_count: corrRows.length,
    net_count_delta: netCountDelta,
    net_foreign_count_delta: netForeignDelta,
    annotations_count: annRows.length,
    particle_count: particleCount,
    adjusted_particle_count: particleCount !== null ? particleCount + netCountDelta : null,
    foreign_object_count: foreignCount,
    adjusted_foreign_object_count: foreignCount !== null ? foreignCount + netForeignDelta : null,
    calibrated_median_diameter_mm: medianDiam,
    measurement_count: measRows.length,
    source_media_sha256s: inputRows.map((r) => r.sha256).sort()
  };
}

/** Compares two analysis results inside the same project side-by-side. */
export async function compareProjectResults(
  db: AppDb,
  projectId: string,
  leftId: string,
  rightId: string
): Promise<ResultComparisonResponse> {
  const [left, right] = await Promise.all([
    loadComparisonSide(db, projectId, leftId),
    loadComparisonSide(db, projectId, rightId)
  ]);

  const sameSourceMedia =
    left.source_media_sha256s.length === right.source_media_sha256s.length &&
    left.source_media_sha256s.every((sha, idx) => sha === right.source_media_sha256s[idx]);

  return {
    project_id: projectId,
    left,
    right,
    diff: {
      same_task_pack:
        left.task_pack_id === right.task_pack_id &&
        left.task_pack_version === right.task_pack_version,
      same_source_media: sameSourceMedia,
      particle_count_delta:
        left.particle_count !== null && right.particle_count !== null
          ? right.particle_count - left.particle_count
          : null,
      adjusted_particle_count_delta:
        left.adjusted_particle_count !== null && right.adjusted_particle_count !== null
          ? right.adjusted_particle_count - left.adjusted_particle_count
          : null,
      foreign_object_count_delta:
        left.foreign_object_count !== null && right.foreign_object_count !== null
          ? right.foreign_object_count - left.foreign_object_count
          : null,
      median_diameter_mm_delta:
        left.calibrated_median_diameter_mm !== null && right.calibrated_median_diameter_mm !== null
          ? Number(
              (right.calibrated_median_diameter_mm - left.calibrated_median_diameter_mm).toFixed(4)
            )
          : null
    }
  };
}
