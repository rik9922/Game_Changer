import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type {
  ArtifactKind,
  AttachModelSignatureRequest,
  CreateTrainingJobRequest,
  ModelEvaluation,
  ModelLifecycleStatus,
  RegisterSigningKeyRequest,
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
import { and, desc, eq, sql } from 'drizzle-orm';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import {
  auditEvents,
  datasetComplianceEvents,
  datasetComplianceStatus,
  modelArtifacts,
  modelEvaluations,
  trainingDatasetSamples,
  trainingDatasetVersions,
  trainingDatasets,
  trainingJobs,
  trainingRuns,
  trustedSigningKeys
} from '../../db/schema.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';
import { canonicalJsonSha256 } from '../datasets/snapshot-hash.js';
import type { ResourceSlotsService } from '../runtime/resource-slots.service.js';
import {
  evaluateSignatureStatus,
  validateEd25519PublicKeyPem,
  verifyEd25519FileSignature
} from './signing.js';
import {
  getPreprocessingVersionForArchitecture,
  loadVerifiedPublishedSnapshotForTraining
} from './snapshot-loader.js';
import { PythonTrainingEngineRunner, type TrainingEngineRunner } from './training.runner.js';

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
    evaluated_split: row.evaluatedSplit as 'val' | 'test',
    metrics: row.metricsJson ?? {},
    confusion_or_error: row.confusionOrErrorJson ?? {},
    latency_benchmark: row.latencyBenchmarkJson ?? {},
    evaluated_by_worker_id: row.evaluatedByWorkerId,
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

        await tx.insert(modelArtifacts).values({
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
        });

        for (const [splitName, evalObj] of [
          ['val', input.val_evaluation],
          ['test', input.test_evaluation]
        ] as const) {
          await tx.insert(modelEvaluations).values({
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
          });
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
      .where(eq(modelEvaluations.modelArtifactId, modelRow.id));

    return {
      model: await this.verifyLiveModelIntegrity(modelRow),
      training_run: runRow ? serializeTrainingRun(runRow) : null,
      evaluations: evalRows.map(serializeEvaluation)
    };
  }
}

export { canonicalJsonSha256 };
