import crypto from 'node:crypto';
import type {
  AnalysisJob,
  AnalysisResult,
  ArtifactKind,
  CreateModelDeploymentRequest,
  EndToEndLineageResponse,
  ModelDeployment,
  ModelDeploymentEvent,
  ModelLifecycleDecisionRequest,
  RollbackDeploymentRequest,
  SignatureVerificationStatus,
  TrainedModelSummary,
  TrainingDatasetVersion,
  WorkerDeployedModelSpec
} from '@camera-intel/api-contracts';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import {
  analysisJobs,
  analysisResults,
  auditEvents,
  datasetComplianceStatus,
  jobInputs,
  mediaAssets,
  modelArtifacts,
  modelDeploymentEvents,
  modelDeployments,
  modelEvaluations,
  taskPackVersions,
  trainingDatasetVersions,
  trainingRuns
} from '../../db/schema.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';
import type { JobOrchestrationService } from '../jobs/jobs.service.js';
import { classifyAssetVerification } from '../media/media-lifecycle.service.js';
import { buildResultProvenance } from '../reviews/provenance.service.js';
import {
  PythonTrainingEngineRunner,
  type TrainingEngineRunner
} from '../training/training.runner.js';
import type { TrainingService } from '../training/training.service.js';

function serializeDeployment(row: typeof modelDeployments.$inferSelect): ModelDeployment {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    task_pack_id: row.taskPackId,
    task_pack_version_id: row.taskPackVersionId,
    task_pack_manifest_sha256: row.taskPackManifestSha256,
    model_artifact_id: row.modelArtifactId,
    model_version: row.modelVersion,
    model_sha256: row.modelSha256,
    validated_input_spec: row.validatedInputSpecJson ?? {},
    validated_output_spec: row.validatedOutputSpecJson ?? {},
    compatibility_check: row.compatibilityCheckJson ?? {},
    abstention_threshold:
      typeof row.compatibilityCheckJson?.abstention_threshold === 'number'
        ? row.compatibilityCheckJson.abstention_threshold
        : null,
    status: row.status as ModelDeployment['status'],
    previous_deployment_id: row.previousDeploymentId,
    deployed_by_user_id: row.deployedByUserId,
    deployed_at: row.deployedAt.toISOString(),
    retired_at: row.retiredAt ? row.retiredAt.toISOString() : null,
    rationale: row.rationale
  };
}

function serializeDeploymentEvent(
  row: typeof modelDeploymentEvents.$inferSelect
): ModelDeploymentEvent {
  return {
    id: row.id,
    deployment_id: row.deploymentId,
    workspace_id: row.workspaceId,
    event_type: row.eventType as ModelDeploymentEvent['event_type'],
    actor_user_id: row.actorUserId,
    from_model_artifact_id: row.fromModelArtifactId,
    to_model_artifact_id: row.toModelArtifactId,
    rationale: row.rationale,
    details: row.detailsJson ?? {},
    created_at: row.createdAt.toISOString()
  };
}

function checkModelPackCompatibility(
  manifestJson: Record<string, unknown>,
  inputSpec: Record<string, unknown>,
  outputSpec: Record<string, unknown>
): { compatible: boolean; errors: string[] } {
  const errors: string[] = [];
  const inputsObj = (manifestJson.inputs ?? {}) as Record<string, unknown>;
  const packMedia = Array.isArray(inputsObj.media)
    ? inputsObj.media.filter((x): x is string => typeof x === 'string')
    : [];
  const mediaKind = inputSpec.media_kind;
  if (typeof mediaKind !== 'string' || !mediaKind) {
    errors.push('Model input_spec.media_kind must be specified');
  } else if (
    packMedia.length > 0 &&
    !packMedia.some((m) => m === mediaKind || m.startsWith(`${mediaKind}/`))
  ) {
    errors.push(
      `Model input media_kind '${mediaKind}' is incompatible with Task Pack inputs (${packMedia.join(', ')})`
    );
  }

  const classes = outputSpec.classes;
  if (!Array.isArray(classes) || classes.length === 0) {
    errors.push('Model output_spec.classes must contain at least one class label');
  }

  return { compatible: errors.length === 0, errors };
}

export class DeploymentsService {
  private readonly runner: TrainingEngineRunner;
  private readonly requireSignedModelDeployments: boolean;

  constructor(
    private readonly db: AppDb,
    private readonly mediaStorage: MediaStorageAdapter,
    private readonly trainingService: TrainingService,
    private readonly jobService: JobOrchestrationService,
    opts?: {
      trainingRunner?: TrainingEngineRunner;
      requireSignedModelDeployments?: boolean;
    }
  ) {
    this.runner = opts?.trainingRunner ?? new PythonTrainingEngineRunner();
    this.requireSignedModelDeployments = opts?.requireSignedModelDeployments ?? false;
  }

