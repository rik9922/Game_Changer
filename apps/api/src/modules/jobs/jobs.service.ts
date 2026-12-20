import crypto from 'node:crypto';
import type {
  AnalysisJob,
  AnalysisResult,
  CreateAnalysisJobRequest,
  JobEvent,
  JobInputManifestItem,
  JobState,
  ReclaimJobsResponse,
  WorkerClaimedJob,
  WorkerCompleteJobRequest,
  WorkerHeartbeatResponse
} from '@camera-intel/api-contracts';
import { and, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import { getPgErrorCode } from '../../db/pg-errors.js';
import {
  analysisJobs,
  analysisResults,
  auditEvents,
  calibrationProfiles,
  captureSessions,
  jobEvents,
  jobInputs,
  mediaAssets
} from '../../db/schema.js';
import {
  assessCalibrationProfileDrift,
  extractNormalizedImageSize
} from '../calibration/calibration.math.js';
import type { TransferEventHub } from '../devices/transfer-events.js';
import type { MediaLifecycleService } from '../media/media-lifecycle.service.js';
import type { QualityService } from '../quality/quality.service.js';
import type { ResourceSlotsService } from '../runtime/resource-slots.service.js';
import type { TaskPackService } from '../task-packs/task-packs.service.js';
import {
  ACTIVE_JOB_STATES,
  assertValidJobTransition,
  computeRetryBackoffMs
} from './jobs.state-machine.js';

export interface JobOrchestrationOptions {
  maxActivePerWorkspace?: number;
  maxActiveTotal?: number;
  retryBaseDelayMs?: number;
}

type DbExecutor = Pick<AppDb, 'select' | 'insert' | 'update' | 'execute'>;

function serializeJob(
  row: typeof analysisJobs.$inferSelect,
  resultId: string | null = null
): AnalysisJob {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    task_pack_id: row.taskPackId,
    task_pack_version: row.taskPackVersion,
    task_pack_version_id: row.taskPackVersionId,
    manifest_sha256: row.manifestSha256,
    requested_by: row.requestedBy,
    idempotency_key: row.idempotencyKey,
    state: row.state as JobState,
    priority: row.priority,
    parameters: row.parametersJson,
    input_manifest: row.inputManifestJson as unknown as JobInputManifestItem[],
    progress: {
      stage: row.progressStage,
      percent: row.progressPercent
    },
    worker_id: row.workerId,
    attempt: row.attempt,
    max_attempts: row.maxAttempts,
    timeout_seconds: row.timeoutSeconds,
    error_code: row.errorCode,
    error_message: row.errorMessage,
    result_id: resultId,
    cancel_requested_at: row.cancelRequestedAt ? row.cancelRequestedAt.toISOString() : null,
    next_run_at: row.nextRunAt.toISOString(),
    created_at: row.createdAt.toISOString(),
    started_at: row.startedAt ? row.startedAt.toISOString() : null,
    finished_at: row.finishedAt ? row.finishedAt.toISOString() : null
  };
}

function serializeJobEvent(row: typeof jobEvents.$inferSelect): JobEvent {
  return {
    id: row.id,
    job_id: row.jobId,
    sequence: row.sequence,
    event_type: row.eventType,
    progress_stage: row.progressStage,
    progress_percent: row.progressPercent,
    message_code: row.messageCode,
    details: row.detailsJson,
    created_at: row.createdAt.toISOString()
  };
}

export function serializeAnalysisResult(row: typeof analysisResults.$inferSelect): AnalysisResult {
  return {
    id: row.id,
    job_id: row.jobId,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    schema_version: row.schemaVersion,
    status: row.status as AnalysisResult['status'],
    payload: row.payloadJson,
    quality: row.qualityJson,
    limitations: row.limitationsJson,
    execution: row.executionJson,
    created_at: row.createdAt.toISOString()
  };
}

async function appendJobEvent(
  tx: DbExecutor,
  jobId: string,
  eventType: string,
  messageCode: string,
  opts?: {
    progressStage?: string | null;
    progressPercent?: number | null;
    details?: Record<string, unknown>;
    createdAt?: Date;
  }
): Promise<JobEvent> {
  const maxRes = await tx.execute<{ max_seq: number }>(
    sql`SELECT COALESCE(MAX(sequence), 0)::int AS max_seq FROM job_events WHERE job_id = ${jobId}`
  );
  const nextSeq = Number(maxRes.rows[0]?.max_seq ?? 0) + 1;
  const now = opts?.createdAt ?? new Date();
  const [inserted] = await tx
    .insert(jobEvents)
    .values({
      id: `jevt_${crypto.randomUUID()}`,
      jobId,
      sequence: nextSeq,
      eventType,
      progressStage: opts?.progressStage ?? null,
      progressPercent: opts?.progressPercent ?? null,
      messageCode,
      detailsJson: opts?.details ?? {},
      createdAt: now
    })
    .returning();
  return serializeJobEvent(inserted!);
}

async function getResultIdMap(db: DbExecutor, jobIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (jobIds.length === 0) return map;
  const rows = await db
    .select({ id: analysisResults.id, jobId: analysisResults.jobId })
    .from(analysisResults)
    .where(inArray(analysisResults.jobId, jobIds));
  for (const row of rows) {
    map.set(row.jobId, row.id);
  }
  return map;
}

export class JobOrchestrationService {
  private readonly maxActivePerWorkspace: number;
  private readonly maxActiveTotal: number;
  private readonly retryBaseDelayMs: number;

  constructor(
    private readonly db: AppDb,
    private readonly transferHub?: TransferEventHub,
    opts?: JobOrchestrationOptions,
    private readonly taskPackService?: TaskPackService,
    private readonly resourceSlots?: ResourceSlotsService,
    private readonly mediaLifecycle?: MediaLifecycleService,
    private readonly qualityService?: QualityService
  ) {
    this.maxActivePerWorkspace = opts?.maxActivePerWorkspace ?? 50;
    this.maxActiveTotal = opts?.maxActiveTotal ?? 100;
    this.retryBaseDelayMs = opts?.retryBaseDelayMs ?? 2000;
  }

