import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type {
  ArtifactKind,
  AttachModelSignatureRequest,
  CreateEvaluationProtocolRequest,
  CreateTrainingJobRequest,
  DatasetProblemType,
  EvaluationSplit,
  ModelCard,
  ModelEvaluation,
  ModelEvaluationProtocol,
  ModelLifecycleStatus,
  ModelQualificationReport,
  QualificationStatus,
  QualificationVerdict,
  RegisterSigningKeyRequest,
  RunIndependentQualificationRequest,
  TrainedModelDetailResponse,
  TrainedModelSummary,
  TrainingArchitecture,
  TrainingJob,
  TrainingJobDetailResponse,
  TrainingJobState,
  TrainingRun,
  TrustedSigningKey,
  WorkerClaimTrainingJobResponse,
  WorkerCompleteTrainingJobRequest,
  WorkerFailTrainingJobRequest
} from '@camera-intel/api-contracts';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import {
  assetAnnotationVersions,
  assetAnnotations,
  auditEvents,
  datasetComplianceEvents,
  datasetComplianceStatus,
  mediaAssets,
  modelArtifacts,
  modelEvaluationProtocols,
  modelEvaluations,
  modelQualificationReports,
  trainingDatasetSamples,
  trainingDatasetVersions,
  trainingDatasets,
  trainingJobs,
  trainingRuns,
  trustedSigningKeys
} from '../../db/schema.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';
import {
  extractRegressionTarget,
  extractSpatialDetectionBoxes,
  extractSpatialSegmentationInstances,
  getTaskTypeForArchitecture,
  normalizeAnomalyLabel,
  validateAnnotationPayloadForProblem
} from '../datasets/annotation-validation.js';
import { canonicalJsonSha256 } from '../datasets/snapshot-hash.js';
import { classifyAssetVerification } from '../media/media-lifecycle.service.js';
import type { ResourceSlotsService } from '../runtime/resource-slots.service.js';
import { buildStructuredModelCard } from './model-card.js';
import {
  evaluateSignatureStatus,
  validateEd25519PublicKeyPem,
  verifyEd25519FileSignature
} from './signing.js';
import {
  getPreprocessingVersionForArchitecture,
  loadVerifiedPublishedSnapshotForTraining
} from './snapshot-loader.js';
import {
  PythonTrainingEngineRunner,
  type TrainingEngineRunner,
  type TrainingManifestSample
} from './training.runner.js';

function serializeTrainingJob(row: typeof trainingJobs.$inferSelect): TrainingJob {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    dataset_version_id: row.datasetVersionId,
    architecture: row.architecture as TrainingArchitecture,
    hyperparameters: row.hyperparametersJson ?? {},
    resource_budget: row.resourceBudgetJson ?? {},
    idempotency_key: row.idempotencyKey,
    state: row.state as TrainingJobState,
    progress_stage: row.progressStage,
    progress_percent: row.progressPercent,
    worker_id: row.workerId,
    lease_expires_at: row.leaseExpiresAt ? row.leaseExpiresAt.toISOString() : null,
    checkpoint_storage_key: row.checkpointStorageKey,
    cancel_requested_at: row.cancelRequestedAt ? row.cancelRequestedAt.toISOString() : null,
    error_code: row.errorCode,
    error_message: row.errorMessage,
    requested_by_user_id: row.requestedByUserId,
    created_at: row.createdAt.toISOString(),
    started_at: row.startedAt ? row.startedAt.toISOString() : null,
    finished_at: row.finishedAt ? row.finishedAt.toISOString() : null
  };
}

function serializeTrainingRun(row: typeof trainingRuns.$inferSelect): TrainingRun {
  return {
    id: row.id,
    training_job_id: row.trainingJobId,
    workspace_id: row.workspaceId,
    dataset_version_id: row.datasetVersionId,
    dataset_snapshot_sha256: row.datasetSnapshotSha256,
    seed: row.seed,
    backend_used: row.backendUsed,
    dependency_versions: row.dependencyVersionsJson ?? {},
    epoch_metrics: row.epochMetricsJson ?? [],
    validation_metrics: row.validationMetricsJson ?? {},
    peak_rss_mb: row.peakRssMb,
    artifact_storage_key: row.artifactStorageKey,
    artifact_sha256: row.artifactSha256,
    created_at: row.createdAt.toISOString()
  };
}

function serializeEvaluation(row: typeof modelEvaluations.$inferSelect): ModelEvaluation {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    model_artifact_id: row.modelArtifactId,
    training_run_id: row.trainingRunId,
    dataset_version_id: row.datasetVersionId,
    evaluated_split: row.evaluatedSplit as EvaluationSplit,
    metrics: row.metricsJson ?? {},
    confusion_or_error: row.confusionOrErrorJson ?? {},
    latency_benchmark: row.latencyBenchmarkJson ?? {},
    evaluation_protocol_id: row.evaluationProtocolId ?? null,
    robustness_report: row.robustnessReportJson ?? {},
    statistical_report: row.statisticalReportJson ?? {},
    failure_cases: row.failureCasesJson ?? [],
    qualification_verdict: (row.qualificationVerdict ?? 'not_run') as QualificationVerdict,
    is_synthetic_only: Boolean(row.isSyntheticOnly),
    evaluated_by_worker_id: row.evaluatedByWorkerId,
    created_at: row.createdAt.toISOString()
  };
}

function serializeEvaluationProtocol(
  row: typeof modelEvaluationProtocols.$inferSelect
): ModelEvaluationProtocol {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    name: row.name,
    task_type: row.taskType,
    operating_envelope: row.operatingEnvelopeJson ?? {},
    thresholds: row.thresholdsJson ?? {},
    require_real_non_synthetic: Boolean(row.requireRealNonSynthetic),
    require_cross_device_or_external: Boolean(row.requireCrossDeviceOrExternal),
    require_negative_oos: Boolean(row.requireNegativeOos),
    protocol_sha256: row.protocolSha256,
    created_by_user_id: row.createdByUserId,
    created_at: row.createdAt.toISOString()
  };
}

function serializeQualificationReport(
  row: typeof modelQualificationReports.$inferSelect
): ModelQualificationReport {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    model_artifact_id: row.modelArtifactId,
    model_sha256: row.modelSha256,
    protocol_id: row.protocolId ?? null,
    protocol_sha256: row.protocolSha256,
    dataset_version_id: row.datasetVersionId ?? null,
    evaluation_id: row.evaluationId ?? null,
    evaluated_split: row.evaluatedSplit as EvaluationSplit,
    is_synthetic_only: Boolean(row.isSyntheticOnly),
    acceptance_gate_passed: Boolean(row.acceptanceGatePassed),
    qualification_verdict: row.qualificationVerdict as QualificationVerdict,
    blocking_reasons: row.blockingReasonsJson ?? [],
    statistical_report: row.statisticalReportJson ?? {},
    robustness_report: row.robustnessReportJson ?? {},
    failure_cases: row.failureCasesJson ?? [],
    model_card_snapshot: row.modelCardSnapshotJson ?? {},
    created_by_user_id: row.createdByUserId,
    created_at: row.createdAt.toISOString()
  };
}

function serializeSigningKey(row: typeof trustedSigningKeys.$inferSelect): TrustedSigningKey {
  return {
    id: row.id,
    key_id: row.keyId,
    algorithm: 'ed25519',
    public_key_pem: row.publicKeyPem,
    fingerprint_sha256: row.fingerprintSha256,
    owner_label: row.ownerLabel,
    status: row.status as TrustedSigningKey['status'],
    registered_by_user_id: row.registeredByUserId,
    created_at: row.createdAt.toISOString(),
    revoked_at: row.revokedAt ? row.revokedAt.toISOString() : null
  };
}

export class TrainingService {
  private readonly runner: TrainingEngineRunner;

  constructor(
    private readonly db: AppDb,
    private readonly mediaStorage: MediaStorageAdapter,
    private readonly resourceSlots: ResourceSlotsService,
    runner?: TrainingEngineRunner
  ) {
    this.runner = runner ?? new PythonTrainingEngineRunner();
  }

  async verifyLiveModelIntegrity(
    row: typeof modelArtifacts.$inferSelect
  ): Promise<TrainedModelSummary> {
    let checksumIntact = row.artifactKind === 'builtin_adapter';
    let fileBytes: Buffer | null = null;

    if (row.storageKey) {
      const exists = await this.mediaStorage.exists(row.storageKey);
      if (exists) {
        fileBytes = await this.mediaStorage.read(row.storageKey);
        const actualSha = crypto.createHash('sha256').update(fileBytes).digest('hex');
        checksumIntact = actualSha === row.sha256;
      } else {
        checksumIntact = false;
      }
    }

    let keyRow: typeof trustedSigningKeys.$inferSelect | null = null;
    if (row.signingKeyId) {
      const keys = await this.db
        .select()
        .from(trustedSigningKeys)
        .where(eq(trustedSigningKeys.id, row.signingKeyId))
        .limit(1);
      keyRow = keys[0] ?? null;
    }

    const signatureStatus = evaluateSignatureStatus({
      signingKeyId: row.signingKeyId,
      signatureB64: row.signatureB64,
      keyStatus: keyRow?.status ?? null,
      publicKeyPem: keyRow?.publicKeyPem ?? null,
      fileBytes,
      checksumIntact
    });

    return {
      id: row.id,
      name: row.name,
      version: row.version,
      framework: row.framework,
      artifact_kind: row.artifactKind as ArtifactKind,
      lifecycle_status: row.lifecycleStatus as ModelLifecycleStatus,
      architecture: row.architecture,
      training_run_id: row.trainingRunId,
      dataset_version_id: row.datasetVersionId,
      storage_key: row.storageKey,
      sha256: row.sha256,
      checksum_intact: checksumIntact,
      signature_status: signatureStatus,
      signing_key_id: row.signingKeyId,
      input_spec: row.inputSpecJson ?? {},
      output_spec: row.outputSpecJson ?? {},
      provenance: row.provenanceJson ?? {},
      qualification_status: (row.qualificationStatus ?? 'unqualified') as QualificationStatus,
      qualification_protocol_id: row.qualificationProtocolId ?? null,
      qualification_summary: row.qualificationSummaryJson ?? {},
      model_card: row.modelCardJson ?? {},
      created_at: row.createdAt.toISOString()
    };
  }