  private async assertModelWorkspaceAccess(
    modelRow: typeof modelArtifacts.$inferSelect,
    allowedWorkspaceIds: Set<string>
  ): Promise<void> {
    if (!modelRow.trainingRunId) return;
    const runs = await this.db
      .select({ workspaceId: trainingRuns.workspaceId })
      .from(trainingRuns)
      .where(eq(trainingRuns.id, modelRow.trainingRunId))
      .limit(1);
    if (runs[0] && !allowedWorkspaceIds.has(runs[0].workspaceId)) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Model artifact not found');
    }
  }

  async transitionModelLifecycle(
    modelId: string,
    adminWorkspaceIds: Set<string>,
    input: ModelLifecycleDecisionRequest,
    actorUserId: string
  ): Promise<TrainedModelSummary> {
    const rows = await this.db
      .select()
      .from(modelArtifacts)
      .where(eq(modelArtifacts.id, modelId))
      .limit(1);
    const modelRow = rows[0];
    if (!modelRow) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Model artifact not found');
    }
    await this.assertModelWorkspaceAccess(modelRow, adminWorkspaceIds);

    if (modelRow.artifactKind === 'builtin_adapter') {
      throw new AppError(
        422,
        'INVALID_MODEL_KIND',
        'Built-in OpenCV adapters are Task Pack algorithms, not trainable ML weights'
      );
    }

    const integrity = await this.trainingService.verifyLiveModelIntegrity(modelRow);

    if (input.decision === 'start_evaluation') {
      if (
        modelRow.lifecycleStatus !== 'experimental' &&
        modelRow.lifecycleStatus !== 'evaluating' &&
        modelRow.lifecycleStatus !== 'awaiting_approval'
      ) {
        throw new AppError(
          409,
          'INVALID_LIFECYCLE_TRANSITION',
          `Cannot start evaluation from lifecycle state '${modelRow.lifecycleStatus}'`
        );
      }
      const [updated] = await this.db
        .update(modelArtifacts)
        .set({
          lifecycleStatus: 'evaluating',
          qualificationStatus: 'evaluating',
          approvalRationale: input.rationale.trim()
        })
        .where(eq(modelArtifacts.id, modelRow.id))
        .returning();
      return this.trainingService.verifyLiveModelIntegrity(updated!);
    }

    if (input.decision === 'mark_awaiting_approval') {
      if (
        modelRow.lifecycleStatus !== 'evaluating' &&
        modelRow.lifecycleStatus !== 'experimental' &&
        modelRow.lifecycleStatus !== 'awaiting_approval'
      ) {
        throw new AppError(
          409,
          'INVALID_LIFECYCLE_TRANSITION',
          `Cannot move to awaiting_approval from lifecycle state '${modelRow.lifecycleStatus}'`
        );
      }
      const [updated] = await this.db
        .update(modelArtifacts)
        .set({
          lifecycleStatus: 'awaiting_approval',
          approvalRationale: input.rationale.trim()
        })
        .where(eq(modelArtifacts.id, modelRow.id))
        .returning();
      return this.trainingService.verifyLiveModelIntegrity(updated!);
    }

    if (input.decision === 'approve') {
      if (!integrity.checksum_intact) {
        throw new AppError(
          409,
          'ARTIFACT_CHECKSUM_MISMATCH',
          'Cannot approve model weights: live SHA-256 verification failed'
        );
      }
      if (
        integrity.signature_status === 'invalid_signature' ||
        integrity.signature_status === 'revoked_key'
      ) {
        throw new AppError(
          422,
          'INVALID_MODEL_SIGNATURE',
          `Cannot approve model with signature status ${integrity.signature_status}`
        );
      }
      if (modelRow.qualificationStatus === 'failed_qualification') {
        const blockers = Array.isArray(modelRow.qualificationSummaryJson?.blocking_reasons)
          ? (modelRow.qualificationSummaryJson.blocking_reasons as string[]).join('; ')
          : 'Predeclared qualification thresholds failed';
        throw new AppError(
          422,
          'QUALIFICATION_GATE_FAILED',
          `Cannot approve model that failed qualification gate: ${blockers}`
        );
      }
      if (input.strict_qualification || input.protocol_id) {
        const qVerdict = String(modelRow.qualificationSummaryJson?.qualification_verdict ?? '');
        if (qVerdict === 'blocked_synthetic_only') {
          throw new AppError(
            422,
            'SYNTHETIC_ONLY_QUALIFICATION_PROHIBITED',
            'Cannot qualify or approve a model for production deployment from synthetic-only evaluations'
          );
        }
        if (modelRow.qualificationStatus !== 'qualified') {
          throw new AppError(
            422,
            'QUALIFICATION_GATE_REQUIRED',
            'Strict qualification requires passing an independent P38 qualification run before approval'
          );
        }
        if (input.protocol_id && modelRow.qualificationProtocolId !== input.protocol_id) {
          throw new AppError(
            422,
            'QUALIFICATION_PROTOCOL_MISMATCH',
            `Model was qualified under protocol '${modelRow.qualificationProtocolId ?? 'none'}', not '${input.protocol_id}'`
          );
        }
      }
      const evals = await this.db
        .select({ id: modelEvaluations.id })
        .from(modelEvaluations)
        .where(eq(modelEvaluations.modelArtifactId, modelRow.id))
        .limit(1);
      if (!evals[0]) {
        throw new AppError(
          422,
          'MISSING_MODEL_EVALUATIONS',
          'Model approval requires recorded split evaluations'
        );
      }
      if (
        modelRow.lifecycleStatus !== 'experimental' &&
        modelRow.lifecycleStatus !== 'evaluating' &&
        modelRow.lifecycleStatus !== 'awaiting_approval' &&
        modelRow.lifecycleStatus !== 'approved'
      ) {
        throw new AppError(
          409,
          'INVALID_LIFECYCLE_TRANSITION',
          `Cannot approve model from state '${modelRow.lifecycleStatus}'`
        );
      }

      const cardWithApproval = {
        ...(modelRow.modelCardJson ?? {}),
        approval_status: {
          ...((modelRow.modelCardJson?.approval_status as Record<string, unknown> | undefined) ??
            {}),
          lifecycle_status: 'approved',
          qualification_status: modelRow.qualificationStatus,
          approved_by_user_id: actorUserId,
          approval_rationale: input.rationale.trim()
        }
      };

      const [updated] = await this.db
        .update(modelArtifacts)
        .set({
          lifecycleStatus: 'approved',
          approvedByUserId: actorUserId,
          approvedAt: sql`NOW()`,
          approvalRationale: input.rationale.trim(),
          modelCardJson: cardWithApproval
        })
        .where(eq(modelArtifacts.id, modelRow.id))
        .returning();
      return this.trainingService.verifyLiveModelIntegrity(updated!);
    }

    if (input.decision === 'reject') {
      const [updated] = await this.db
        .update(modelArtifacts)
        .set({
          lifecycleStatus: 'rejected',
          approvedByUserId: actorUserId,
          approvedAt: sql`NOW()`,
          approvalRationale: input.rationale.trim()
        })
        .where(eq(modelArtifacts.id, modelRow.id))
        .returning();
      return this.trainingService.verifyLiveModelIntegrity(updated!);
    }

    const updated = await this.db.transaction(async (tx) => {
      const activeDeps = await tx
        .select()
        .from(modelDeployments)
        .where(
          and(
            eq(modelDeployments.modelArtifactId, modelRow.id),
            eq(modelDeployments.status, 'active')
          )
        );
      for (const dep of activeDeps) {
        await tx
          .update(modelDeployments)
          .set({ status: 'retired', retiredAt: sql`NOW()` })
          .where(eq(modelDeployments.id, dep.id));
        await tx.insert(modelDeploymentEvents).values({
          id: `mdevt_${crypto.randomUUID()}`,
          deploymentId: dep.id,
          workspaceId: dep.workspaceId,
          eventType: 'retired',
          actorUserId,
          fromModelArtifactId: modelRow.id,
          toModelArtifactId: null,
          rationale: input.rationale.trim(),
          detailsJson: { trigger: 'model_deprecated' }
        });
      }

      const [saved] = await tx
        .update(modelArtifacts)
        .set({
          lifecycleStatus: 'deprecated',
          approvalRationale: input.rationale.trim()
        })
        .where(eq(modelArtifacts.id, modelRow.id))
        .returning();
      return saved!;
    });

    return this.trainingService.verifyLiveModelIntegrity(updated);
  }

  private async validateDeployableModel(
    modelRow: typeof modelArtifacts.$inferSelect,
    packVersionRow: typeof taskPackVersions.$inferSelect,
    workspaceId: string | null,
    actorUserId: string
  ): Promise<TrainedModelSummary> {
    if (modelRow.artifactKind === 'builtin_adapter') {
      throw new AppError(
        422,
        'INVALID_MODEL_KIND',
        'Built-in OpenCV adapters cannot be deployed as weight-backed models'
      );
    }
    if (modelRow.qualificationStatus === 'failed_qualification') {
      throw new AppError(
        422,
        'QUALIFICATION_GATE_FAILED',
        'Model failed P38 qualification gate and cannot be deployed'
      );
    }
    if (modelRow.lifecycleStatus !== 'approved' && modelRow.lifecycleStatus !== 'deployed') {
      throw new AppError(
        409,
        'MODEL_NOT_APPROVED',
        `Model lifecycle_status '${modelRow.lifecycleStatus}' is not approved for deployment`
      );
    }

    const integrity = await this.trainingService.verifyLiveModelIntegrity(modelRow);
    if (!integrity.checksum_intact) {
      throw new AppError(
        409,
        'ARTIFACT_CHECKSUM_MISMATCH',
        'Cannot deploy model weights: live SHA-256 verification failed'
      );
    }
    if (
      integrity.signature_status === 'invalid_signature' ||
      integrity.signature_status === 'revoked_key'
    ) {
      throw new AppError(
        422,
        'INVALID_MODEL_SIGNATURE',
        `Cannot deploy model with signature status '${integrity.signature_status}'`
      );
    }
    if (this.requireSignedModelDeployments && integrity.signature_status !== 'verified_signature') {
      throw new AppError(
        422,
        'UNSIGNED_MODEL_BLOCKED',
        'Deployment policy requires a verified Ed25519 signature'
      );
    }

    const compat = checkModelPackCompatibility(
      packVersionRow.manifestJson ?? {},
      modelRow.inputSpecJson ?? {},
      modelRow.outputSpecJson ?? {}
    );
    if (!compat.compatible) {
      await this.db.insert(modelDeploymentEvents).values({
        id: `mdevt_${crypto.randomUUID()}`,
        deploymentId: null,
        workspaceId,
        eventType: 'compatibility_rejected',
        actorUserId,
        fromModelArtifactId: null,
        toModelArtifactId: modelRow.id,
        rationale: compat.errors.join('; '),
        detailsJson: {
          task_pack_version_id: packVersionRow.id,
          errors: compat.errors
        }
      });

      throw new AppError(422, 'INCOMPATIBLE_MODEL_SPEC', compat.errors.join('; '));
    }

    return integrity;
  }

  async deployModelToTaskPack(
    input: CreateModelDeploymentRequest,
    adminWorkspaceIds: Set<string>,
    actorUserId: string
  ): Promise<{ deployment: ModelDeployment; model: TrainedModelSummary }> {
    const workspaceId = input.workspace_id ?? null;
    if (workspaceId && !adminWorkspaceIds.has(workspaceId)) {
      throw new AppError(403, 'FORBIDDEN', 'Only workspace owners or admins can deploy models');
    }

    const tpRows = await this.db
      .select()
      .from(taskPackVersions)
      .where(
        and(
          eq(taskPackVersions.id, input.task_pack_version_id),
          eq(taskPackVersions.taskPackId, input.task_pack_id)
        )
      )
      .limit(1);
    const packVer = tpRows[0];
    if (!packVer) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Task Pack version not found');
    }
    if (packVer.status === 'retired') {
      throw new AppError(
        409,
        'TASK_PACK_RETIRED',
        'Cannot deploy onto a retired Task Pack version'
      );
    }

    const modRows = await this.db
      .select()
      .from(modelArtifacts)
      .where(eq(modelArtifacts.id, input.model_artifact_id))
      .limit(1);
    const modelRow = modRows[0];
    if (!modelRow) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Model artifact not found');
    }
    await this.assertModelWorkspaceAccess(modelRow, adminWorkspaceIds);

    await this.validateDeployableModel(modelRow, packVer, workspaceId, actorUserId);

    const deploymentId = `mdep_${crypto.randomUUID()}`;
    const createdDep = await this.db.transaction(async (tx) => {
      const existingActive = await tx
        .select()
        .from(modelDeployments)
        .where(
          and(
            workspaceId
              ? eq(modelDeployments.workspaceId, workspaceId)
              : isNull(modelDeployments.workspaceId),
            eq(modelDeployments.taskPackVersionId, packVer.id),
            eq(modelDeployments.status, 'active')
          )
        )
        .limit(1);
      const prior = existingActive[0] ?? null;

      if (prior) {
        await tx
          .update(modelDeployments)
          .set({ status: 'superseded', retiredAt: sql`NOW()` })
          .where(eq(modelDeployments.id, prior.id));
      }

      const [inserted] = await tx
        .insert(modelDeployments)
        .values({
          id: deploymentId,
          workspaceId,
          taskPackId: packVer.taskPackId,
          taskPackVersionId: packVer.id,
          taskPackManifestSha256: packVer.manifestSha256,
          modelArtifactId: modelRow.id,
          modelVersion: modelRow.version,
          modelSha256: modelRow.sha256,
          validatedInputSpecJson: modelRow.inputSpecJson ?? {},
          validatedOutputSpecJson: modelRow.outputSpecJson ?? {},
          compatibilityCheckJson: {
            compatible: true,
            checked_at: new Date().toISOString(),
            abstention_threshold:
              typeof input.abstention_threshold === 'number' ? input.abstention_threshold : null
          },
          status: 'active',
          previousDeploymentId: prior?.id ?? null,
          deployedByUserId: actorUserId,
          rationale: input.rationale.trim()
        })
        .returning();

      await tx
        .update(modelArtifacts)
        .set({ lifecycleStatus: 'deployed' })
        .where(eq(modelArtifacts.id, modelRow.id));

      if (prior) {
        await tx.insert(modelDeploymentEvents).values({
          id: `mdevt_${crypto.randomUUID()}`,
          deploymentId: prior.id,
          workspaceId,
          eventType: 'superseded',
          actorUserId,
          fromModelArtifactId: prior.modelArtifactId,
          toModelArtifactId: modelRow.id,
          rationale: input.rationale.trim(),
          detailsJson: { superseded_by_deployment_id: deploymentId }
        });
      }

      await tx.insert(modelDeploymentEvents).values({
        id: `mdevt_${crypto.randomUUID()}`,
        deploymentId,
        workspaceId,
        eventType: 'deployed',
        actorUserId,
        fromModelArtifactId: prior?.modelArtifactId ?? null,
        toModelArtifactId: modelRow.id,
        rationale: input.rationale.trim(),
        detailsJson: {
          task_pack_version_id: packVer.id,
          task_pack_manifest_sha256: packVer.manifestSha256,
          model_sha256: modelRow.sha256
        }
      });

      if (workspaceId) {
        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId,
          actorUserId,
          action: 'model.deployment.created',
          resourceType: 'model_deployment',
          resourceId: deploymentId,
          detailsJson: {
            task_pack_version_id: packVer.id,
            model_artifact_id: modelRow.id,
            model_sha256: modelRow.sha256
          }
        });
      }

      return inserted!;
    });

    const refreshedMod = await this.db
      .select()
      .from(modelArtifacts)
      .where(eq(modelArtifacts.id, modelRow.id))
      .limit(1);

    return {
      deployment: serializeDeployment(createdDep),
      model: await this.trainingService.verifyLiveModelIntegrity(refreshedMod[0]!)
    };
  }

  async rollbackDeployment(
    deploymentId: string,
    adminWorkspaceIds: Set<string>,
    input: RollbackDeploymentRequest,
    actorUserId: string
  ): Promise<{ deployment: ModelDeployment; rolled_back_deployment: ModelDeployment }> {
    const depRows = await this.db
      .select()
      .from(modelDeployments)
      .where(eq(modelDeployments.id, deploymentId))
      .limit(1);
    const currentDep = depRows[0];
    if (!currentDep) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Deployment not found');
    }
    if (currentDep.workspaceId && !adminWorkspaceIds.has(currentDep.workspaceId)) {
      throw new AppError(403, 'FORBIDDEN', 'Only workspace owners or admins can rollback models');
    }
    if (currentDep.status !== 'active') {
      throw new AppError(
        409,
        'DEPLOYMENT_NOT_ACTIVE',
        'Only active deployments can be rolled back'
      );
    }

    const tpRows = await this.db
      .select()
      .from(taskPackVersions)
      .where(eq(taskPackVersions.id, currentDep.taskPackVersionId))
      .limit(1);
    const packVer = tpRows[0]!;

    const targetRows = await this.db
      .select()
      .from(modelArtifacts)
      .where(eq(modelArtifacts.id, input.target_model_artifact_id))
      .limit(1);
    const targetMod = targetRows[0];
    if (!targetMod) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Target rollback model not found');
    }

    await this.validateDeployableModel(targetMod, packVer, currentDep.workspaceId, actorUserId);

    const newDepId = `mdep_${crypto.randomUUID()}`;
    const result = await this.db.transaction(async (tx) => {
      const [retiredRow] = await tx
        .update(modelDeployments)
        .set({ status: 'rolled_back', retiredAt: sql`NOW()` })
        .where(eq(modelDeployments.id, currentDep.id))
        .returning();

      const [createdRow] = await tx
        .insert(modelDeployments)
        .values({
          id: newDepId,
          workspaceId: currentDep.workspaceId,
          taskPackId: currentDep.taskPackId,
          taskPackVersionId: currentDep.taskPackVersionId,
          taskPackManifestSha256: currentDep.taskPackManifestSha256,
          modelArtifactId: targetMod.id,
          modelVersion: targetMod.version,
          modelSha256: targetMod.sha256,
          validatedInputSpecJson: targetMod.inputSpecJson ?? {},
          validatedOutputSpecJson: targetMod.outputSpecJson ?? {},
          compatibilityCheckJson: { compatible: true, rollback: true },
          status: 'active',
          previousDeploymentId: currentDep.id,
          deployedByUserId: actorUserId,
          rationale: input.rationale.trim()
        })
        .returning();

      await tx
        .update(modelArtifacts)
        .set({ lifecycleStatus: 'deployed' })
        .where(eq(modelArtifacts.id, targetMod.id));

      await tx.insert(modelDeploymentEvents).values({
        id: `mdevt_${crypto.randomUUID()}`,
        deploymentId: newDepId,
        workspaceId: currentDep.workspaceId,
        eventType: 'rolled_back',
        actorUserId,
        fromModelArtifactId: currentDep.modelArtifactId,
        toModelArtifactId: targetMod.id,
        rationale: input.rationale.trim(),
        detailsJson: {
          rolled_back_deployment_id: currentDep.id,
          target_model_sha256: targetMod.sha256
        }
      });

      return {
        deployment: serializeDeployment(createdRow!),
        rolled_back_deployment: serializeDeployment(retiredRow!)
      };
    });

    return result;
  }

  async listDeployments(workspaceIds: Set<string>): Promise<{
    deployments: ModelDeployment[];
    events: ModelDeploymentEvent[];
  }> {
    const deps = await this.db
      .select()
      .from(modelDeployments)
      .orderBy(desc(modelDeployments.deployedAt));
    const filteredDeps = deps.filter(
      (d) => d.workspaceId === null || workspaceIds.has(d.workspaceId)
    );
    const events = await this.db
      .select()
      .from(modelDeploymentEvents)
      .orderBy(desc(modelDeploymentEvents.createdAt))
      .limit(100);
    const filteredEvents = events.filter(
      (e) => e.workspaceId === null || workspaceIds.has(e.workspaceId)
    );

    return {
      deployments: filteredDeps.map(serializeDeployment),
      events: filteredEvents.map(serializeDeploymentEvent)
    };
  }

  async resolveAndVerifyActiveDeployment(
    workspaceId: string,
    taskPackVersionId: string | null
  ): Promise<{
    deploymentRow: typeof modelDeployments.$inferSelect;
    modelRow: typeof modelArtifacts.$inferSelect;
    integrity: TrainedModelSummary;
    spec: WorkerDeployedModelSpec;
  } | null> {
    if (!taskPackVersionId) return null;

    const wsDeps = await this.db
      .select()
      .from(modelDeployments)
      .where(
        and(
          eq(modelDeployments.workspaceId, workspaceId),
          eq(modelDeployments.taskPackVersionId, taskPackVersionId),
          eq(modelDeployments.status, 'active')
        )
      )
      .limit(1);
    let activeDep = wsDeps[0] ?? null;
    if (!activeDep) {
      const globalDeps = await this.db
        .select()
        .from(modelDeployments)
        .where(
          and(
            isNull(modelDeployments.workspaceId),
            eq(modelDeployments.taskPackVersionId, taskPackVersionId),
            eq(modelDeployments.status, 'active')
          )
        )
        .limit(1);
      activeDep = globalDeps[0] ?? null;
    }
    if (!activeDep) return null;

    const modRows = await this.db
      .select()
      .from(modelArtifacts)
      .where(eq(modelArtifacts.id, activeDep.modelArtifactId))
      .limit(1);
    const modelRow = modRows[0];
    if (!modelRow || !modelRow.storageKey) {
      throw new AppError(
        409,
        'ARTIFACT_CHECKSUM_MISMATCH',
        'Deployed model artifact record or storage key is missing'
      );
    }

    const integrity = await this.trainingService.verifyLiveModelIntegrity(modelRow);

    if (!integrity.checksum_intact || integrity.sha256 !== activeDep.modelSha256) {
      throw new AppError(
        409,
        'ARTIFACT_CHECKSUM_MISMATCH',
        'Deployed model artifact failed live SHA-256 verification before inference'
      );
    }
    if (
      integrity.signature_status === 'invalid_signature' ||
      integrity.signature_status === 'revoked_key'
    ) {
      throw new AppError(
        422,
        'INVALID_MODEL_SIGNATURE',
        `Deployed model signature status '${integrity.signature_status}' blocked inference`
      );
    }
    if (this.requireSignedModelDeployments && integrity.signature_status !== 'verified_signature') {
      throw new AppError(
        422,
        'UNSIGNED_MODEL_BLOCKED',
        'Runtime policy requires a verified Ed25519 signature on deployed models'
      );
    }

    return {
      deploymentRow: activeDep,
      modelRow,
      integrity,
      spec: {
        model_deployment_id: activeDep.id,
        model_artifact_id: modelRow.id,
        model_artifact_kind: modelRow.artifactKind,
        model_name: modelRow.name,
        model_version: activeDep.modelVersion,
        model_sha256: activeDep.modelSha256,
        model_signature_status: integrity.signature_status,
        framework: modelRow.framework,
        architecture: modelRow.architecture,
        abstention_threshold:
          typeof activeDep.compatibilityCheckJson?.abstention_threshold === 'number'
            ? activeDep.compatibilityCheckJson.abstention_threshold
            : null
      }
    };
  }

  async runDeployedInferenceForJob(
    jobId: string,
    workspaceIds: Set<string>,
    workerId = `deployed_runner_${crypto.randomUUID().slice(0, 8)}`
  ): Promise<{ job: AnalysisJob; result: AnalysisResult; deployment: ModelDeployment }> {
    const jobRows = await this.db
      .select()
      .from(analysisJobs)
      .where(eq(analysisJobs.id, jobId))
      .limit(1);
    const jobRow = jobRows[0];
    if (!jobRow || !workspaceIds.has(jobRow.workspaceId)) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis job not found');
    }
    if (!jobRow.taskPackVersionId) {
      throw new AppError(
        409,
        'MISSING_TASK_PACK_VERSION',
        'Job does not reference an immutable task_pack_version_id'
      );
    }

    const resolved = await this.resolveAndVerifyActiveDeployment(
      jobRow.workspaceId,
      jobRow.taskPackVersionId
    );
    if (!resolved) {
      throw new AppError(
        409,
        'NO_ACTIVE_DEPLOYMENT',
        `No active deployed model found for task_pack_version_id '${jobRow.taskPackVersionId}'`
      );
    }
    const { deploymentRow: activeDep, modelRow, integrity } = resolved;

    if (jobRow.state === 'succeeded') {
      const existingRes = await this.db
        .select()
        .from(analysisResults)
        .where(eq(analysisResults.jobId, jobRow.id))
        .limit(1);
      const resRow = existingRes[0];
      if (resRow && resRow.modelDeploymentId === activeDep.id) {
        const job = await this.jobService.getJobById(jobRow.id);
        if (job) {
          return {
            job,
            result: {
              id: resRow.id,
              job_id: resRow.jobId,
              workspace_id: resRow.workspaceId,
              project_id: resRow.projectId,
              schema_version: resRow.schemaVersion,
              status: resRow.status as AnalysisResult['status'],
              payload: resRow.payloadJson,
              quality: resRow.qualityJson,
              limitations: resRow.limitationsJson,
              execution: resRow.executionJson,
              created_at: resRow.createdAt.toISOString()
            },
            deployment: serializeDeployment(activeDep)
          };
        }
      }
    }

    const inputs = await this.db
      .select({ asset: mediaAssets })
      .from(jobInputs)
      .innerJoin(mediaAssets, eq(mediaAssets.id, jobInputs.mediaAssetId))
      .where(eq(jobInputs.jobId, jobRow.id))
      .limit(1);
    const asset = inputs[0]?.asset;
    if (!asset) {
      throw new AppError(409, 'MISSING_JOB_INPUTS', 'Analysis job has no input asset');
    }

    const claimed = await this.jobService.claimNextJob(workerId, 120, jobRow.id);
    if (!claimed) {
      throw new AppError(
        409,
        'HEAVY_RESOURCE_SLOT_BUSY',
        'Heavy compute slot is busy or analysis job is no longer queued'
      );
    }

    try {
      const weightsPath = this.mediaStorage.resolveAbsolutePath(modelRow.storageKey!);
      const imagePath = this.mediaStorage.resolveAbsolutePath(asset.storageKey);

      if (!this.runner.predictWithWeights) {
        throw new AppError(500, 'RUNNER_NOT_SUPPORTED', 'Prediction runner missing');
      }
      const pred = await this.runner.predictWithWeights(
        weightsPath,
        activeDep.modelSha256,
        imagePath
      );

      const abstentionThreshold =
        typeof activeDep.compatibilityCheckJson?.abstention_threshold === 'number'
          ? activeDep.compatibilityCheckJson.abstention_threshold
          : null;
      const modelAbstained = Boolean(pred.abstained);
      const confAbstained = abstentionThreshold !== null && pred.confidence < abstentionThreshold;
      const shouldAbstain = modelAbstained || confAbstained;
      const abstentionReasons: string[] = Array.isArray(pred.abstention_reasons)
        ? pred.abstention_reasons.map(String)
        : [];
      if (confAbstained && abstentionThreshold !== null) {
        abstentionReasons.push(
          `CONFIDENCE_BELOW_THRESHOLD: ${pred.confidence.toFixed(3)} < ${abstentionThreshold.toFixed(3)}`
        );
      }

      const archUsed = pred.architecture || modelRow.architecture || 'unknown';
      const taskType = pred.task_type || 'classification';
      const isOnnxModel = archUsed.endsWith('_onnx');
      const modelLimitation =
        archUsed === 'compact_conv_image_onnx'
          ? 'Compact 64x64 pixel-tensor ONNX CNN classification output; subject to training domain & resolution envelope.'
          : archUsed === 'pretrained_mobilenet_v3_small_onnx'
            ? 'Local MobileNetV3-Small transfer-learned ONNX classification output; subject to training domain envelope.'
            : archUsed === 'compact_grid_detector_onnx'
              ? 'Compact 128x128 grid ONNX object detector output; bounding-box detections require calibration for physical dimensions and human verification.'
              : archUsed === 'compact_unet_instance_seg_onnx'
                ? 'Compact 128x128 encoder-decoder ONNX instance-segmentation output; pixel masks require calibrated planar scale for physical area and human verification.'
                : archUsed === 'normal_patch_memory_anomaly_onnx'
                  ? 'Normal-only spatial patch memory ONNX anomaly detector; capture quality failures abstain cleanly instead of reporting product defects, and human review is required.'
                  : archUsed === 'compact_visual_regressor_onnx'
                    ? 'Compact 64x64 ONNX continuous regressor with ±2σ validation residual intervals; out-of-envelope predictions and failed captures abstain and require human review.'
                    : 'Classical engineered-feature trained model classification output.';

      const resultPayload: Record<string, unknown> = {
        summary: {
          task_type: taskType,
          predicted_label: shouldAbstain ? null : pred.predicted_label,
          confidence: pred.confidence,
          classes: pred.classes,
          architecture: archUsed,
          ...(pred.preprocessing_version
            ? { preprocessing_version: pred.preprocessing_version }
            : {}),
          ...(Array.isArray(pred.detections)
            ? { object_count: shouldAbstain ? 0 : pred.detections.length }
            : {}),
          ...(pred.segmentation && typeof pred.segmentation === 'object'
            ? {
                instance_count: shouldAbstain
                  ? 0
                  : Number((pred.segmentation as Record<string, unknown>).instance_count ?? 0)
              }
            : {}),
          ...(pred.anomaly && typeof pred.anomaly === 'object'
            ? {
                anomaly_score: (pred.anomaly as Record<string, unknown>).anomaly_score,
                is_anomalous: shouldAbstain
                  ? false
                  : Boolean((pred.anomaly as Record<string, unknown>).is_anomalous)
              }
            : {}),
          ...(pred.regression && typeof pred.regression === 'object'
            ? {
                predicted_value: shouldAbstain
                  ? null
                  : (pred.regression as Record<string, unknown>).predicted_value,
                target_unit: (pred.regression as Record<string, unknown>).target_unit
              }
            : {})
        },
        probabilities: pred.probabilities,
        abstained: shouldAbstain,
        abstention_reasons: abstentionReasons,
        ...(abstentionThreshold !== null ? { abstention_threshold: abstentionThreshold } : {}),
        ...(Array.isArray(pred.detections)
          ? { detections: shouldAbstain ? [] : pred.detections }
          : {}),
        ...(pred.segmentation && typeof pred.segmentation === 'object'
          ? {
              segmentation: pred.segmentation,
              detections: shouldAbstain
                ? []
                : ((pred.segmentation as Record<string, unknown>).instances ?? [])
            }
          : {}),
        ...(pred.anomaly && typeof pred.anomaly === 'object'
          ? {
              anomaly: shouldAbstain
                ? { ...pred.anomaly, abstained: true, is_anomalous: false }
                : pred.anomaly
            }
          : {}),
        ...(pred.regression && typeof pred.regression === 'object'
          ? {
              regression: shouldAbstain
                ? { ...pred.regression, abstained: true, predicted_value: null }
                : pred.regression
            }
          : {}),
        ...(pred.quality_vs_defect_separation &&
        typeof pred.quality_vs_defect_separation === 'object'
          ? { quality_vs_defect_separation: pred.quality_vs_defect_separation }
          : {}),
        ...(pred.model_specification && typeof pred.model_specification === 'object'
          ? { model_specification: pred.model_specification }
          : {}),
        ...(pred.overlay_png_base64 ? { overlay_png_base64: pred.overlay_png_base64 } : {})
      };

      const completed = await this.jobService.completeJob(jobRow.id, {
        worker_id: workerId,
        lease_token: claimed.lease_token,
        result: {
          schema_version: '1.0',
          status: shouldAbstain ? 'insufficient_evidence' : 'complete',
          payload: resultPayload,
          quality: {
            all_source_media_verified: classifyAssetVerification(asset) === 'verified'
          },
          limitations: [modelLimitation],
          execution: {
            worker_id: workerId,
            backend: isOnnxModel ? 'onnxruntime_cpu' : 'numpy_opencv_cpu',
            architecture: archUsed,
            ...(pred.preprocessing_version
              ? { preprocessing_version: pred.preprocessing_version }
              : {}),
            model_deployment_id: activeDep.id,
            model_artifact_id: modelRow.id,
            model_sha256: activeDep.modelSha256,
            latency_ms: pred.latency_ms
          }
        },
        model_provenance: {
          model_deployment_id: activeDep.id,
          model_artifact_id: modelRow.id,
          model_artifact_kind: modelRow.artifactKind,
          model_name: modelRow.name,
          model_version: activeDep.modelVersion,
          model_sha256: activeDep.modelSha256,
          model_signature_status: integrity.signature_status
        }
      });

      return {
        ...completed,
        deployment: serializeDeployment(activeDep)
      };
    } catch (err) {
      await this.jobService
        .failJob(jobRow.id, {
          workerId,
          leaseToken: claimed.lease_token,
          errorCode: err instanceof AppError ? err.code : 'DEPLOYED_INFERENCE_FAILED',
          errorMessage: err instanceof Error ? err.message : 'Deployed model inference failed',
          retryable: false
        })
        .catch(() => undefined);
      throw err;
    }
  }

  async getResultLineage(
    resultId: string,
    workspaceIds: Set<string>
  ): Promise<EndToEndLineageResponse> {
    const bundle = await buildResultProvenance(this.db, this.mediaStorage, resultId, false);
    if (!workspaceIds.has(bundle.resultRow.workspaceId)) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis result not found');
    }

    const rRow = bundle.resultRow;
    const jRow = bundle.jobRow;

    let deployment: ModelDeployment | null = null;
    if (rRow.modelDeploymentId) {
      const deps = await this.db
        .select()
        .from(modelDeployments)
        .where(eq(modelDeployments.id, rRow.modelDeploymentId))
        .limit(1);
      if (deps[0]) deployment = serializeDeployment(deps[0]);
    }

    let model: TrainedModelSummary | null = null;
    let trainingRun: EndToEndLineageResponse['training_run'] = null;
    let datasetVersion: TrainingDatasetVersion | null = null;
    let evaluations: EndToEndLineageResponse['evaluations'] = [];

    if (rRow.modelArtifactId) {
      const mods = await this.db
        .select()
        .from(modelArtifacts)
        .where(eq(modelArtifacts.id, rRow.modelArtifactId))
        .limit(1);
      if (mods[0]) {
        const modDetail = await this.trainingService.getTrainedModelDetail(
          mods[0].id,
          workspaceIds
        );
        model = modDetail.model;
        trainingRun = modDetail.training_run;
        evaluations = modDetail.evaluations;

        if (mods[0].datasetVersionId) {
          const dvers = await this.db
            .select()
            .from(trainingDatasetVersions)
            .where(eq(trainingDatasetVersions.id, mods[0].datasetVersionId))
            .limit(1);
          const dv = dvers[0];
          if (dv) {
            const comps = await this.db
              .select()
              .from(datasetComplianceStatus)
              .where(eq(datasetComplianceStatus.datasetVersionId, dv.id))
              .limit(1);
            const cs = comps[0];
            datasetVersion = {
              id: dv.id,
              dataset_id: dv.datasetId,
              workspace_id: dv.workspaceId,
              version: dv.version,
              status: dv.status as TrainingDatasetVersion['status'],
              split_config: {
                train_ratio: 0.7,
                val_ratio: 0.15,
                test_ratio: 0.15,
                seed: 42,
                near_duplicate_hamming_threshold: 8,
                require_verified_annotation: true,
                ...(dv.splitConfigJson as Record<string, unknown>)
              },
              class_distribution: dv.classDistributionJson ?? {},
              quality_distribution: dv.qualityDistributionJson ?? {},
              leakage_audit: dv.leakageAuditJson ?? {},
              snapshot_sha256: dv.snapshotSha256,
              published_by_user_id: dv.publishedByUserId,
              published_at: dv.publishedAt ? dv.publishedAt.toISOString() : null,
              created_at: dv.createdAt.toISOString(),
              compliance_status: cs
                ? {
                    dataset_version_id: cs.datasetVersionId,
                    workspace_id: cs.workspaceId,
                    compliance_state: cs.complianceState as
                      | 'clean'
                      | 'withdrawal_affected'
                      | 'retraining_recommended'
                      | 'superseded',
                    withdrawn_asset_count: cs.withdrawnAssetCount,
                    last_event_at: cs.lastEventAt ? cs.lastEventAt.toISOString() : null,
                    updated_at: cs.updatedAt.toISOString()
                  }
                : null
            };
          }
        }
      }
    }

    return {
      result: {
        id: rRow.id,
        job_id: rRow.jobId,
        status: rRow.status,
        payload: rRow.payloadJson ?? {},
        created_at: rRow.createdAt.toISOString()
      },
      task_pack: {
        task_pack_id: jRow.taskPackId,
        task_pack_version: jRow.taskPackVersion,
        task_pack_version_id: rRow.taskPackVersionId ?? jRow.taskPackVersionId ?? null,
        task_pack_manifest_sha256: rRow.taskPackManifestSha256 ?? jRow.manifestSha256 ?? null
      },
      deployment,
      model,
      historical_model_snapshot: rRow.modelArtifactId
        ? {
            model_deployment_id: rRow.modelDeploymentId ?? null,
            model_artifact_id: rRow.modelArtifactId,
            model_artifact_kind: (rRow.modelArtifactKind as ArtifactKind | null) ?? null,
            model_name: rRow.modelName ?? null,
            model_version: rRow.modelVersion ?? null,
            model_sha256: rRow.modelSha256 ?? null,
            model_signature_status:
              (rRow.modelSignatureStatus as SignatureVerificationStatus | null) ?? null
          }
        : null,
      training_run: trainingRun,
      dataset_version: datasetVersion,
      evaluations,
      source_media: bundle.manifest.source_media.map((m) => ({
        asset_id: m.media_asset_id,
        original_filename: m.original_filename,
        sha256: m.recorded_sha256,
        integrity_status: m.integrity_status,
        quality_assessment_id: m.quality_assessment?.id ?? null,
        restoration_run_id: m.restoration_run?.id ?? null
      })),
      provenance_sha256: bundle.manifest.provenance_sha256
    };
  }
}