  async getJobById(jobId: string): Promise<AnalysisJob | null> {
    const rows = await this.db
      .select()
      .from(analysisJobs)
      .where(eq(analysisJobs.id, jobId))
      .limit(1);
    const job = rows[0];
    if (!job) return null;
    const resMap = await getResultIdMap(this.db, [job.id]);
    return serializeJob(job, resMap.get(job.id) ?? null);
  }

  async listProjectJobs(projectId: string, limit = 50): Promise<AnalysisJob[]> {
    const rows = await this.db
      .select()
      .from(analysisJobs)
      .where(eq(analysisJobs.projectId, projectId))
      .orderBy(desc(analysisJobs.createdAt))
      .limit(limit);
    const resMap = await getResultIdMap(
      this.db,
      rows.map((r) => r.id)
    );
    return rows.map((row) => serializeJob(row, resMap.get(row.id) ?? null));
  }

  async listJobEvents(jobId: string): Promise<JobEvent[]> {
    const rows = await this.db
      .select()
      .from(jobEvents)
      .where(eq(jobEvents.jobId, jobId))
      .orderBy(jobEvents.sequence);
    return rows.map(serializeJobEvent);
  }

  async createJob(input: {
    workspaceId: string;
    projectId: string;
    requestedBy: string;
    body: CreateAnalysisJobRequest;
  }): Promise<{ job: AnalysisJob; deduplicated: boolean }> {
    const uniqueAssetIds = Array.from(new Set(input.body.input_asset_ids));
    const idempotencyKey = input.body.client_request_id?.trim() || null;

    if (idempotencyKey) {
      const existing = await this.db
        .select()
        .from(analysisJobs)
        .where(
          and(
            eq(analysisJobs.projectId, input.projectId),
            eq(analysisJobs.idempotencyKey, idempotencyKey)
          )
        )
        .limit(1);
      if (existing[0]) {
        const resMap = await getResultIdMap(this.db, [existing[0].id]);
        return {
          job: serializeJob(existing[0], resMap.get(existing[0].id) ?? null),
          deduplicated: true
        };
      }
    }

    // Check active queue bounds before inserting
    const activeStatesSql = sql.join(
      ACTIVE_JOB_STATES.map((s) => sql`${s}`),
      sql`, `
    );
    const countsRes = await this.db.execute<{ ws_active: number; total_active: number }>(sql`
      SELECT
        COUNT(*) FILTER (WHERE workspace_id = ${input.workspaceId} AND state IN (${activeStatesSql}))::int AS ws_active,
        COUNT(*) FILTER (WHERE state IN (${activeStatesSql}))::int AS total_active
      FROM analysis_jobs
    `);
    const counts = countsRes.rows[0];
    if ((counts?.ws_active ?? 0) >= this.maxActivePerWorkspace) {
      throw new AppError(
        429,
        'QUEUE_FULL',
        `Workspace active job queue limit (${this.maxActivePerWorkspace}) reached`
      );
    }
    if ((counts?.total_active ?? 0) >= this.maxActiveTotal) {
      throw new AppError(
        429,
        'QUEUE_FULL',
        `Local node active job queue limit (${this.maxActiveTotal}) reached`
      );
    }

    // Verify all referenced input assets belong to this project & workspace and pass verification gate
    const assetRows = await this.db
      .select()
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.projectId, input.projectId),
          eq(mediaAssets.workspaceId, input.workspaceId),
          inArray(mediaAssets.id, uniqueAssetIds)
        )
      );

    if (assetRows.length !== uniqueAssetIds.length) {
      throw new AppError(
        400,
        'ASSET_NOT_AVAILABLE',
        'One or more input_asset_ids are missing, deleted, or outside this project'
      );
    }

    for (const asset of assetRows) {
      if (this.mediaLifecycle) {
        this.mediaLifecycle.requireVerifiedMediaAsset(asset);
      } else if (asset.state !== 'ready') {
        throw new AppError(
          409,
          'ASSET_NOT_READY',
          'One or more input_asset_ids are not ready for analysis'
        );
      }
    }

    const paramCalObj =
      input.body.parameters?.calibration &&
      typeof input.body.parameters.calibration === 'object' &&
      !Array.isArray(input.body.parameters.calibration)
        ? (input.body.parameters.calibration as Record<string, unknown>)
        : null;
    const requestedCalibrationProfileId =
      input.body.calibration_profile_id?.trim() ||
      (typeof input.body.parameters?.calibration_profile_id === 'string'
        ? input.body.parameters.calibration_profile_id.trim()
        : '') ||
      (typeof paramCalObj?.calibration_profile_id === 'string'
        ? paramCalObj.calibration_profile_id.trim()
        : '') ||
      null;

    if (
      this.qualityService &&
      requestedCalibrationProfileId &&
      (input.body.input_derivative_id || input.body.restoration_run_id)
    ) {
      await this.qualityService.assertQuantitativeMeasurementAllowed(this.db, {
        derivativeId: input.body.input_derivative_id,
        restorationRunId: input.body.restoration_run_id
      });
    }

    const {
      calibration: _strippedCalibration,
      calibration_profile_id: _strippedProfileId,
      ...sanitizedBaseParameters
    } = input.body.parameters ?? {};
    const effectiveParameters: Record<string, unknown> = { ...sanitizedBaseParameters };
    if (requestedCalibrationProfileId) {
      const calRows = await this.db
        .select()
        .from(calibrationProfiles)
        .where(
          and(
            eq(calibrationProfiles.id, requestedCalibrationProfileId),
            eq(calibrationProfiles.workspaceId, input.workspaceId)
          )
        )
        .limit(1);
      const calRow = calRows[0];
      if (!calRow) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Calibration profile not found in workspace');
      }
      const isExpired = calRow.validUntil !== null && calRow.validUntil.getTime() <= Date.now();
      if (calRow.status !== 'active' || isExpired) {
        throw new AppError(
          409,
          'CALIBRATION_NOT_ACTIVE',
          isExpired ? 'Calibration profile is expired' : 'Calibration profile must be active'
        );
      }

      if (calRow.deviceId) {
        const sessionIds = Array.from(
          new Set(
            assetRows
              .map((a) => a.captureSessionId)
              .filter((sid): sid is string => typeof sid === 'string' && sid.length > 0)
          )
        );
        if (sessionIds.length > 0) {
          const sessions = await this.db
            .select({ id: captureSessions.id, deviceId: captureSessions.deviceId })
            .from(captureSessions)
            .where(inArray(captureSessions.id, sessionIds));
          const mismatched = sessions.find(
            (s) => s.deviceId !== null && s.deviceId !== calRow.deviceId
          );
          if (mismatched) {
            throw new AppError(
              422,
              'INVALID_CALIBRATION',
              `Calibration profile '${calRow.id}' targets device '${calRow.deviceId}', mismatching asset device '${mismatched.deviceId}'`
            );
          }
        }
      }

      let profileImageSize: { width: number; height: number } | null = null;
      try {
        profileImageSize = extractNormalizedImageSize(calRow.parametersJson);
      } catch {
        profileImageSize = null;
      }
      if (profileImageSize) {
        const badAsset = assetRows.find(
          (a) =>
            a.width !== null &&
            a.height !== null &&
            (a.width !== profileImageSize.width || a.height !== profileImageSize.height)
        );
        if (badAsset) {
          throw new AppError(
            422,
            'INVALID_CALIBRATION',
            `Calibration profile '${calRow.id}' expects ${profileImageSize.width}x${profileImageSize.height}, mismatching asset '${badAsset.id}' (${badAsset.width}x${badAsset.height})`
          );
        }
      }

      effectiveParameters.calibration = {
        calibration_profile_id: calRow.id,
        calibration_version: calRow.version,
        method: calRow.method,
        device_id: calRow.deviceId,
        camera_model: calRow.cameraModel,
        camera_mode: calRow.cameraMode,
        reference_target: calRow.referenceTargetJson,
        calibration_verified_server: true,
        drift_assessment: assessCalibrationProfileDrift(calRow),
        ...calRow.parametersJson,
        uncertainty: calRow.uncertaintyJson
      };
    } else if (paramCalObj?.out_of_plane === true) {
      effectiveParameters.calibration = {
        out_of_plane: true,
        calibration_verified_server: false
      };
    }

    const assetById = new Map(assetRows.map((a) => [a.id, a]));
    const manifest: JobInputManifestItem[] = uniqueAssetIds.map((assetId) => {
      const asset = assetById.get(assetId)!;
      return {
        asset_id: asset.id,
        sha256: asset.sha256,
        mime_type: asset.mimeType,
        byte_size: asset.byteSize,
        ...(input.body.input_derivative_id !== undefined
          ? { input_derivative_id: input.body.input_derivative_id }
          : {}),
        ...(input.body.restoration_run_id !== undefined
          ? { restoration_run_id: input.body.restoration_run_id }
          : {}),
        ...(input.body.quality_assessment_id !== undefined
          ? { quality_assessment_id: input.body.quality_assessment_id }
          : {})
      };
    });

    const requestedTimeout = input.body.timeout_seconds ?? 300;
    const resolvedPack = this.taskPackService
      ? await this.taskPackService.resolveForJobSubmission({
          taskPackId: input.body.task_pack_id.trim(),
          taskPackVersion: input.body.task_pack_version.trim(),
          inputMimeTypes: manifest.map((item) => item.mime_type),
          parameters: effectiveParameters,
          requestedTimeoutSeconds: requestedTimeout
        })
      : null;

    const rawSampleMeta = input.body.sample_metadata;
    const normalizedSampleMetadata =
      rawSampleMeta && typeof rawSampleMeta === 'object' && !Array.isArray(rawSampleMeta)
        ? {
            ...(typeof rawSampleMeta.sample_id === 'string' && rawSampleMeta.sample_id.trim()
              ? { sample_id: rawSampleMeta.sample_id.trim() }
              : {}),
            ...(typeof rawSampleMeta.batch_id === 'string' && rawSampleMeta.batch_id.trim()
              ? { batch_id: rawSampleMeta.batch_id.trim() }
              : {}),
            ...(typeof rawSampleMeta.material_name === 'string' &&
            rawSampleMeta.material_name.trim()
              ? { material_name: rawSampleMeta.material_name.trim() }
              : {}),
            ...(typeof rawSampleMeta.operating_notes === 'string' &&
            rawSampleMeta.operating_notes.trim()
              ? { operating_notes: rawSampleMeta.operating_notes.trim() }
              : {})
          }
        : null;

    const storedParameters =
      normalizedSampleMetadata && Object.keys(normalizedSampleMetadata).length > 0
        ? { ...effectiveParameters, sample_metadata: normalizedSampleMetadata }
        : effectiveParameters;

    const jobId = `job_${crypto.randomUUID()}`;
    const now = new Date();

    try {
      const created = await this.db.transaction(async (tx) => {
        // Serialize active-queue admission checks across concurrent createJob/retryJob calls.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('analysis_jobs_queue:global'))`);

        const countsRes = await tx.execute<{ ws_active: number; total_active: number }>(sql`
          SELECT
            COUNT(*) FILTER (WHERE workspace_id = ${input.workspaceId} AND state IN (${activeStatesSql}))::int AS ws_active,
            COUNT(*) FILTER (WHERE state IN (${activeStatesSql}))::int AS total_active
          FROM analysis_jobs
        `);
        const counts = countsRes.rows[0];
        if ((counts?.ws_active ?? 0) >= this.maxActivePerWorkspace) {
          throw new AppError(
            429,
            'QUEUE_FULL',
            `Workspace active job queue limit (${this.maxActivePerWorkspace}) reached`
          );
        }
        if ((counts?.total_active ?? 0) >= this.maxActiveTotal) {
          throw new AppError(
            429,
            'QUEUE_FULL',
            `Local node active job queue limit (${this.maxActiveTotal}) reached`
          );
        }

        const [inserted] = await tx
          .insert(analysisJobs)
          .values({
            id: jobId,
            workspaceId: input.workspaceId,
            projectId: input.projectId,
            taskPackId: input.body.task_pack_id.trim(),
            taskPackVersion: input.body.task_pack_version.trim(),
            taskPackVersionId: resolvedPack?.taskPackVersionId ?? null,
            manifestSha256: resolvedPack?.manifestSha256 ?? null,
            requestedBy: input.requestedBy,
            idempotencyKey,
            state: 'queued',
            priority: input.body.priority ?? 0,
            parametersJson: storedParameters,
            inputManifestJson: manifest as unknown as Array<Record<string, unknown>>,
            progressStage: 'queued',
            progressPercent: 0,
            nextRunAt: now,
            timeoutSeconds: resolvedPack?.effectiveTimeoutSeconds ?? requestedTimeout,
            attempt: 0,
            maxAttempts: input.body.max_attempts ?? 3,
            createdAt: now
          })
          .returning();

        for (let i = 0; i < uniqueAssetIds.length; i += 1) {
          await tx.insert(jobInputs).values({
            jobId,
            mediaAssetId: uniqueAssetIds[i]!,
            role: 'primary',
            inputOrder: i,
            inputDerivativeId: i === 0 ? (input.body.input_derivative_id ?? null) : null,
            restorationRunId: i === 0 ? (input.body.restoration_run_id ?? null) : null,
            qualityAssessmentId: i === 0 ? (input.body.quality_assessment_id ?? null) : null
          });
        }

        await appendJobEvent(tx, jobId, 'job.queued', 'JOB_QUEUED', {
          progressStage: 'queued',
          progressPercent: 0,
          details: {
            task_pack_id: inserted!.taskPackId,
            task_pack_version: inserted!.taskPackVersion,
            asset_count: uniqueAssetIds.length
          },
          createdAt: now
        });

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: input.workspaceId,
          actorUserId: input.requestedBy,
          action: 'analysis.job.created',
          resourceType: 'analysis_job',
          resourceId: jobId,
          detailsJson: {
            project_id: input.projectId,
            task_pack_id: inserted!.taskPackId,
            task_pack_version: inserted!.taskPackVersion
          }
        });

        return inserted!;
      });

      const serialized = serializeJob(created, null);
      this.transferHub?.publish(input.workspaceId, 'job.queued', jobId, {
        project_id: input.projectId,
        task_pack_id: serialized.task_pack_id,
        state: 'queued'
      });

      return { job: serialized, deduplicated: false };
    } catch (err) {
      // Handle concurrent idempotency race safely (unwraps DrizzleQueryError.cause.code)
      if (getPgErrorCode(err) === '23505' && idempotencyKey) {
        const existing = await this.db
          .select()
          .from(analysisJobs)
          .where(
            and(
              eq(analysisJobs.projectId, input.projectId),
              eq(analysisJobs.idempotencyKey, idempotencyKey)
            )
          )
          .limit(1);
        if (existing[0]) {
          const resMap = await getResultIdMap(this.db, [existing[0].id]);
          return {
            job: serializeJob(existing[0], resMap.get(existing[0].id) ?? null),
            deduplicated: true
          };
        }
      }
      throw err;
    }
  }

  async reclaimExpiredAndPromoteDue(explicitNow?: Date): Promise<ReclaimJobsResponse> {
    const usePgNow = explicitNow === undefined;
    const now = explicitNow ?? new Date();
    const publishedFailures: Array<{ workspaceId: string; jobId: string; errorCode: string }> = [];
    const publishedQueues: Array<{ workspaceId: string; jobId: string; projectId: string }> = [];

    const summary = await this.db.transaction(async (tx) => {
      if (this.resourceSlots && usePgNow) {
        await this.resourceSlots.reclaimExpiredSlots(tx);
      }

      // 1. Promote due retry_wait jobs back to queued
      const dueRetries = usePgNow
        ? await tx
            .select()
            .from(analysisJobs)
            .where(
              and(eq(analysisJobs.state, 'retry_wait'), sql`${analysisJobs.nextRunAt} <= NOW()`)
            )
        : await tx
            .select()
            .from(analysisJobs)
            .where(and(eq(analysisJobs.state, 'retry_wait'), lte(analysisJobs.nextRunAt, now)));

      let promotedCount = 0;
      for (const job of dueRetries) {
        assertValidJobTransition('retry_wait', 'queued');
        await tx
          .update(analysisJobs)
          .set({
            state: 'queued',
            progressStage: 'queued',
            progressPercent: 0
          })
          .where(and(eq(analysisJobs.id, job.id), eq(analysisJobs.state, 'retry_wait')));

        await appendJobEvent(tx, job.id, 'job.queued', 'RETRY_DUE', {
          progressStage: 'queued',
          progressPercent: 0,
          details: { attempt: job.attempt, max_attempts: job.maxAttempts },
          createdAt: now
        });

        publishedQueues.push({
          workspaceId: job.workspaceId,
          jobId: job.id,
          projectId: job.projectId
        });
        promotedCount += 1;
      }

      // 2. Reclaim expired leases or timed-out running jobs safely using SKIP LOCKED
      interface RawExpiredJobRow extends Record<string, unknown> {
        id: string;
        workspace_id: string;
        requested_by: string;
        state: string;
        progress_percent: number;
        started_at: Date | string | null;
        timeout_seconds: number;
        attempt: number;
        max_attempts: number;
      }

      const expiredRes = usePgNow
        ? await tx.execute<RawExpiredJobRow>(sql`
            SELECT id, workspace_id, requested_by, state, progress_percent, started_at, timeout_seconds, attempt, max_attempts
            FROM analysis_jobs
            WHERE state IN ('leased', 'running')
              AND (
                lease_expires_at <= NOW()
                OR (
                  started_at IS NOT NULL
                  AND started_at + (timeout_seconds * INTERVAL '1 second') <= NOW()
                )
              )
            FOR UPDATE SKIP LOCKED
          `)
        : await tx.execute<RawExpiredJobRow>(sql`
            SELECT id, workspace_id, requested_by, state, progress_percent, started_at, timeout_seconds, attempt, max_attempts
            FROM analysis_jobs
            WHERE state IN ('leased', 'running')
              AND (
                lease_expires_at <= ${now}
                OR (
                  started_at IS NOT NULL
                  AND started_at + (timeout_seconds * INTERVAL '1 second') <= ${now}
                )
              )
            FOR UPDATE SKIP LOCKED
          `);

      let reclaimedToRetryCount = 0;
      let timedOutFailedCount = 0;

      for (const rawRow of expiredRes.rows) {
        if (this.resourceSlots) {
          await this.resourceSlots.releaseSlot(tx, { ownerJobId: rawRow.id });
        }
        const currentState = rawRow.state as JobState;
        const startedAt = rawRow.started_at ? new Date(rawRow.started_at) : null;
        const timeoutSeconds = Number(rawRow.timeout_seconds);
        const isTimedOut =
          startedAt !== null && startedAt.getTime() + timeoutSeconds * 1000 <= now.getTime();
        const reasonCode = isTimedOut ? 'JOB_TIMEOUT' : 'LEASE_EXPIRED';
        const reasonMessage = isTimedOut
          ? `Job exceeded timeout_seconds (${timeoutSeconds}s)`
          : 'Worker lease expired before heartbeat or completion';

        const attempt = Number(rawRow.attempt);
        const maxAttempts = Number(rawRow.max_attempts);

        if (attempt < maxAttempts) {
          assertValidJobTransition(currentState, 'retry_wait');
          const backoffMs = computeRetryBackoffMs(attempt, this.retryBaseDelayMs);
          const nextRunAt = new Date(now.getTime() + backoffMs);

          await tx
            .update(analysisJobs)
            .set({
              state: 'retry_wait',
              workerId: null,
              leaseToken: null,
              leaseExpiresAt: null,
              heartbeatAt: null,
              nextRunAt,
              errorCode: reasonCode,
              errorMessage: reasonMessage,
              progressStage: 'retry_wait'
            })
            .where(eq(analysisJobs.id, rawRow.id));

          await appendJobEvent(tx, rawRow.id, 'job.lease_reclaimed', reasonCode, {
            progressStage: 'retry_wait',
            progressPercent: Number(rawRow.progress_percent),
            details: {
              attempt,
              max_attempts: maxAttempts,
              next_run_at: nextRunAt.toISOString()
            },
            createdAt: now
          });

          reclaimedToRetryCount += 1;
        } else {
          assertValidJobTransition(currentState, 'failed');
          await tx
            .update(analysisJobs)
            .set({
              state: 'failed',
              workerId: null,
              leaseToken: null,
              leaseExpiresAt: null,
              heartbeatAt: null,
              finishedAt: now,
              errorCode: reasonCode,
              errorMessage: reasonMessage,
              progressStage: 'failed'
            })
            .where(eq(analysisJobs.id, rawRow.id));

          await appendJobEvent(tx, rawRow.id, 'job.failed', reasonCode, {
            progressStage: 'failed',
            progressPercent: Number(rawRow.progress_percent),
            details: { attempt, max_attempts: maxAttempts },
            createdAt: now
          });

          await tx.insert(auditEvents).values({
            id: `aud_${crypto.randomUUID()}`,
            workspaceId: rawRow.workspace_id,
            actorUserId: rawRow.requested_by,
            action: 'analysis.job.failed',
            resourceType: 'analysis_job',
            resourceId: rawRow.id,
            detailsJson: { error_code: reasonCode, attempt }
          });

          publishedFailures.push({
            workspaceId: rawRow.workspace_id,
            jobId: rawRow.id,
            errorCode: reasonCode
          });
          timedOutFailedCount += 1;
        }
      }

      return {
        promoted_count: promotedCount,
        reclaimed_to_retry_count: reclaimedToRetryCount,
        timed_out_failed_count: timedOutFailedCount
      };
    });

    for (const q of publishedQueues) {
      this.transferHub?.publish(q.workspaceId, 'job.queued', q.jobId, {
        project_id: q.projectId,
        state: 'queued'
      });
    }
    for (const f of publishedFailures) {
      this.transferHub?.publish(f.workspaceId, 'job.failed', f.jobId, {
        error_code: f.errorCode
      });
    }

    return summary;
  }

  async claimNextJob(
    workerId: string,
    leaseSeconds = 60,
    targetJobId?: string
  ): Promise<WorkerClaimedJob | null> {
    await this.reclaimExpiredAndPromoteDue();
    // Avoid acquiring heavy_compute_slot_0 on empty queue polls so on-demand local training isn't falsely blocked
    if (!targetJobId) {
      const anyReady = await this.db.execute<{ id: string }>(sql`
        SELECT 1 AS id FROM analysis_jobs
        WHERE state = 'queued' AND next_run_at <= NOW()
        LIMIT 1
      `);
      if (anyReady.rows.length === 0) {
        return null;
      }
    }
    const safeLeaseSeconds = Math.max(1, Math.floor(leaseSeconds));
    const leaseToken = `lease_${crypto.randomUUID()}`;

    const claimed = await this.db.transaction(async (tx) => {
      // Canonical lock order: acquire runtime_resource_slots BEFORE selecting/locking analysis_jobs
      const probeJobKey = `job_probe_${crypto.randomUUID()}`;
      const acquiredSlot = this.resourceSlots
        ? await this.resourceSlots.acquireSlot(tx, {
            slotClass: 'heavy_compute',
            ownerJobId: probeJobKey,
            ownerJobKind: 'analysis_job',
            workerId,
            leaseToken,
            leaseSeconds: safeLeaseSeconds
          })
        : null;

      if (this.resourceSlots && !acquiredSlot) {
        return null;
      }

      const candidate = targetJobId
        ? await tx.execute<{ id: string }>(sql`
            SELECT id FROM analysis_jobs
            WHERE id = ${targetJobId} AND state = 'queued' AND next_run_at <= NOW()
            FOR UPDATE SKIP LOCKED
            LIMIT 1
          `)
        : await tx.execute<{ id: string }>(sql`
            SELECT id FROM analysis_jobs
            WHERE state = 'queued' AND next_run_at <= NOW()
            ORDER BY
              (priority + LEAST(10, FLOOR(EXTRACT(EPOCH FROM (NOW() - created_at)) / 60))) DESC,
              created_at ASC
            FOR UPDATE SKIP LOCKED
            LIMIT 1
          `);
      const targetId = candidate.rows[0]?.id;
      if (!targetId) {
        if (this.resourceSlots && acquiredSlot) {
          await this.resourceSlots.releaseSlot(tx, {
            ownerJobId: probeJobKey,
            workerId,
            leaseToken
          });
        }
        return null;
      }

      if (this.resourceSlots && acquiredSlot) {
        await tx.execute(sql`
          UPDATE runtime_resource_slots
          SET owner_job_id = ${targetId}
          WHERE slot_key = ${acquiredSlot.slotKey}
            AND lease_token = ${leaseToken}
        `);
      }

      assertValidJobTransition('queued', 'leased');
      const [updated] = await tx
        .update(analysisJobs)
        .set({
          state: 'leased',
          workerId,
          leaseToken,
          leaseExpiresAt: sql`NOW() + (${safeLeaseSeconds} * INTERVAL '1 second')`,
          heartbeatAt: sql`NOW()`,
          attempt: sql`${analysisJobs.attempt} + 1`,
          progressStage: 'leased',
          errorCode: null,
          errorMessage: null
        })
        .where(eq(analysisJobs.id, targetId))
        .returning();

      await appendJobEvent(tx, targetId, 'job.leased', 'JOB_LEASED', {
        progressStage: 'leased',
        progressPercent: updated!.progressPercent,
        details: { worker_id: workerId, attempt: updated!.attempt }
      });

      return updated!;
    });

    if (!claimed) {
      return null;
    }

    return {
      job: serializeJob(claimed, null),
      lease_token: leaseToken,
      lease_expires_at: claimed.leaseExpiresAt
        ? claimed.leaseExpiresAt.toISOString()
        : new Date(Date.now() + safeLeaseSeconds * 1000).toISOString()
    };
  }

  async heartbeatJob(
    jobId: string,
    workerId: string,
    leaseToken: string,
    opts?: { leaseSeconds?: number; progressStage?: string; progressPercent?: number }
  ): Promise<WorkerHeartbeatResponse> {
    const safeLeaseSeconds = Math.max(1, Math.floor(opts?.leaseSeconds ?? 60));

    const outcome = await this.db.transaction(async (tx) => {
      const rows = await tx.select().from(analysisJobs).where(eq(analysisJobs.id, jobId)).limit(1);
      const job = rows[0];
      if (!job) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis job not found');
      }
      if (job.state === 'cancelled' || job.cancelRequestedAt !== null) {
        throw new AppError(409, 'JOB_CANCELLED', 'Job was cancelled');
      }
      if (
        (job.state !== 'leased' && job.state !== 'running') ||
        job.workerId !== workerId ||
        job.leaseToken !== leaseToken
      ) {
        throw new AppError(409, 'LEASE_LOST', 'Worker does not hold an active lease for this job');
      }

      const activeCheck = await tx.execute<{ alive: boolean }>(sql`
        SELECT (lease_expires_at IS NULL OR lease_expires_at > NOW()) AS alive
        FROM analysis_jobs
        WHERE id = ${job.id}
      `);
      if (!activeCheck.rows[0]?.alive) {
        throw new AppError(409, 'LEASE_LOST', 'Worker job lease has expired');
      }

      if (this.resourceSlots) {
        await this.resourceSlots.renewSlotLease(tx, {
          ownerJobId: job.id,
          workerId,
          leaseToken,
          leaseSeconds: safeLeaseSeconds
        });
      }

      const wasLeased = job.state === 'leased';
      if (wasLeased) {
        assertValidJobTransition('leased', 'running');
      }

      const nextStage = opts?.progressStage ?? (wasLeased ? 'running' : job.progressStage);
      const nextPercent = opts?.progressPercent ?? job.progressPercent;
      const progressChanged =
        wasLeased || nextStage !== job.progressStage || nextPercent !== job.progressPercent;

      const [updatedRow] = await tx
        .update(analysisJobs)
        .set({
          state: 'running',
          startedAt: job.startedAt ?? sql`NOW()`,
          heartbeatAt: sql`NOW()`,
          leaseExpiresAt: sql`NOW() + (${safeLeaseSeconds} * INTERVAL '1 second')`,
          progressStage: nextStage,
          progressPercent: nextPercent
        })
        .where(
          and(
            eq(analysisJobs.id, job.id),
            eq(analysisJobs.workerId, workerId),
            eq(analysisJobs.leaseToken, leaseToken)
          )
        )
        .returning();

      if (!updatedRow) {
        throw new AppError(409, 'LEASE_LOST', 'Worker lease lost during heartbeat update');
      }

      if (wasLeased) {
        await appendJobEvent(tx, job.id, 'job.started', 'JOB_STARTED', {
          progressStage: nextStage,
          progressPercent: nextPercent,
          details: { worker_id: workerId }
        });
      } else if (progressChanged) {
        await appendJobEvent(tx, job.id, 'job.progress', 'JOB_PROGRESS', {
          progressStage: nextStage,
          progressPercent: nextPercent,
          details: { worker_id: workerId }
        });
      }

      return {
        workspaceId: job.workspaceId,
        projectId: job.projectId,
        progressChanged,
        nextStage,
        nextPercent,
        leaseExpiresAt: updatedRow.leaseExpiresAt ?? new Date(Date.now() + safeLeaseSeconds * 1000)
      };
    });

    if (outcome.progressChanged) {
      this.transferHub?.publish(outcome.workspaceId, 'job.progress', jobId, {
        project_id: outcome.projectId,
        stage: outcome.nextStage,
        percent: outcome.nextPercent
      });
    }

    return {
      ok: true,
      cancel_requested: false,
      lease_expires_at: outcome.leaseExpiresAt.toISOString()
    };
  }

  async completeJob(
    jobId: string,
    body: WorkerCompleteJobRequest
  ): Promise<{ job: AnalysisJob; result: AnalysisResult }> {
    const resultId = `res_${crypto.randomUUID()}`;

    const completed = await this.db.transaction(async (tx) => {
      const rows = await tx.select().from(analysisJobs).where(eq(analysisJobs.id, jobId)).limit(1);
      const job = rows[0];
      if (!job) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis job not found');
      }
      if (job.state === 'cancelled' || job.cancelRequestedAt !== null) {
        throw new AppError(409, 'JOB_CANCELLED', 'Job was cancelled before completion');
      }
      if (
        (job.state !== 'leased' && job.state !== 'running') ||
        job.workerId !== body.worker_id ||
        job.leaseToken !== body.lease_token
      ) {
        throw new AppError(409, 'LEASE_LOST', 'Worker does not hold an active lease for this job');
      }

      const activeCheck = await tx.execute<{ alive: boolean }>(sql`
        SELECT (lease_expires_at IS NULL OR lease_expires_at > NOW()) AS alive
        FROM analysis_jobs
        WHERE id = ${job.id}
      `);
      if (!activeCheck.rows[0]?.alive) {
        throw new AppError(409, 'LEASE_LOST', 'Worker job lease has expired');
      }

      if (this.resourceSlots) {
        await this.resourceSlots.assertActiveSlotLease(tx, {
          ownerJobId: job.id,
          workerId: body.worker_id,
          leaseToken: body.lease_token
        });
      }

      if (job.state === 'leased') {
        assertValidJobTransition('leased', 'running');
      }
      assertValidJobTransition('running', 'succeeded');

      if (this.taskPackService && job.taskPackVersionId) {
        await this.taskPackService.validateWorkerResultPayload(
          job.taskPackVersionId,
          body.result.payload
        );
      }

      const executionProvenance: Record<string, unknown> = {
        ...body.result.execution,
        ...(job.taskPackVersionId ? { task_pack_version_id: job.taskPackVersionId } : {}),
        ...(job.manifestSha256 ? { manifest_sha256: job.manifestSha256 } : {})
      };

      const [updatedJob] = await tx
        .update(analysisJobs)
        .set({
          state: 'succeeded',
          startedAt: job.startedAt ?? sql`NOW()`,
          finishedAt: sql`NOW()`,
          progressStage: 'completed',
          progressPercent: 100,
          leaseToken: null,
          leaseExpiresAt: null
        })
        .where(
          and(
            eq(analysisJobs.id, job.id),
            eq(analysisJobs.workerId, body.worker_id),
            eq(analysisJobs.leaseToken, body.lease_token)
          )
        )
        .returning();

      if (!updatedJob) {
        throw new AppError(409, 'LEASE_LOST', 'Worker lease lost during job completion');
      }

      const mp = body.model_provenance;
      const [insertedResult] = await tx
        .insert(analysisResults)
        .values({
          id: resultId,
          jobId: job.id,
          workspaceId: job.workspaceId,
          projectId: job.projectId,
          schemaVersion: body.result.schema_version ?? '1.0',
          status: body.result.status,
          payloadJson: body.result.payload,
          qualityJson: body.result.quality ?? {},
          limitationsJson: body.result.limitations ?? [],
          executionJson: executionProvenance,
          taskPackVersionId: job.taskPackVersionId ?? null,
          taskPackManifestSha256: job.manifestSha256 ?? null,
          modelDeploymentId: mp?.model_deployment_id ?? null,
          modelArtifactId: mp?.model_artifact_id ?? null,
          modelArtifactKind: mp?.model_artifact_kind ?? null,
          modelName: mp?.model_name ?? null,
          modelVersion: mp?.model_version ?? null,
          modelSha256: mp?.model_sha256 ?? null,
          modelSignatureStatus: mp?.model_signature_status ?? null
        })
        .returning();

      await appendJobEvent(tx, job.id, 'job.succeeded', 'JOB_SUCCEEDED', {
        progressStage: 'completed',
        progressPercent: 100,
        details: { result_id: resultId, status: body.result.status }
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: job.workspaceId,
        actorUserId: job.requestedBy,
        action: 'analysis.job.succeeded',
        resourceType: 'analysis_job',
        resourceId: job.id,
        detailsJson: { result_id: resultId, status: body.result.status }
      });

      if (this.resourceSlots) {
        await this.resourceSlots.releaseSlot(tx, {
          ownerJobId: job.id,
          workerId: body.worker_id,
          leaseToken: body.lease_token
        });
      }

      return { job: updatedJob, result: insertedResult! };
    });

    this.transferHub?.publish(completed.job.workspaceId, 'job.completed', jobId, {
      project_id: completed.job.projectId,
      result_id: completed.result.id,
      status: completed.result.status
    });

    return {
      job: serializeJob(completed.job, completed.result.id),
      result: serializeAnalysisResult(completed.result)
    };
  }

  async failJob(
    jobId: string,
    input: {
      workerId: string;
      leaseToken: string;
      errorCode: string;
      errorMessage: string;
      retryable: boolean;
    }
  ): Promise<AnalysisJob> {
    const now = new Date();

    const updated = await this.db.transaction(async (tx) => {
      const rows = await tx.select().from(analysisJobs).where(eq(analysisJobs.id, jobId)).limit(1);
      const job = rows[0];
      if (!job) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis job not found');
      }
      if (job.state === 'cancelled' || job.cancelRequestedAt !== null) {
        throw new AppError(409, 'JOB_CANCELLED', 'Job was already cancelled');
      }
      if (
        (job.state !== 'leased' && job.state !== 'running') ||
        job.workerId !== input.workerId ||
        job.leaseToken !== input.leaseToken
      ) {
        throw new AppError(409, 'LEASE_LOST', 'Worker does not hold an active lease for this job');
      }

      const activeCheck = await tx.execute<{ alive: boolean }>(sql`
        SELECT (lease_expires_at IS NULL OR lease_expires_at > NOW()) AS alive
        FROM analysis_jobs
        WHERE id = ${job.id}
      `);
      if (!activeCheck.rows[0]?.alive) {
        throw new AppError(409, 'LEASE_LOST', 'Worker job lease has expired');
      }

      if (this.resourceSlots) {
        await this.resourceSlots.assertActiveSlotLease(tx, {
          ownerJobId: job.id,
          workerId: input.workerId,
          leaseToken: input.leaseToken
        });
      }

      if (this.resourceSlots) {
        await this.resourceSlots.releaseSlot(tx, {
          ownerJobId: job.id,
          workerId: input.workerId,
          leaseToken: input.leaseToken
        });
      }

      const currentState = job.state as JobState;
      const shouldRetry = input.retryable && job.attempt < job.maxAttempts;

      if (shouldRetry) {
        assertValidJobTransition(currentState, 'retry_wait');
        const nextRunAt = new Date(
          now.getTime() + computeRetryBackoffMs(job.attempt, this.retryBaseDelayMs)
        );
        const [saved] = await tx
          .update(analysisJobs)
          .set({
            state: 'retry_wait',
            workerId: null,
            leaseToken: null,
            leaseExpiresAt: null,
            heartbeatAt: null,
            nextRunAt,
            errorCode: input.errorCode,
            errorMessage: input.errorMessage,
            progressStage: 'retry_wait'
          })
          .where(eq(analysisJobs.id, job.id))
          .returning();

        await appendJobEvent(tx, job.id, 'job.retry_scheduled', input.errorCode, {
          progressStage: 'retry_wait',
          progressPercent: job.progressPercent,
          details: {
            attempt: job.attempt,
            max_attempts: job.maxAttempts,
            next_run_at: nextRunAt.toISOString()
          },
          createdAt: now
        });
        return saved!;
      }

      assertValidJobTransition(currentState, 'failed');
      const [saved] = await tx
        .update(analysisJobs)
        .set({
          state: 'failed',
          workerId: null,
          leaseToken: null,
          leaseExpiresAt: null,
          heartbeatAt: null,
          finishedAt: now,
          errorCode: input.errorCode,
          errorMessage: input.errorMessage,
          progressStage: 'failed'
        })
        .where(eq(analysisJobs.id, job.id))
        .returning();

      await appendJobEvent(tx, job.id, 'job.failed', input.errorCode, {
        progressStage: 'failed',
        progressPercent: job.progressPercent,
        details: { attempt: job.attempt, max_attempts: job.maxAttempts },
        createdAt: now
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: job.workspaceId,
        actorUserId: job.requestedBy,
        action: 'analysis.job.failed',
        resourceType: 'analysis_job',
        resourceId: job.id,
        detailsJson: { error_code: input.errorCode, attempt: job.attempt }
      });

      return saved!;
    });

    if (updated.state === 'failed') {
      this.transferHub?.publish(updated.workspaceId, 'job.failed', updated.id, {
        project_id: updated.projectId,
        error_code: updated.errorCode
      });
    }

    return serializeJob(updated, null);
  }

  async cancelJob(jobId: string, actorUserId: string): Promise<AnalysisJob> {
    const now = new Date();
    const cancelled = await this.db.transaction(async (tx) => {
      const rows = await tx.select().from(analysisJobs).where(eq(analysisJobs.id, jobId)).limit(1);
      const job = rows[0];
      if (!job) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis job not found');
      }

      if (job.state === 'cancelled') {
        return { job, newlyCancelled: false };
      }

      assertValidJobTransition(job.state as JobState, 'cancelled');
      const [saved] = await tx
        .update(analysisJobs)
        .set({
          state: 'cancelled',
          cancelRequestedAt: now,
          finishedAt: now,
          workerId: null,
          leaseToken: null,
          leaseExpiresAt: null,
          progressStage: 'cancelled'
        })
        .where(eq(analysisJobs.id, job.id))
        .returning();

      if (this.resourceSlots) {
        await this.resourceSlots.releaseSlot(tx, { ownerJobId: job.id });
      }

      await appendJobEvent(tx, job.id, 'job.cancelled', 'JOB_CANCELLED', {
        progressStage: 'cancelled',
        progressPercent: job.progressPercent,
        details: { cancelled_by: actorUserId },
        createdAt: now
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: job.workspaceId,
        actorUserId,
        action: 'analysis.job.cancelled',
        resourceType: 'analysis_job',
        resourceId: job.id,
        detailsJson: { previous_state: job.state }
      });

      return { job: saved!, newlyCancelled: true };
    });

    if (cancelled.newlyCancelled) {
      this.transferHub?.publish(cancelled.job.workspaceId, 'job.cancelled', jobId, {
        project_id: cancelled.job.projectId
      });
    }

    return serializeJob(cancelled.job, null);
  }

  async retryJob(jobId: string, actorUserId: string): Promise<AnalysisJob> {
    const now = new Date();
    const retried = await this.db.transaction(async (tx) => {
      // Serialize active-queue admission checks & lock job row against concurrent retries.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('analysis_jobs_queue:global'))`);
      const rows = await tx
        .select()
        .from(analysisJobs)
        .where(eq(analysisJobs.id, jobId))
        .for('update')
        .limit(1);
      const job = rows[0];
      if (!job) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis job not found');
      }

      assertValidJobTransition(job.state as JobState, 'queued', { allowManualRetry: true });

      const activeStatesSql = sql.join(
        ACTIVE_JOB_STATES.map((s) => sql`${s}`),
        sql`, `
      );
      const countsRes = await tx.execute<{ ws_active: number; total_active: number }>(sql`
        SELECT
          COUNT(*) FILTER (WHERE workspace_id = ${job.workspaceId} AND state IN (${activeStatesSql}))::int AS ws_active,
          COUNT(*) FILTER (WHERE state IN (${activeStatesSql}))::int AS total_active
        FROM analysis_jobs
      `);
      const counts = countsRes.rows[0];
      if (
        (counts?.ws_active ?? 0) >= this.maxActivePerWorkspace ||
        (counts?.total_active ?? 0) >= this.maxActiveTotal
      ) {
        throw new AppError(429, 'QUEUE_FULL', 'Active job queue limit reached');
      }

      const [saved] = await tx
        .update(analysisJobs)
        .set({
          state: 'queued',
          attempt: 0,
          workerId: null,
          leaseToken: null,
          leaseExpiresAt: null,
          heartbeatAt: null,
          nextRunAt: now,
          errorCode: null,
          errorMessage: null,
          cancelRequestedAt: null,
          startedAt: null,
          finishedAt: null,
          progressStage: 'queued',
          progressPercent: 0
        })
        .where(eq(analysisJobs.id, job.id))
        .returning();

      await appendJobEvent(tx, job.id, 'job.retried', 'JOB_MANUALLY_RETRIED', {
        progressStage: 'queued',
        progressPercent: 0,
        details: { retried_by: actorUserId, previous_state: job.state },
        createdAt: now
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: job.workspaceId,
        actorUserId,
        action: 'analysis.job.retried',
        resourceType: 'analysis_job',
        resourceId: job.id,
        detailsJson: { previous_state: job.state }
      });

      return saved!;
    });

    this.transferHub?.publish(retried.workspaceId, 'job.queued', retried.id, {
      project_id: retried.projectId,
      state: 'queued'
    });

    return serializeJob(retried, null);
  }
}