  async submitTrainingJob(
    workspaceId: string,
    projectId: string,
    input: CreateTrainingJobRequest,
    actorUserId: string,
    isAdminOrOwner: boolean
  ): Promise<TrainingJob> {
    if (input.idempotency_key) {
      const existing = await this.db
        .select()
        .from(trainingJobs)
        .where(
          and(
            eq(trainingJobs.workspaceId, workspaceId),
            eq(trainingJobs.idempotencyKey, input.idempotency_key)
          )
        )
        .limit(1);
      if (existing[0]) {
        return serializeTrainingJob(existing[0]);
      }
    }

    const verRows = await this.db
      .select({
        version: trainingDatasetVersions,
        dataset: trainingDatasets
      })
      .from(trainingDatasetVersions)
      .innerJoin(trainingDatasets, eq(trainingDatasets.id, trainingDatasetVersions.datasetId))
      .where(
        and(
          eq(trainingDatasetVersions.id, input.dataset_version_id),
          eq(trainingDatasetVersions.workspaceId, workspaceId),
          eq(trainingDatasets.projectId, projectId)
        )
      )
      .limit(1);

    const target = verRows[0];
    if (!target) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Dataset version not found in project');
    }
    if (target.version.status !== 'published' || !target.version.snapshotSha256) {
      throw new AppError(
        409,
        'DATASET_VERSION_NOT_PUBLISHED',
        'Training requires a published immutable dataset version snapshot'
      );
    }

    const compRows = await this.db
      .select()
      .from(datasetComplianceStatus)
      .where(eq(datasetComplianceStatus.datasetVersionId, target.version.id))
      .limit(1);
    const compState = compRows[0]?.complianceState ?? 'clean';
    if (compState === 'withdrawal_affected') {
      if (!input.allow_withdrawal_affected_override) {
        throw new AppError(
          409,
          'DATASET_WITHDRAWAL_AFFECTED',
          'Dataset snapshot contains withdrawn assets; re-curate a clean version or supply an explicit admin override'
        );
      }
      if (!isAdminOrOwner || !input.override_rationale?.trim()) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Overriding a withdrawal-affected snapshot requires owner/admin role and override_rationale'
        );
      }
    }

    const allowWithdrawalOverride =
      compState === 'withdrawal_affected' &&
      Boolean(input.allow_withdrawal_affected_override) &&
      isAdminOrOwner &&
      Boolean(input.override_rationale?.trim());

    const verifiedSnapshot = await loadVerifiedPublishedSnapshotForTraining({
      db: this.db,
      mediaStorage: this.mediaStorage,
      workspaceId,
      projectId,
      datasetVersionId: target.version.id,
      architecture: input.architecture,
      allowWithdrawalOverride,
      verifyDiskMedia: true
    });

    const activeCountRes = await this.db.execute<{ cnt: number }>(sql`
      SELECT COUNT(*)::int AS cnt
      FROM training_jobs
      WHERE workspace_id = ${workspaceId}
        AND state IN ('queued', 'leased', 'running')
    `);
    if (Number(activeCountRes.rows[0]?.cnt ?? 0) >= 8) {
      throw new AppError(
        429,
        'QUEUE_FULL',
        'Training job queue capacity reached for workspace; wait for active runs to finish'
      );
    }

    let resumeCheckpointKey: string | null = null;
    if (input.resume_from_job_id) {
      const priorRows = await this.db
        .select()
        .from(trainingJobs)
        .where(
          and(
            eq(trainingJobs.id, input.resume_from_job_id),
            eq(trainingJobs.workspaceId, workspaceId),
            eq(trainingJobs.projectId, projectId)
          )
        )
        .limit(1);
      const prior = priorRows[0];
      if (!prior) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Prior training job not found in project');
      }
      if (!prior.checkpointStorageKey) {
        throw new AppError(
          409,
          'CHECKPOINT_NOT_FOUND',
          'Prior training job does not have a saved resumable checkpoint'
        );
      }
      const absCkpt = this.mediaStorage.resolveAbsolutePath(prior.checkpointStorageKey);
      const exists = await fs
        .stat(absCkpt)
        .then((s) => s.isFile())
        .catch(() => false);
      if (!exists) {
        throw new AppError(
          409,
          'CHECKPOINT_NOT_FOUND',
          'Saved checkpoint file is missing on local storage'
        );
      }
      resumeCheckpointKey = prior.checkpointStorageKey;
    }

    const hyperparameters = {
      seed: input.hyperparameters?.seed ?? 42,
      epochs: input.hyperparameters?.epochs ?? 35,
      learning_rate: input.hyperparameters?.learning_rate ?? 0.2,
      l2_reg: input.hyperparameters?.l2_reg ?? 0.001,
      hidden_units: input.hyperparameters?.hidden_units ?? 24,
      train_augment: input.hyperparameters?.train_augment ?? true,
      ...(input.hyperparameters?.batch_size !== undefined
        ? { batch_size: input.hyperparameters.batch_size }
        : {}),
      ...(input.hyperparameters?.momentum !== undefined
        ? { momentum: input.hyperparameters.momentum }
        : {}),
      ...(input.hyperparameters?.checkpoint_interval !== undefined
        ? { checkpoint_interval: input.hyperparameters.checkpoint_interval }
        : {}),
      ...(input.hyperparameters?.conv_channels !== undefined
        ? { conv_channels: input.hyperparameters.conv_channels }
        : {}),
      ...(input.hyperparameters?.pretrained_weights_path
        ? { pretrained_weights_path: input.hyperparameters.pretrained_weights_path }
        : {}),
      ...(input.hyperparameters?.pretrained_weights_sha256
        ? { pretrained_weights_sha256: input.hyperparameters.pretrained_weights_sha256 }
        : {}),
      ...(resumeCheckpointKey
        ? {
            resume_from_checkpoint_key: resumeCheckpointKey,
            resumed_from_job_id: input.resume_from_job_id
          }
        : {}),
      ...(input.model_name ? { model_name: input.model_name.trim() } : {})
    };
    const resourceBudget = {
      max_memory_mb: input.resource_budget?.max_memory_mb ?? 2048,
      max_runtime_seconds: input.resource_budget?.max_runtime_seconds ?? 300
    };

    const jobId = `tjob_${crypto.randomUUID()}`;
    const [created] = await this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(trainingJobs)
        .values({
          id: jobId,
          workspaceId,
          projectId,
          datasetVersionId: target.version.id,
          architecture: input.architecture,
          hyperparametersJson: hyperparameters,
          resourceBudgetJson: resourceBudget,
          idempotencyKey: input.idempotency_key ?? null,
          state: 'queued',
          progressStage: 'queued',
          progressPercent: 0,
          requestedByUserId: actorUserId
        })
        .returning();

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId,
        actorUserId,
        action: 'training.job.queued',
        resourceType: 'training_job',
        resourceId: jobId,
        detailsJson: {
          dataset_version_id: target.version.id,
          dataset_snapshot_sha256: verifiedSnapshot.dataset_snapshot_sha256,
          preprocessing_version: verifiedSnapshot.preprocessing_version,
          annotation_version_count: verifiedSnapshot.annotation_version_ids.length,
          architecture: input.architecture,
          compliance_override: allowWithdrawalOverride,
          ...(input.override_rationale?.trim()
            ? { override_rationale: input.override_rationale.trim() }
            : {})
        }
      });

      return inserted;
    });

    return serializeTrainingJob(created!);
  }

  async listProjectTrainingJobs(workspaceId: string, projectId: string): Promise<TrainingJob[]> {
    const rows = await this.db
      .select()
      .from(trainingJobs)
      .where(and(eq(trainingJobs.workspaceId, workspaceId), eq(trainingJobs.projectId, projectId)))
      .orderBy(desc(trainingJobs.createdAt));
    return rows.map(serializeTrainingJob);
  }

  async getTrainingJobDetail(
    jobId: string,
    workspaceIds: Set<string>
  ): Promise<TrainingJobDetailResponse> {
    const rows = await this.db
      .select()
      .from(trainingJobs)
      .where(eq(trainingJobs.id, jobId))
      .limit(1);
    const job = rows[0];
    if (!job || !workspaceIds.has(job.workspaceId)) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Training job not found');
    }

    const runs = await this.db
      .select()
      .from(trainingRuns)
      .where(eq(trainingRuns.trainingJobId, job.id))
      .limit(1);
    const run = runs[0] ?? null;

    let model: TrainedModelSummary | null = null;
    let evaluations: ModelEvaluation[] = [];
    if (run) {
      const mods = await this.db
        .select()
        .from(modelArtifacts)
        .where(eq(modelArtifacts.trainingRunId, run.id))
        .limit(1);
      if (mods[0]) {
        model = await this.verifyLiveModelIntegrity(mods[0]);
        const evalRows = await this.db
          .select()
          .from(modelEvaluations)
          .where(eq(modelEvaluations.modelArtifactId, mods[0].id));
        evaluations = evalRows.map(serializeEvaluation);
      }
    }

    return {
      job: serializeTrainingJob(job),
      training_run: run ? serializeTrainingRun(run) : null,
      model,
      evaluations
    };
  }

  async cancelTrainingJob(
    jobId: string,
    workspaceIds: Set<string>,
    actorUserId: string
  ): Promise<TrainingJob> {
    const updated = await this.db.transaction(async (tx) => {
      const rows = await tx.select().from(trainingJobs).where(eq(trainingJobs.id, jobId)).limit(1);
      const job = rows[0];
      if (!job || !workspaceIds.has(job.workspaceId)) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Training job not found');
      }
      if (job.state === 'succeeded' || job.state === 'failed' || job.state === 'cancelled') {
        return job;
      }

      if (job.state === 'queued') {
        const [cancelled] = await tx
          .update(trainingJobs)
          .set({
            state: 'cancelled',
            progressStage: 'cancelled',
            cancelRequestedAt: sql`NOW()`,
            finishedAt: sql`NOW()`
          })
          .where(eq(trainingJobs.id, job.id))
          .returning();

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: job.workspaceId,
          actorUserId,
          action: 'training.job.cancelled',
          resourceType: 'training_job',
          resourceId: job.id,
          detailsJson: { previous_state: 'queued' }
        });
        return cancelled!;
      }

      const [flagged] = await tx
        .update(trainingJobs)
        .set({
          cancelRequestedAt: sql`COALESCE(${trainingJobs.cancelRequestedAt}, NOW())`
        })
        .where(eq(trainingJobs.id, job.id))
        .returning();

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: job.workspaceId,
        actorUserId,
        action: 'training.job.cancel_requested',
        resourceType: 'training_job',
        resourceId: job.id,
        detailsJson: { previous_state: job.state }
      });
      return flagged!;
    });

    return serializeTrainingJob(updated);
  }

  async reclaimExpiredTrainingJobs(): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.resourceSlots.reclaimExpiredSlots(tx);
      await tx.execute(sql`
        UPDATE training_jobs
        SET
          state = 'failed',
          progress_stage = 'lease_expired',
          error_code = 'WORKER_LEASE_EXPIRED',
          error_message = 'Training worker lease expired before completion',
          finished_at = NOW()
        WHERE state IN ('leased', 'running')
          AND lease_expires_at IS NOT NULL
          AND lease_expires_at <= NOW()
      `);
    });
  }

  async claimNextTrainingJob(
    workerId: string,
    leaseSeconds = 120,
    targetJobId?: string
  ): Promise<WorkerClaimTrainingJobResponse | null> {
    await this.reclaimExpiredTrainingJobs();
    const safeLeaseSeconds = Math.max(5, Math.floor(leaseSeconds));
    const leaseToken = `tlease_${crypto.randomUUID()}`;

    const claimed = await this.db.transaction(async (tx) => {
      const probeKey = `tjob_probe_${crypto.randomUUID()}`;
      const acquiredSlot = await this.resourceSlots.acquireSlot(tx, {
        slotClass: 'heavy_compute',
        ownerJobId: probeKey,
        ownerJobKind: 'training_job',
        workerId,
        leaseToken,
        leaseSeconds: safeLeaseSeconds
      });

      if (!acquiredSlot) {
        return null;
      }

      const candidate = targetJobId
        ? await tx.execute<{ id: string }>(sql`
            SELECT id FROM training_jobs
            WHERE id = ${targetJobId} AND state = 'queued'
            FOR UPDATE SKIP LOCKED
            LIMIT 1
          `)
        : await tx.execute<{ id: string }>(sql`
            SELECT id FROM training_jobs
            WHERE state = 'queued'
            ORDER BY created_at ASC
            FOR UPDATE SKIP LOCKED
            LIMIT 1
          `);

      const jobId = candidate.rows[0]?.id;
      if (!jobId) {
        await this.resourceSlots.releaseSlot(tx, {
          ownerJobId: probeKey,
          workerId,
          leaseToken
        });
        return null;
      }

      await tx.execute(sql`
        UPDATE runtime_resource_slots
        SET owner_job_id = ${jobId}
        WHERE slot_key = ${acquiredSlot.slotKey}
          AND lease_token = ${leaseToken}
      `);

      const [updated] = await tx
        .update(trainingJobs)
        .set({
          state: 'leased',
          progressStage: 'leased',
          workerId,
          leaseToken,
          leaseExpiresAt: sql`NOW() + (${safeLeaseSeconds} * INTERVAL '1 second')`,
          startedAt: sql`COALESCE(${trainingJobs.startedAt}, NOW())`
        })
        .where(eq(trainingJobs.id, jobId))
        .returning();

      const vers = await tx
        .select({ snapshotSha256: trainingDatasetVersions.snapshotSha256 })
        .from(trainingDatasetVersions)
        .where(eq(trainingDatasetVersions.id, updated!.datasetVersionId))
        .limit(1);

      return {
        job: updated!,
        snapshotSha256: vers[0]!.snapshotSha256!
      };
    });

    if (!claimed) return null;

    return {
      job: serializeTrainingJob(claimed.job),
      lease_token: leaseToken,
      lease_expires_at: claimed.job.leaseExpiresAt
        ? claimed.job.leaseExpiresAt.toISOString()
        : new Date(Date.now() + safeLeaseSeconds * 1000).toISOString(),
      dataset_snapshot_sha256: claimed.snapshotSha256
    };
  }

  async heartbeatTrainingJob(
    jobId: string,
    workerId: string,
    leaseToken: string,
    opts?: { progressStage?: string; progressPercent?: number; leaseSeconds?: number }
  ): Promise<{ lease_expires_at: string; cancel_requested: boolean }> {
    const safeLeaseSeconds = Math.max(5, Math.floor(opts?.leaseSeconds ?? 120));

    return this.db.transaction(async (tx) => {
      // Acquire/verify slot BEFORE updating training_jobs to keep canonical lock ordering
      const slotExpiry = await this.resourceSlots.renewSlotLease(tx, {
        ownerJobId: jobId,
        workerId,
        leaseToken,
        leaseSeconds: safeLeaseSeconds
      });

      const rows = await tx.select().from(trainingJobs).where(eq(trainingJobs.id, jobId)).limit(1);
      const job = rows[0];
      if (
        !job ||
        job.workerId !== workerId ||
        job.leaseToken !== leaseToken ||
        (job.state !== 'leased' && job.state !== 'running')
      ) {
        throw new AppError(409, 'LEASE_LOST', 'Training worker lease expired or superseded');
      }

      const [updated] = await tx
        .update(trainingJobs)
        .set({
          state: 'running',
          ...(opts?.progressStage ? { progressStage: opts.progressStage } : {}),
          ...(opts?.progressPercent !== undefined ? { progressPercent: opts.progressPercent } : {}),
          leaseExpiresAt: sql`NOW() + (${safeLeaseSeconds} * INTERVAL '1 second')`
        })
        .where(eq(trainingJobs.id, job.id))
        .returning();

      const nextExpiry = updated?.leaseExpiresAt ?? slotExpiry;
      return {
        lease_expires_at: nextExpiry.toISOString(),
        cancel_requested: updated?.cancelRequestedAt !== null
      };
    });
  }

  async completeTrainingJob(
    jobId: string,
    input: WorkerCompleteTrainingJobRequest
  ): Promise<TrainingJobDetailResponse> {
    const existingRows = await this.db
      .select()
      .from(trainingJobs)
      .where(eq(trainingJobs.id, jobId))
      .limit(1);
    const existing = existingRows[0];
    if (!existing) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Training job not found');
    }

    // Verify lease & slot BEFORE promoting artifact files so stale workers never mutate models/weights
    await this.db.transaction(async (tx) => {
      await this.resourceSlots.assertActiveSlotLease(tx, {
        ownerJobId: jobId,
        workerId: input.worker_id,
        leaseToken: input.lease_token
      });
      if (
        existing.workerId !== input.worker_id ||
        existing.leaseToken !== input.lease_token ||
        (existing.state !== 'leased' && existing.state !== 'running')
      ) {
        throw new AppError(409, 'LEASE_LOST', 'Training worker lease expired or lost');
      }
    });

    const modelId = `mod_${crypto.randomUUID()}`;
    const isOnnxArtifact = existing.architecture.endsWith('_onnx');
    const weightKey = this.mediaStorage.buildModelWeightKey(
      modelId,
      isOnnxArtifact ? 'onnx' : 'json'
    );
    const promoted = await this.mediaStorage.promoteTempFileAtomic(
      input.temp_artifact_path,
      weightKey
    );

    if (promoted.sha256 !== input.artifact_sha256) {
      await this.mediaStorage.unlinkIfExists(weightKey);
      throw new AppError(
        409,
        'ARTIFACT_CHECKSUM_MISMATCH',
        'Promoted weight artifact SHA-256 did not match worker-reported checksum'
      );
    }

    let ckptKey: string | null = null;
    if (input.temp_checkpoint_path) {
      ckptKey = this.mediaStorage.buildModelCheckpointKey(jobId, 'json');
      await this.mediaStorage.promoteTempFileAtomic(input.temp_checkpoint_path, ckptKey);
    }

    const dsRows = await this.db
      .select({
        datasetName: trainingDatasets.name,
        version: trainingDatasetVersions.version,
        snapshotSha256: trainingDatasetVersions.snapshotSha256
      })
      .from(trainingDatasetVersions)
      .innerJoin(trainingDatasets, eq(trainingDatasets.id, trainingDatasetVersions.datasetId))
      .where(eq(trainingDatasetVersions.id, existing.datasetVersionId))
      .limit(1);
    const dsMeta = dsRows[0]!;

    const modelName =
      input.model_name?.trim() ||
      (typeof existing.hyperparametersJson?.model_name === 'string' &&
      existing.hyperparametersJson.model_name.trim()
        ? existing.hyperparametersJson.model_name.trim()
        : `${dsMeta.datasetName}-${existing.architecture}`);

    try {
      await this.db.transaction(async (tx) => {
        await this.resourceSlots.assertActiveSlotLease(tx, {
          ownerJobId: jobId,
          workerId: input.worker_id,
          leaseToken: input.lease_token
        });

        const freshRows = await tx
          .select()
          .from(trainingJobs)
          .where(eq(trainingJobs.id, jobId))
          .limit(1);
        const freshJob = freshRows[0];
        if (
          !freshJob ||
          freshJob.workerId !== input.worker_id ||
          freshJob.leaseToken !== input.lease_token ||
          (freshJob.state !== 'leased' && freshJob.state !== 'running')
        ) {
          throw new AppError(409, 'LEASE_LOST', 'Training worker lease expired or lost');
        }

        const existingNamedModels = await tx
          .select({ id: modelArtifacts.id })
          .from(modelArtifacts)
          .where(eq(modelArtifacts.name, modelName));
        const modelVersion = `v${existingNamedModels.length + 1}-${existing.id.slice(5, 11)}`;
        const runId = `trun_${crypto.randomUUID()}`;
        const seed = Number(existing.hyperparametersJson?.seed ?? 42);
        const preprocessingVersion = getPreprocessingVersionForArchitecture(freshJob.architecture);
        const snapshotSamplesForProv = await tx
          .select({
            assetId: trainingDatasetSamples.assetId,
            assetSha256: trainingDatasetSamples.assetSha256,
            annotationVersionId: trainingDatasetSamples.annotationVersionId,
            annotationPayloadSha256: trainingDatasetSamples.annotationPayloadSha256,
            split: trainingDatasetSamples.split
          })
          .from(trainingDatasetSamples)
          .where(
            and(
              eq(trainingDatasetSamples.datasetVersionId, freshJob.datasetVersionId),
              sql`${trainingDatasetSamples.split} IS NOT NULL`
            )
          );
        const annotationVersionIds = snapshotSamplesForProv
          .map((s) => s.annotationVersionId)
          .filter((id): id is string => Boolean(id));
        const annotationPayloadSha256s: Record<string, string> = {};
        const assetSha256s: Record<string, string> = {};
        for (const s of snapshotSamplesForProv) {
          assetSha256s[s.assetId] = s.assetSha256;
          if (s.annotationVersionId && s.annotationPayloadSha256) {
            annotationPayloadSha256s[s.annotationVersionId] = s.annotationPayloadSha256;
          }
        }

        await tx.insert(trainingRuns).values({
          id: runId,
          trainingJobId: freshJob.id,
          workspaceId: freshJob.workspaceId,
          datasetVersionId: freshJob.datasetVersionId,
          datasetSnapshotSha256: dsMeta.snapshotSha256!,
          seed,
          backendUsed: input.backend_used,
          dependencyVersionsJson: {
            ...input.dependency_versions,
            preprocessing_version: preprocessingVersion,
            dataset_snapshot_sha256: dsMeta.snapshotSha256
          },
          epochMetricsJson: input.epoch_metrics,
          validationMetricsJson: input.validation_metrics,
          peakRssMb: input.peak_rss_mb,
          artifactStorageKey: weightKey,
          artifactSha256: promoted.sha256
        });

        const [insertedModel] = await tx
          .insert(modelArtifacts)
          .values({
            id: modelId,
            name: modelName,
            version: modelVersion,
            framework: input.backend_used,
            storageKey: weightKey,
            sha256: promoted.sha256,
            licenceJson: { model_licence: 'workspace-trained', proprietary_api: false },
            provenanceJson: {
              training_job_id: freshJob.id,
              training_run_id: runId,
              dataset_version_id: freshJob.datasetVersionId,
              dataset_snapshot_sha256: dsMeta.snapshotSha256,
              preprocessing_version: preprocessingVersion,
              hyperparameters: freshJob.hyperparametersJson ?? {},
              seed,
              annotation_version_ids: annotationVersionIds,
              annotation_payload_sha256s: annotationPayloadSha256s,
              asset_sha256s: assetSha256s,
              ...(freshJob.architecture === 'transfer_mobilenet_onnx'
                ? { deprecated_alias_of: 'classical_multiscale_mlp_onnx' }
                : {})
            },
            runtimeRequirementsJson: {
              cpu_fallback: true,
              max_memory_mb: Number(freshJob.resourceBudgetJson?.max_memory_mb ?? 2048)
            },
            status: 'active',
            artifactKind: isOnnxArtifact ? 'ml_weight_model' : 'classical_trained_model',
            lifecycleStatus: 'awaiting_approval',
            architecture: freshJob.architecture,
            trainingRunId: runId,
            datasetVersionId: freshJob.datasetVersionId,
            inputSpecJson: input.input_spec,
            outputSpecJson: input.output_spec
          })
          .returning();

        const insertedEvals: Array<typeof modelEvaluations.$inferSelect> = [];
        for (const [splitName, evalObj] of [
          ['val', input.val_evaluation],
          ['test', input.test_evaluation]
        ] as const) {
          const [evRow] = await tx
            .insert(modelEvaluations)
            .values({
              id: `meval_${crypto.randomUUID()}`,
              workspaceId: freshJob.workspaceId,
              modelArtifactId: modelId,
              trainingRunId: runId,
              datasetVersionId: freshJob.datasetVersionId,
              evaluatedSplit: splitName,
              metricsJson: (evalObj.metrics as Record<string, unknown>) ?? {},
              confusionOrErrorJson: (evalObj.confusion_or_error as Record<string, unknown>) ?? {},
              latencyBenchmarkJson: (evalObj.latency_benchmark as Record<string, unknown>) ?? {},
              evaluatedByWorkerId: input.worker_id
            })
            .returning();
          if (evRow) insertedEvals.push(evRow);
        }

        if (insertedModel) {
          const initialCard = buildStructuredModelCard({
            model: insertedModel,
            checksumIntact: true,
            signatureStatus: 'unsigned_checksum_only',
            run: null,
            evaluations: insertedEvals.map(serializeEvaluation),
            qualificationReports: []
          });
          await tx
            .update(modelArtifacts)
            .set({ modelCardJson: initialCard as unknown as Record<string, unknown> })
            .where(eq(modelArtifacts.id, modelId));
        }

        await tx
          .update(trainingJobs)
          .set({
            state: 'succeeded',
            progressStage: 'completed',
            progressPercent: 100,
            checkpointStorageKey: ckptKey,
            finishedAt: sql`NOW()`
          })
          .where(eq(trainingJobs.id, freshJob.id));

        await this.resourceSlots.releaseSlot(tx, {
          ownerJobId: freshJob.id,
          workerId: input.worker_id,
          leaseToken: input.lease_token
        });
      });
    } catch (err) {
      await this.mediaStorage.unlinkIfExists(weightKey);
      if (ckptKey) await this.mediaStorage.unlinkIfExists(ckptKey);
      throw err;
    }

    return this.getTrainingJobDetail(jobId, new Set([existing.workspaceId]));
  }

  async failOrCancelTrainingJob(
    jobId: string,
    input: WorkerFailTrainingJobRequest
  ): Promise<TrainingJob> {
    let ckptKey: string | null = null;
    if (input.temp_checkpoint_path) {
      const hasCkpt = await fs
        .stat(input.temp_checkpoint_path)
        .then((s) => s.isFile() && s.size > 0)
        .catch(() => false);
      if (hasCkpt) {
        ckptKey = this.mediaStorage.buildModelCheckpointKey(jobId, 'json');
        await this.mediaStorage.promoteTempFileAtomic(input.temp_checkpoint_path, ckptKey);
      }
    }

    for (const tmpPath of input.temp_paths ?? []) {
      await this.mediaStorage.unlinkAbsoluteIfExists(tmpPath);
    }

    const updated = await this.db.transaction(async (tx) => {
      await this.resourceSlots.assertActiveSlotLease(tx, {
        ownerJobId: jobId,
        workerId: input.worker_id,
        leaseToken: input.lease_token
      });

      const rows = await tx.select().from(trainingJobs).where(eq(trainingJobs.id, jobId)).limit(1);
      const job = rows[0];
      if (!job || job.workerId !== input.worker_id || job.leaseToken !== input.lease_token) {
        throw new AppError(409, 'LEASE_LOST', 'Training worker lease expired or lost');
      }

      const nextState = input.cancelled ? 'cancelled' : 'failed';
      const [saved] = await tx
        .update(trainingJobs)
        .set({
          state: nextState,
          progressStage: nextState,
          ...(ckptKey ? { checkpointStorageKey: ckptKey } : {}),
          errorCode: input.cancelled ? 'CANCELLED_BY_USER' : input.error_code,
          errorMessage: input.error_message,
          finishedAt: sql`NOW()`
        })
        .where(eq(trainingJobs.id, job.id))
        .returning();

      await this.resourceSlots.releaseSlot(tx, {
        ownerJobId: job.id,
        workerId: input.worker_id,
        leaseToken: input.lease_token
      });

      return saved!;
    });

    return serializeTrainingJob(updated);
  }

  async resumeTrainingJob(
    jobId: string,
    workspaceIds: Set<string>,
    actorUserId: string,
    isAdminOrOwner: boolean
  ): Promise<TrainingJob> {
    const rows = await this.db
      .select()
      .from(trainingJobs)
      .where(eq(trainingJobs.id, jobId))
      .limit(1);
    const prior = rows[0];
    if (!prior || !workspaceIds.has(prior.workspaceId)) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Training job not found');
    }
    if (!prior.checkpointStorageKey) {
      throw new AppError(
        409,
        'CHECKPOINT_NOT_FOUND',
        'Training job does not have a saved resumable checkpoint'
      );
    }
    return this.submitTrainingJob(
      prior.workspaceId,
      prior.projectId,
      {
        dataset_version_id: prior.datasetVersionId,
        architecture: prior.architecture as TrainingArchitecture,
        hyperparameters: prior.hyperparametersJson ?? {},
        resource_budget: prior.resourceBudgetJson ?? {},
        resume_from_job_id: prior.id
      },
      actorUserId,
      isAdminOrOwner
    );
  }

  async runTrainingJobLocally(
    jobId: string,
    workspaceIds: Set<string>,
    workerId = `local_trainer_${crypto.randomUUID().slice(0, 8)}`
  ): Promise<TrainingJobDetailResponse> {
    const jobRows = await this.db
      .select()
      .from(trainingJobs)
      .where(eq(trainingJobs.id, jobId))
      .limit(1);
    const job = jobRows[0];
    if (!job || !workspaceIds.has(job.workspaceId)) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Training job not found');
    }

    const claimed = await this.claimNextTrainingJob(workerId, 300, job.id);
    if (!claimed) {
      throw new AppError(
        409,
        'HEAVY_RESOURCE_SLOT_BUSY',
        'Heavy compute slot is currently occupied or job is no longer queued'
      );
    }

    const isOnnxArtifact = job.architecture.endsWith('_onnx');
    const tempArt = this.mediaStorage.createTempFilePath(
      'weights',
      isOnnxArtifact ? 'onnx' : 'json'
    );
    const tempCkpt = this.mediaStorage.createTempFilePath('ckpt', 'json');

    try {
      const hb = await this.heartbeatTrainingJob(job.id, workerId, claimed.lease_token, {
        progressStage: 'preparing_dataset',
        progressPercent: 15
      });
      if (hb.cancel_requested) {
        await this.failOrCancelTrainingJob(job.id, {
          worker_id: workerId,
          lease_token: claimed.lease_token,
          error_code: 'CANCELLED_BY_USER',
          error_message: 'Cancelled prior to training start',
          cancelled: true,
          temp_paths: [tempArt, tempCkpt]
        });
        return this.getTrainingJobDetail(job.id, workspaceIds);
      }

      const queuedAudit = await this.db
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.action, 'training.job.queued'),
            eq(auditEvents.resourceType, 'training_job'),
            eq(auditEvents.resourceId, job.id)
          )
        )
        .limit(1);
      const overrideAtQueue = Boolean(queuedAudit[0]?.detailsJson?.compliance_override);
      const withdrawalsAfterQueue = await this.db
        .select({ id: datasetComplianceEvents.id, createdAt: datasetComplianceEvents.createdAt })
        .from(datasetComplianceEvents)
        .where(
          and(
            eq(datasetComplianceEvents.datasetVersionId, job.datasetVersionId),
            eq(datasetComplianceEvents.eventType, 'authorization_withdrawn')
          )
        );
      const hasNewWithdrawalAfterQueue = withdrawalsAfterQueue.some(
        (evt) => evt.createdAt.getTime() >= job.createdAt.getTime()
      );
      const allowWithdrawalOverride = overrideAtQueue && !hasNewWithdrawalAfterQueue;

      const snapshot = await loadVerifiedPublishedSnapshotForTraining({
        db: this.db,
        mediaStorage: this.mediaStorage,
        workspaceId: job.workspaceId,
        projectId: job.projectId,
        datasetVersionId: job.datasetVersionId,
        architecture: job.architecture,
        allowWithdrawalOverride,
        verifyDiskMedia: true
      });

      await this.heartbeatTrainingJob(job.id, workerId, claimed.lease_token, {
        progressStage: 'training_and_evaluating',
        progressPercent: 50
      });

      const rawResumeKey = job.hyperparametersJson?.resume_from_checkpoint_key;
      const resumePath =
        typeof rawResumeKey === 'string' && rawResumeKey.trim().length > 0
          ? this.mediaStorage.resolveAbsolutePath(rawResumeKey)
          : undefined;

      const engineRes = await this.runner.runTraining(
        {
          architecture: job.architecture as TrainingArchitecture,
          dataset_version_id: snapshot.dataset_version_id,
          dataset_snapshot_sha256: snapshot.dataset_snapshot_sha256,
          problem_type: snapshot.problem_type,
          preprocessing_version: snapshot.preprocessing_version,
          require_snapshot_provenance: true,
          hyperparameters: job.hyperparametersJson ?? {},
          resource_budget: job.resourceBudgetJson ?? {},
          samples: snapshot.samples,
          artifact_path: tempArt,
          checkpoint_path: tempCkpt,
          ...(resumePath ? { resume_from_checkpoint_path: resumePath } : {})
        },
        this.mediaStorage.resolveAbsolutePath('temporary/processing')
      );

      const postTrainHb = await this.heartbeatTrainingJob(job.id, workerId, claimed.lease_token, {
        progressStage: 'committing_weights',
        progressPercent: 90
      });
      if (postTrainHb.cancel_requested) {
        await this.failOrCancelTrainingJob(job.id, {
          worker_id: workerId,
          lease_token: claimed.lease_token,
          error_code: 'CANCELLED_BY_USER',
          error_message: 'Cancelled before committing trained weights',
          cancelled: true,
          temp_checkpoint_path: tempCkpt,
          temp_paths: [tempArt]
        });
        return this.getTrainingJobDetail(job.id, workspaceIds);
      }

      const hasCompletedCkpt = await fs
        .stat(tempCkpt)
        .then((s) => s.isFile() && s.size > 0)
        .catch(() => false);

      return await this.completeTrainingJob(job.id, {
        worker_id: workerId,
        lease_token: claimed.lease_token,
        temp_artifact_path: tempArt,
        ...(hasCompletedCkpt ? { temp_checkpoint_path: tempCkpt } : {}),
        artifact_sha256: engineRes.artifact_sha256,
        backend_used: engineRes.backend_used,
        dependency_versions: engineRes.dependency_versions,
        epoch_metrics: engineRes.epoch_metrics,
        validation_metrics: engineRes.validation_metrics,
        val_evaluation: engineRes.val_evaluation,
        test_evaluation: engineRes.test_evaluation,
        peak_rss_mb: engineRes.peak_rss_mb,
        input_spec: engineRes.input_spec,
        output_spec: engineRes.output_spec
      });
    } catch (err) {
      await this.mediaStorage.unlinkAbsoluteIfExists(tempArt);
      if (err instanceof AppError && err.code === 'LEASE_LOST') {
        await this.mediaStorage.unlinkAbsoluteIfExists(tempCkpt);
        throw err;
      }
      const hasResumableCkpt = await fs
        .stat(tempCkpt)
        .then((s) => s.isFile() && s.size > 0)
        .catch(() => false);
      await this.failOrCancelTrainingJob(job.id, {
        worker_id: workerId,
        lease_token: claimed.lease_token,
        error_code: err instanceof AppError ? err.code : 'TRAINING_EXECUTION_FAILED',
        error_message: err instanceof Error ? err.message : 'Training failed',
        ...(hasResumableCkpt ? { temp_checkpoint_path: tempCkpt } : { temp_paths: [tempCkpt] })
      }).catch(async () => {
        await this.mediaStorage.unlinkAbsoluteIfExists(tempCkpt);
      });
      throw err;
    }
  }

  async registerSigningKey(
    input: RegisterSigningKeyRequest,
    actorUserId: string
  ): Promise<TrustedSigningKey> {
    const fingerprint = validateEd25519PublicKeyPem(input.public_key_pem);
    const existing = await this.db
      .select()
      .from(trustedSigningKeys)
      .where(eq(trustedSigningKeys.keyId, input.key_id.trim()))
      .limit(1);
    if (existing[0]) {
      throw new AppError(409, 'KEY_ID_EXISTS', 'Signing key_id already registered');
    }

    const [created] = await this.db
      .insert(trustedSigningKeys)
      .values({
        id: `tkey_${crypto.randomUUID()}`,
        keyId: input.key_id.trim(),
        algorithm: 'ed25519',
        publicKeyPem: input.public_key_pem.trim(),
        fingerprintSha256: fingerprint,
        ownerLabel: input.owner_label.trim(),
        status: 'active',
        registeredByUserId: actorUserId
      })
      .returning();

    return serializeSigningKey(created!);
  }

  async listSigningKeys(): Promise<TrustedSigningKey[]> {
    const rows = await this.db
      .select()
      .from(trustedSigningKeys)
      .orderBy(desc(trustedSigningKeys.createdAt));
    return rows.map(serializeSigningKey);
  }

  async revokeSigningKey(keyIdOrDbId: string): Promise<TrustedSigningKey> {
    const rows = await this.db
      .select()
      .from(trustedSigningKeys)
      .where(
        sql`${trustedSigningKeys.id} = ${keyIdOrDbId} OR ${trustedSigningKeys.keyId} = ${keyIdOrDbId}`
      )
      .limit(1);
    const keyRow = rows[0];
    if (!keyRow) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Trusted signing key not found');
    }
    const [updated] = await this.db
      .update(trustedSigningKeys)
      .set({ status: 'revoked', revokedAt: sql`NOW()` })
      .where(eq(trustedSigningKeys.id, keyRow.id))
      .returning();
    return serializeSigningKey(updated!);
  }

  async attachModelSignature(
    modelArtifactId: string,
    input: AttachModelSignatureRequest
  ): Promise<TrainedModelSummary> {
    const models = await this.db
      .select()
      .from(modelArtifacts)
      .where(eq(modelArtifacts.id, modelArtifactId))
      .limit(1);
    const model = models[0];
    if (!model || !model.storageKey) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Signable model artifact not found');
    }

    const keys = await this.db
      .select()
      .from(trustedSigningKeys)
      .where(
        sql`${trustedSigningKeys.id} = ${input.signing_key_id} OR ${trustedSigningKeys.keyId} = ${input.signing_key_id}`
      )
      .limit(1);
    const keyRow = keys[0];
    if (!keyRow) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Trusted signing key not found');
    }
    if (keyRow.status === 'revoked') {
      throw new AppError(409, 'SIGNING_KEY_REVOKED', 'Cannot sign with a revoked signing key');
    }

    const fileBytes = await this.mediaStorage.read(model.storageKey);
    const actualSha = crypto.createHash('sha256').update(fileBytes).digest('hex');
    if (actualSha !== model.sha256) {
      throw new AppError(409, 'ARTIFACT_CHECKSUM_MISMATCH', 'Model weights checksum mismatch');
    }

    const valid = verifyEd25519FileSignature(fileBytes, keyRow.publicKeyPem, input.signature_b64);
    if (!valid) {
      throw new AppError(
        422,
        'INVALID_SIGNATURE',
        'Ed25519 signature verification failed for model weights'
      );
    }

    const [updated] = await this.db
      .update(modelArtifacts)
      .set({
        signatureAlgorithm: 'ed25519',
        signatureB64: input.signature_b64.trim(),
        signingKeyId: keyRow.id,
        signedAt: sql`NOW()`
      })
      .where(eq(modelArtifacts.id, model.id))
      .returning();

    return this.verifyLiveModelIntegrity(updated!);
  }

  async listTrainedModels(opts?: {
    workspaceIds?: Set<string>;
    projectId?: string;
    includeBuiltin?: boolean;
  }): Promise<TrainedModelSummary[]> {
    const rows = await this.db
      .select()
      .from(modelArtifacts)
      .orderBy(desc(modelArtifacts.createdAt));

    const results: TrainedModelSummary[] = [];
    for (const row of rows) {
      if (!opts?.includeBuiltin && row.artifactKind === 'builtin_adapter') continue;
      if (row.trainingRunId && opts?.workspaceIds) {
        const runs = await this.db
          .select({ workspaceId: trainingRuns.workspaceId })
          .from(trainingRuns)
          .where(eq(trainingRuns.id, row.trainingRunId))
          .limit(1);
        if (runs[0] && !opts.workspaceIds.has(runs[0].workspaceId)) continue;
      }
      results.push(await this.verifyLiveModelIntegrity(row));
    }
    return results;
  }

  async getTrainedModelDetail(
    modelId: string,
    workspaceIds: Set<string>
  ): Promise<TrainedModelDetailResponse> {
    const rows = await this.db
      .select()
      .from(modelArtifacts)
      .where(eq(modelArtifacts.id, modelId))
      .limit(1);
    const modelRow = rows[0];
    if (!modelRow) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Model artifact not found');
    }

    let runRow: typeof trainingRuns.$inferSelect | null = null;
    if (modelRow.trainingRunId) {
      const runs = await this.db
        .select()
        .from(trainingRuns)
        .where(eq(trainingRuns.id, modelRow.trainingRunId))
        .limit(1);
      runRow = runs[0] ?? null;
      if (runRow && !workspaceIds.has(runRow.workspaceId)) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Model artifact not found');
      }
    }

    const evalRows = await this.db
      .select()
      .from(modelEvaluations)
      .where(eq(modelEvaluations.modelArtifactId, modelRow.id))
      .orderBy(desc(modelEvaluations.createdAt));

    const qualRows = await this.db
      .select()
      .from(modelQualificationReports)
      .where(eq(modelQualificationReports.modelArtifactId, modelRow.id))
      .orderBy(desc(modelQualificationReports.createdAt));

    const verifiedSummary = await this.verifyLiveModelIntegrity(modelRow);
    const evalsSerialized = evalRows.map(serializeEvaluation);
    const qualsSerialized = qualRows.map(serializeQualificationReport);
    const modelCard = buildStructuredModelCard({
      model: modelRow,
      checksumIntact: verifiedSummary.checksum_intact,
      signatureStatus: verifiedSummary.signature_status,
      run: runRow,
      evaluations: evalsSerialized,
      qualificationReports: qualsSerialized
    });

    return {
      model: verifiedSummary,
      training_run: runRow ? serializeTrainingRun(runRow) : null,
      evaluations: evalsSerialized,
      qualification_reports: qualsSerialized,
      model_card: modelCard
    };
  }

  async createEvaluationProtocol(
    workspaceId: string,
    input: CreateEvaluationProtocolRequest,
    actorUserId: string
  ): Promise<ModelEvaluationProtocol> {
    const id = `mprot_${crypto.randomUUID()}`;
    const canonicalBody = {
      workspace_id: workspaceId,
      name: input.name.trim(),
      task_type: input.task_type.trim(),
      operating_envelope: input.operating_envelope ?? {},
      thresholds: input.thresholds ?? {},
      require_real_non_synthetic: input.require_real_non_synthetic ?? true,
      require_cross_device_or_external: input.require_cross_device_or_external ?? false,
      require_negative_oos: input.require_negative_oos ?? false
    };
    const protocolSha256 = canonicalJsonSha256(canonicalBody);

    const [created] = await this.db
      .insert(modelEvaluationProtocols)
      .values({
        id,
        workspaceId,
        name: canonicalBody.name,
        taskType: canonicalBody.task_type,
        operatingEnvelopeJson: canonicalBody.operating_envelope,
        thresholdsJson: canonicalBody.thresholds as Record<string, unknown>,
        requireRealNonSynthetic: canonicalBody.require_real_non_synthetic,
        requireCrossDeviceOrExternal: canonicalBody.require_cross_device_or_external,
        requireNegativeOos: canonicalBody.require_negative_oos,
        protocolSha256,
        createdByUserId: actorUserId
      })
      .returning();
    return serializeEvaluationProtocol(created!);
  }

  async listEvaluationProtocols(workspaceIds: Set<string>): Promise<ModelEvaluationProtocol[]> {
    if (workspaceIds.size === 0) return [];
    const rows = await this.db
      .select()
      .from(modelEvaluationProtocols)
      .where(inArray(modelEvaluationProtocols.workspaceId, Array.from(workspaceIds)))
      .orderBy(desc(modelEvaluationProtocols.createdAt));
    return rows.map(serializeEvaluationProtocol);
  }

  async listModelQualificationReports(
    modelId: string,
    workspaceIds: Set<string>
  ): Promise<ModelQualificationReport[]> {
    const detail = await this.getTrainedModelDetail(modelId, workspaceIds);
    return detail.qualification_reports ?? [];
  }

  async getModelCard(modelId: string, workspaceIds: Set<string>): Promise<ModelCard> {
    const detail = await this.getTrainedModelDetail(modelId, workspaceIds);
    if (!detail.model_card) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Model card unavailable');
    }
    return detail.model_card;
  }

  private async loadLabeledExternalAssetsForQualification(input: {
    workspaceId: string;
    assetIds: string[];
    architecture: string;
    problemType: string;
    split: EvaluationSplit;
  }): Promise<{ samples: TrainingManifestSample[]; syntheticFlags: boolean[] }> {
    if (input.assetIds.length === 0) {
      return { samples: [], syntheticFlags: [] };
    }
    const uniqueAssetIds = Array.from(new Set(input.assetIds));
    const assets = await this.db
      .select()
      .from(mediaAssets)
      .where(
        and(inArray(mediaAssets.id, uniqueAssetIds), eq(mediaAssets.workspaceId, input.workspaceId))
      );
    const assetById = new Map(assets.map((a) => [a.id, a]));
    const taskType = getTaskTypeForArchitecture(input.architecture);

    const annRows = await this.db
      .select()
      .from(assetAnnotations)
      .where(inArray(assetAnnotations.assetId, uniqueAssetIds))
      .orderBy(desc(assetAnnotations.updatedAt));
    const annByAsset = new Map<string, typeof assetAnnotations.$inferSelect>();
    for (const a of annRows) {
      if (
        !annByAsset.has(a.assetId) &&
        (a.verificationStatus === 'verified' || a.verificationStatus === 'approved')
      ) {
        annByAsset.set(a.assetId, a);
      }
    }

    const samples: TrainingManifestSample[] = [];
    const syntheticFlags: boolean[] = [];

    for (const aid of uniqueAssetIds) {
      const asset = assetById.get(aid);
      if (!asset || classifyAssetVerification(asset) !== 'verified') {
        throw new AppError(
          422,
          'INVALID_QUALIFICATION_ASSET',
          `Asset '${aid}' is missing, belongs to another workspace, or is not structurally verified`
        );
      }
      const pilotMeta = (asset.metadataJson ?? {}) as Record<string, unknown>;
      const isSyn = Boolean(pilotMeta.is_synthetic_debug) || Boolean(pilotMeta.synthetic_only);
      syntheticFlags.push(isSyn);

      const deviceLabel =
        typeof pilotMeta.device_label === 'string' && pilotMeta.device_label.trim().length > 0
          ? pilotMeta.device_label.trim()
          : typeof pilotMeta.camera_device === 'string' && pilotMeta.camera_device.trim().length > 0
            ? pilotMeta.camera_device.trim()
            : asset.assetKind;

      const ann = annByAsset.get(aid);
      if (!ann) {
        throw new AppError(
          422,
          'MISSING_ANNOTATION_VERSION',
          `External qualification asset '${aid}' has no verified/approved annotation`
        );
      }
      const val = validateAnnotationPayloadForProblem({
        problemType: input.problemType as DatasetProblemType,
        annotationType: ann.annotationType,
        payload: ann.payloadJson
      });
      if (!val.valid) {
        throw new AppError(422, val.code, val.reason);
      }

      let label = val.normalized_label;
      if (taskType === 'anomaly') {
        label = normalizeAnomalyLabel(label) ?? label;
      }
      const regTarget = taskType === 'regression' ? extractRegressionTarget(ann.payloadJson) : null;
      const boxes =
        taskType === 'detection'
          ? extractSpatialDetectionBoxes(ann.payloadJson, ann.annotationType)
          : undefined;
      const instances =
        taskType === 'segmentation'
          ? extractSpatialSegmentationInstances(ann.payloadJson)
          : undefined;

      samples.push({
        asset_id: asset.id,
        split: input.split === 'val' || input.split === 'test' ? input.split : 'test',
        label,
        path: this.mediaStorage.resolveAbsolutePath(asset.storageKey),
        asset_sha256: asset.sha256,
        annotation_type: ann.annotationType,
        device_label: deviceLabel,
        image_width: asset.width ?? null,
        image_height: asset.height ?? null,
        ...(regTarget
          ? {
              numeric_target: regTarget.target_value,
              target_variable: regTarget.target_variable,
              target_unit: regTarget.target_unit
            }
          : {}),
        ...(boxes ? { spatial_targets: { boxes } } : {}),
        ...(instances
          ? {
              spatial_targets: {
                instances: instances.map((i) => ({
                  label: i.label,
                  polygons: i.polygons,
                  ...(i.mask_storage_key
                    ? { mask_path: this.mediaStorage.resolveAbsolutePath(i.mask_storage_key) }
                    : {})
                }))
              }
            }
          : {})
      });
    }
    return { samples, syntheticFlags };
  }

  private async loadUnlabeledAssetSamples(
    workspaceId: string,
    assetIds: string[]
  ): Promise<TrainingManifestSample[]> {
    if (assetIds.length === 0) return [];
    const assets = await this.db
      .select()
      .from(mediaAssets)
      .where(and(inArray(mediaAssets.id, assetIds), eq(mediaAssets.workspaceId, workspaceId)));
    const byId = new Map(assets.map((a) => [a.id, a]));
    return assetIds.map((aid) => {
      const asset = byId.get(aid);
      if (!asset || classifyAssetVerification(asset) !== 'verified') {
        throw new AppError(
          422,
          'INVALID_QUALIFICATION_ASSET',
          `Asset '${aid}' is missing or not verified`
        );
      }
      const pilotMeta = (asset.metadataJson ?? {}) as Record<string, unknown>;
      const dev =
        typeof pilotMeta.device_label === 'string' && pilotMeta.device_label.trim().length > 0
          ? pilotMeta.device_label.trim()
          : typeof pilotMeta.camera_device === 'string' && pilotMeta.camera_device.trim().length > 0
            ? pilotMeta.camera_device.trim()
            : asset.assetKind;
      return {
        asset_id: asset.id,
        split: 'test' as const,
        label: 'negative_oos',
        path: this.mediaStorage.resolveAbsolutePath(asset.storageKey),
        asset_sha256: asset.sha256,
        device_label: dev
      };
    });
  }

  async runIndependentQualification(
    modelId: string,
    writableWorkspaceIds: Set<string>,
    input: RunIndependentQualificationRequest,
    actorUserId: string
  ): Promise<ModelQualificationReport> {
    if (!this.runner.runQualification) {
      throw new AppError(500, 'RUNNER_NOT_SUPPORTED', 'Qualification runner unavailable');
    }

    const detail = await this.getTrainedModelDetail(modelId, writableWorkspaceIds);
    const modelRow = await this.db
      .select()
      .from(modelArtifacts)
      .where(eq(modelArtifacts.id, modelId))
      .limit(1)
      .then((rows) => rows[0]);
    if (!modelRow) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Model artifact not found');
    }
    if (modelRow.artifactKind === 'builtin_adapter' || !modelRow.storageKey) {
      throw new AppError(
        422,
        'INVALID_MODEL_KIND',
        'Independent weight qualification applies only to trained weight-backed models'
      );
    }
    if (!detail.model.checksum_intact) {
      throw new AppError(
        409,
        'ARTIFACT_CHECKSUM_MISMATCH',
        'Cannot qualify model weights: live SHA-256 verification failed'
      );
    }

    const workspaceId =
      detail.training_run?.workspace_id ?? Array.from(writableWorkspaceIds)[0] ?? '';
    if (!workspaceId || !writableWorkspaceIds.has(workspaceId)) {
      throw new AppError(403, 'FORBIDDEN', 'Workspace access denied for qualification');
    }

    let protocolRow: typeof modelEvaluationProtocols.$inferSelect | null = null;
    if (input.protocol_id) {
      const pRows = await this.db
        .select()
        .from(modelEvaluationProtocols)
        .where(
          and(
            eq(modelEvaluationProtocols.id, input.protocol_id),
            eq(modelEvaluationProtocols.workspaceId, workspaceId)
          )
        )
        .limit(1);
      protocolRow = pRows[0] ?? null;
      if (!protocolRow) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Evaluation protocol not found');
      }
    }

    const thresholds = protocolRow ? (protocolRow.thresholdsJson ?? {}) : (input.thresholds ?? {});
    const requireRealNonSynthetic = protocolRow
      ? Boolean(protocolRow.requireRealNonSynthetic)
      : (input.require_real_non_synthetic ?? true);
    const requireCrossDeviceOrExternal = protocolRow
      ? Boolean(protocolRow.requireCrossDeviceOrExternal)
      : (input.require_cross_device_or_external ?? false);
    const requireNegativeOos = protocolRow
      ? Boolean(protocolRow.requireNegativeOos)
      : (input.require_negative_oos ?? false);
    const protocolSha = protocolRow
      ? protocolRow.protocolSha256
      : canonicalJsonSha256({
          thresholds,
          requireRealNonSynthetic,
          requireCrossDeviceOrExternal,
          requireNegativeOos
        });

    const arch = modelRow.architecture ?? 'classical_logreg_features';
    const expectedTaskType = getTaskTypeForArchitecture(arch);
    if (protocolRow) {
      const pType = String(protocolRow.taskType);
      const expectedStr = String(expectedTaskType);
      const compatible =
        pType === expectedStr ||
        (pType === 'quality' && expectedStr === 'classification') ||
        (pType === 'classification' && expectedStr === 'quality');
      if (!compatible) {
        throw new AppError(
          422,
          'INCOMPATIBLE_EVALUATION_PROTOCOL',
          `Protocol task type '${pType}' is incompatible with model task type '${expectedTaskType}'`
        );
      }
    }

    const outSpec = (modelRow.outputSpecJson ?? {}) as Record<string, unknown>;
    const dsVersionId = input.dataset_version_id ?? modelRow.datasetVersionId;
    const evalSplit: EvaluationSplit =
      input.evaluated_split ?? ((input.external_asset_ids?.length ?? 0) > 0 ? 'external' : 'test');

    let evalSamples: TrainingManifestSample[] = [];
    const syntheticFlags: boolean[] = [];
    let resolvedProblemType = String(outSpec.task_type ?? 'classification');

    if ((input.external_asset_ids?.length ?? 0) > 0) {
      if (dsVersionId) {
        const dsVer = await this.db
          .select({ problemType: trainingDatasets.problemType })
          .from(trainingDatasetVersions)
          .innerJoin(trainingDatasets, eq(trainingDatasets.id, trainingDatasetVersions.datasetId))
          .where(eq(trainingDatasetVersions.id, dsVersionId))
          .limit(1);
        if (dsVer[0]) resolvedProblemType = dsVer[0].problemType;
      }
      const extLoaded = await this.loadLabeledExternalAssetsForQualification({
        workspaceId,
        assetIds: input.external_asset_ids!,
        architecture: arch,
        problemType: resolvedProblemType,
        split: evalSplit
      });
      evalSamples = extLoaded.samples;
      syntheticFlags.push(...extLoaded.syntheticFlags);
    } else if (dsVersionId) {
      const dsVerRows = await this.db
        .select({
          version: trainingDatasetVersions,
          projectId: trainingDatasets.projectId,
          problemType: trainingDatasets.problemType
        })
        .from(trainingDatasetVersions)
        .innerJoin(trainingDatasets, eq(trainingDatasets.id, trainingDatasetVersions.datasetId))
        .where(eq(trainingDatasetVersions.id, dsVersionId))
        .limit(1);
      const dsTarget = dsVerRows[0];
      if (!dsTarget) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Dataset version not found');
      }
      resolvedProblemType = dsTarget.problemType;
      const snap = await loadVerifiedPublishedSnapshotForTraining({
        db: this.db,
        mediaStorage: this.mediaStorage,
        workspaceId,
        projectId: dsTarget.projectId,
        datasetVersionId: dsVersionId,
        architecture: arch,
        allowWithdrawalOverride: true,
        verifyDiskMedia: true
      });
      const targetSplit = evalSplit === 'val' ? 'val' : 'test';
      const splitSamples = snap.samples.filter((s) => s.split === targetSplit);
      evalSamples = splitSamples.length > 0 ? splitSamples : snap.samples;

      const assetIds = Array.from(new Set(evalSamples.map((s) => s.asset_id)));
      const aRows =
        assetIds.length > 0
          ? await this.db.select().from(mediaAssets).where(inArray(mediaAssets.id, assetIds))
          : [];
      const aMap = new Map(aRows.map((a) => [a.id, a]));
      for (const s of evalSamples) {
        const asset = aMap.get(s.asset_id);
        const pilotMeta = (asset?.metadataJson ?? {}) as Record<string, unknown>;
        syntheticFlags.push(
          Boolean(pilotMeta.is_synthetic_debug) || Boolean(pilotMeta.synthetic_only)
        );
        if (asset) {
          s.device_label =
            typeof pilotMeta.device_label === 'string' && pilotMeta.device_label.trim().length > 0
              ? pilotMeta.device_label.trim()
              : typeof pilotMeta.camera_device === 'string' &&
                  pilotMeta.camera_device.trim().length > 0
                ? pilotMeta.camera_device.trim()
                : asset.assetKind;
        }
      }
    } else {
      throw new AppError(
        422,
        'MISSING_EVALUATION_DATA',
        'Provide either dataset_version_id or external_asset_ids to qualify model'
      );
    }

    const negOosSamples = await this.loadUnlabeledAssetSamples(
      workspaceId,
      input.negative_oos_asset_ids ?? []
    );
    const qualFailSamples = await this.loadUnlabeledAssetSamples(
      workspaceId,
      input.quality_failure_asset_ids ?? []
    );

    const isSyntheticOnly =
      syntheticFlags.length > 0 && syntheticFlags.every((flag) => flag === true);

    const prevLifecycleStatus = modelRow.lifecycleStatus;
    const prevQualificationStatus = modelRow.qualificationStatus;
    const transitionToEvaluating =
      prevLifecycleStatus === 'experimental' || prevLifecycleStatus === 'awaiting_approval';
    if (transitionToEvaluating) {
      await this.db
        .update(modelArtifacts)
        .set({ lifecycleStatus: 'evaluating', qualificationStatus: 'evaluating' })
        .where(eq(modelArtifacts.id, modelRow.id));
    }

    let qualRes: Awaited<ReturnType<NonNullable<TrainingEngineRunner['runQualification']>>>;
    try {
      qualRes = await this.runner.runQualification(
        {
          weights_path: this.mediaStorage.resolveAbsolutePath(modelRow.storageKey),
          expected_sha256: modelRow.sha256,
          samples: evalSamples,
          negative_oos_samples: negOosSamples,
          quality_failure_samples: qualFailSamples,
          thresholds,
          confidence_threshold: input.confidence_threshold ?? 0.5,
          run_robustness_suite: input.run_robustness_suite ?? true
        },
        this.mediaStorage.resolveAbsolutePath('temporary/processing')
      );
    } catch (err) {
      if (transitionToEvaluating) {
        await this.db
          .update(modelArtifacts)
          .set({
            lifecycleStatus: prevLifecycleStatus,
            qualificationStatus: prevQualificationStatus
          })
          .where(eq(modelArtifacts.id, modelRow.id));
      }
      throw err;
    }

    const blockingReasons = [...qualRes.blocking_reasons];
    if (requireCrossDeviceOrExternal && evalSplit !== 'external' && evalSplit !== 'cross_device') {
      blockingReasons.push(
        'EXTERNAL_OR_CROSS_DEVICE_SET_REQUIRED: protocol requires external or cross_device validation assets'
      );
    }
    if (requireNegativeOos && negOosSamples.length === 0) {
      blockingReasons.push(
        'NEGATIVE_OOS_SET_REQUIRED: protocol requires explicit negative / out-of-scope examples'
      );
    }

    let qualificationVerdict: 'pass' | 'fail' | 'blocked_synthetic_only';
    let nextQualStatus: QualificationStatus;
    let gatePassed = false;

    if (blockingReasons.length > 0) {
      qualificationVerdict = 'fail';
      nextQualStatus = 'failed_qualification';
    } else if (requireRealNonSynthetic && isSyntheticOnly) {
      qualificationVerdict = 'blocked_synthetic_only';
      nextQualStatus = 'unqualified';
      blockingReasons.push(
        'SYNTHETIC_ONLY_QUALIFICATION_PROHIBITED: evaluation used synthetic-only assets; supply real physical captures to qualify'
      );
    } else {
      qualificationVerdict = 'pass';
      nextQualStatus = 'qualified';
      gatePassed = true;
    }

    const evalId = `meval_${crypto.randomUUID()}`;
    const reportId = `mqual_${crypto.randomUUID()}`;

    const savedReport = await this.db.transaction(async (tx) => {
      await tx.insert(modelEvaluations).values({
        id: evalId,
        workspaceId,
        modelArtifactId: modelRow.id,
        trainingRunId: modelRow.trainingRunId,
        datasetVersionId: dsVersionId,
        evaluatedSplit: evalSplit,
        metricsJson: qualRes.metrics,
        confusionOrErrorJson: qualRes.confusion_or_error,
        latencyBenchmarkJson: qualRes.latency_benchmark,
        evaluationProtocolId: protocolRow?.id ?? null,
        robustnessReportJson: qualRes.robustness_report,
        statisticalReportJson: qualRes.statistical_report,
        failureCasesJson: qualRes.failure_cases,
        qualificationVerdict,
        isSyntheticOnly,
        evaluatedByWorkerId: 'p38_independent_evaluator'
      });

      const allEvals = await tx
        .select()
        .from(modelEvaluations)
        .where(eq(modelEvaluations.modelArtifactId, modelRow.id))
        .orderBy(desc(modelEvaluations.createdAt));

      const nextLifecycle =
        modelRow.lifecycleStatus === 'approved' || modelRow.lifecycleStatus === 'deployed'
          ? modelRow.lifecycleStatus
          : 'awaiting_approval';

      const [updatedModel] = await tx
        .update(modelArtifacts)
        .set({
          lifecycleStatus: nextLifecycle,
          qualificationStatus: nextQualStatus,
          qualificationProtocolId: protocolRow?.id ?? null,
          qualificationSummaryJson: {
            latest_report_id: reportId,
            qualification_verdict: qualificationVerdict,
            acceptance_gate_passed: gatePassed,
            is_synthetic_only: isSyntheticOnly,
            blocking_reasons: blockingReasons,
            sample_count: qualRes.sample_count,
            wilson_ci_95: qualRes.statistical_report.wilson_ci_95,
            min_robustness_retention: qualRes.robustness_report.min_robustness_retention
          }
        })
        .where(eq(modelArtifacts.id, modelRow.id))
        .returning();

      const draftReport: ModelQualificationReport = {
        id: reportId,
        workspace_id: workspaceId,
        model_artifact_id: modelRow.id,
        model_sha256: modelRow.sha256,
        protocol_id: protocolRow?.id ?? null,
        protocol_sha256: protocolSha,
        dataset_version_id: dsVersionId ?? null,
        evaluation_id: evalId,
        evaluated_split: evalSplit,
        is_synthetic_only: isSyntheticOnly,
        acceptance_gate_passed: gatePassed,
        qualification_verdict: qualificationVerdict,
        blocking_reasons: blockingReasons,
        statistical_report: qualRes.statistical_report,
        robustness_report: qualRes.robustness_report,
        failure_cases: qualRes.failure_cases,
        model_card_snapshot: {},
        created_by_user_id: actorUserId,
        created_at: new Date().toISOString()
      };

      const runRow = modelRow.trainingRunId
        ? await tx
            .select()
            .from(trainingRuns)
            .where(eq(trainingRuns.id, modelRow.trainingRunId))
            .limit(1)
            .then((rows) => rows[0] ?? null)
        : null;

      const builtCard = buildStructuredModelCard({
        model: updatedModel!,
        checksumIntact: true,
        signatureStatus: detail.model.signature_status,
        run: runRow,
        evaluations: allEvals.map(serializeEvaluation),
        qualificationReports: [draftReport, ...(detail.qualification_reports ?? [])]
      });

      await tx
        .update(modelArtifacts)
        .set({ modelCardJson: builtCard as unknown as Record<string, unknown> })
        .where(eq(modelArtifacts.id, modelRow.id));

      const [insertedReport] = await tx
        .insert(modelQualificationReports)
        .values({
          id: reportId,
          workspaceId,
          modelArtifactId: modelRow.id,
          modelSha256: modelRow.sha256,
          protocolId: protocolRow?.id ?? null,
          protocolSha256: protocolSha,
          datasetVersionId: dsVersionId ?? null,
          evaluationId: evalId,
          evaluatedSplit: evalSplit,
          isSyntheticOnly,
          acceptanceGatePassed: gatePassed,
          qualificationVerdict,
          blockingReasonsJson: blockingReasons,
          statisticalReportJson: qualRes.statistical_report,
          robustnessReportJson: qualRes.robustness_report,
          failureCasesJson: qualRes.failure_cases,
          modelCardSnapshotJson: builtCard as unknown as Record<string, unknown>,
          createdByUserId: actorUserId
        })
        .returning();

      return serializeQualificationReport(insertedReport!);
    });

    return savedReport;
  }
}

export { canonicalJsonSha256 };
