import crypto from 'node:crypto';
import type {
  DeletionBlocker,
  DeletionBlockerClass,
  DeletionCheckResponse,
  MediaAsset,
  MediaDerivative,
  MediaVerificationJob,
  RetentionEvent,
  RetentionHold,
  RetentionMode,
  SafeDeleteRequest,
  SafeDeleteResponse,
  VerificationStatus,
  WorkspaceRole
} from '@camera-intel/api-contracts';
import { and, asc, desc, eq, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import {
  analysisJobs,
  analysisResults,
  annotations,
  auditEvents,
  exportArtifacts,
  jobInputs,
  mediaAssets,
  mediaDerivatives,
  mediaRetentionEvents,
  mediaRetentionHolds,
  mediaVerificationJobs
} from '../../db/schema.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';
import type { TransferEventHub } from '../devices/transfer-events.js';
import type { ResourceSlotsService } from '../runtime/resource-slots.service.js';
import { type MediaProbeRunner, PythonMediaProbeRunner } from './media-probe.runner.js';

export type DbExecutor = Pick<AppDb, 'select' | 'insert' | 'update' | 'execute'>;

export interface DeletionBlockerProvider {
  readonly blockerClass: DeletionBlockerClass;
  findBlockers(db: DbExecutor, assetId: string): Promise<DeletionBlocker[]>;
}

export interface PurgeExceptionHook {
  onAssetPurgedByException(
    db: DbExecutor,
    input: {
      asset: typeof mediaAssets.$inferSelect;
      actorUserId: string;
      forceReason: string;
    }
  ): Promise<void>;
}

export interface MediaLifecycleServiceOptions {
  mediaProbeRunner?: MediaProbeRunner;
  deletionBlockerProviders?: DeletionBlockerProvider[];
  softDeleteGraceSeconds?: number;
  autoProcessDerivativesOnVerify?: boolean;
  defaultVerificationLeaseSeconds?: number;
}

export interface ClaimedVerificationJob {
  job: MediaVerificationJob;
  asset: typeof mediaAssets.$inferSelect;
  leaseToken: string;
}

export interface ClaimedDerivativeJob {
  derivative: MediaDerivative;
  asset: typeof mediaAssets.$inferSelect;
  leaseToken: string;
}

export function classifyAssetVerification(
  asset: Pick<typeof mediaAssets.$inferSelect, 'state' | 'verifiedProbedAt' | 'purgedAt'>
): VerificationStatus {
  if (asset.state === 'purged' || asset.state === 'deleted' || asset.purgedAt !== null) {
    return 'purged';
  }
  if (asset.state === 'verification_failed') {
    return 'verification_failed';
  }
  if (asset.state === 'pending' || asset.state === 'quarantined' || asset.state === 'verifying') {
    return 'pending_verification';
  }
  if (asset.verifiedProbedAt !== null) {
    return 'verified';
  }
  return 'legacy_unverified';
}

export function serializeMediaDerivative(
  row: typeof mediaDerivatives.$inferSelect
): MediaDerivative {
  return {
    id: row.id,
    source_asset_id: row.sourceAssetId,
    derivative_kind: row.derivativeKind as MediaDerivative['derivative_kind'],
    status: row.status as MediaDerivative['status'],
    mime_type: row.mimeType,
    byte_size: row.byteSize ?? null,
    sha256: row.sha256 ?? null,
    transform_version: row.transformVersion,
    parameters: row.parametersJson ?? {},
    attempt: row.attempt,
    error_code: row.errorCode ?? null,
    error_message: row.errorMessage ?? null,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString()
  };
}

export function serializeMediaAsset(
  row: typeof mediaAssets.$inferSelect,
  opts?: { derivatives?: MediaDerivative[]; activeHoldCount?: number }
): MediaAsset {
  const verificationStatus = classifyAssetVerification(row);
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    capture_session_id: row.captureSessionId,
    asset_kind: row.assetKind as MediaAsset['asset_kind'],
    original_filename: row.originalFilename,
    mime_type: row.mimeType,
    byte_size: row.byteSize,
    sha256: row.sha256,
    width: row.width,
    height: row.height,
    duration_ms: row.durationMs,
    captured_at: row.capturedAt ? row.capturedAt.toISOString() : null,
    ingested_at: row.ingestedAt.toISOString(),
    state: row.state,
    retention_mode: row.retentionMode as RetentionMode,
    retention_expires_at: row.retentionExpiresAt ? row.retentionExpiresAt.toISOString() : null,
    verification_status: verificationStatus,
    verified_probed_at: row.verifiedProbedAt ? row.verifiedProbedAt.toISOString() : null,
    probed_metadata: row.probedMetadataJson ?? {},
    client_declared_metadata: row.clientDeclaredMetadataJson ?? {},
    verification_error_code: row.verificationErrorCode ?? null,
    verification_error_message: row.verificationErrorMessage ?? null,
    soft_deleted_at: row.softDeletedAt ? row.softDeletedAt.toISOString() : null,
    purge_eligible_at: row.purgeEligibleAt ? row.purgeEligibleAt.toISOString() : null,
    purged_at: row.purgedAt ? row.purgedAt.toISOString() : null,
    purge_exception_reason: row.purgeExceptionReason ?? null,
    integrity_anomaly_code: row.integrityAnomalyCode ?? null,
    ...(opts?.activeHoldCount !== undefined ? { active_hold_count: opts.activeHoldCount } : {}),
    metadata: row.metadataJson,
    ...(opts?.derivatives ? { derivatives: opts.derivatives } : {})
  };
}

export function serializeVerificationJob(
  row: typeof mediaVerificationJobs.$inferSelect
): MediaVerificationJob {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    asset_id: row.assetId,
    verification_mode: row.verificationMode as MediaVerificationJob['verification_mode'],
    state: row.state as MediaVerificationJob['state'],
    worker_id: row.workerId,
    attempt: row.attempt,
    max_attempts: row.maxAttempts,
    probed_metadata: row.probedMetadataJson ?? {},
    error_code: row.errorCode,
    error_message: row.errorMessage,
    requested_by_user_id: row.requestedByUserId,
    started_at: row.startedAt ? row.startedAt.toISOString() : null,
    finished_at: row.finishedAt ? row.finishedAt.toISOString() : null,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString()
  };
}

export function serializeRetentionHold(
  row: typeof mediaRetentionHolds.$inferSelect
): RetentionHold {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    asset_id: row.assetId,
    hold_kind: row.holdKind as RetentionHold['hold_kind'],
    reason: row.reason,
    placed_by_user_id: row.placedByUserId,
    released_at: row.releasedAt ? row.releasedAt.toISOString() : null,
    released_by_user_id: row.releasedByUserId,
    release_reason: row.releaseReason,
    created_at: row.createdAt.toISOString()
  };
}

export function serializeRetentionEvent(
  row: typeof mediaRetentionEvents.$inferSelect
): RetentionEvent {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    asset_id: row.assetId,
    event_type: row.eventType,
    actor_user_id: row.actorUserId,
    previous_state: row.previousState,
    new_state: row.newState,
    details: row.detailsJson ?? {},
    created_at: row.createdAt.toISOString()
  };
}

export function assertVerifiedMediaAsset(
  asset: Pick<
    typeof mediaAssets.$inferSelect,
    'id' | 'state' | 'verifiedProbedAt' | 'purgedAt' | 'verificationErrorMessage'
  >
): void {
  if (asset.state === 'purged' || asset.state === 'deleted' || asset.purgedAt !== null) {
    throw new AppError(
      410,
      'ASSET_PURGED',
      'Media asset has been purged and original content is no longer available'
    );
  }
  if (asset.state === 'soft_deleted') {
    throw new AppError(
      409,
      'ASSET_SOFT_DELETED',
      'Media asset is soft-deleted and must be restored before access or analysis'
    );
  }
  if (asset.state === 'verification_failed') {
    throw new AppError(
      409,
      'ASSET_VERIFICATION_FAILED',
      asset.verificationErrorMessage ?? 'Media asset failed structural server-side verification'
    );
  }
  if (asset.state === 'pending' || asset.state === 'quarantined' || asset.state === 'verifying') {
    throw new AppError(
      409,
      'ASSET_NOT_READY',
      'Media asset is awaiting quarantine structural verification'
    );
  }
  if (asset.state === 'ready' && asset.verifiedProbedAt === null) {
    throw new AppError(
      409,
      'ASSET_REQUIRES_VERIFICATION',
      'Legacy media asset requires server-side structural verification before content access or new analysis'
    );
  }
  if (asset.state !== 'ready') {
    throw new AppError(409, 'ASSET_NOT_READY', 'Media asset is not ready');
  }
}

export class MediaLifecycleService {
  private readonly probeRunner: MediaProbeRunner;
  private readonly blockerProviders: DeletionBlockerProvider[];
  private readonly purgeExceptionHooks: PurgeExceptionHook[] = [];
  private readonly softDeleteGraceSeconds: number;
  private readonly autoProcessDerivativesOnVerify: boolean;
  private readonly defaultLeaseSeconds: number;

  constructor(
    private readonly db: AppDb,
    private readonly mediaStorage: MediaStorageAdapter,
    private readonly resourceSlots: ResourceSlotsService,
    private readonly transferHub?: TransferEventHub,
    opts?: MediaLifecycleServiceOptions
  ) {
    this.probeRunner = opts?.mediaProbeRunner ?? new PythonMediaProbeRunner();
    this.blockerProviders = [...(opts?.deletionBlockerProviders ?? [])];
    this.softDeleteGraceSeconds = opts?.softDeleteGraceSeconds ?? 7 * 24 * 3600;
    this.autoProcessDerivativesOnVerify = opts?.autoProcessDerivativesOnVerify ?? true;
    this.defaultLeaseSeconds = opts?.defaultVerificationLeaseSeconds ?? 30;
  }

  registerDeletionBlockerProvider(provider: DeletionBlockerProvider): void {
    this.blockerProviders.push(provider);
  }

  registerPurgeExceptionHook(hook: PurgeExceptionHook): void {
    this.purgeExceptionHooks.push(hook);
  }

  requireVerifiedMediaAsset(
    asset: Pick<
      typeof mediaAssets.$inferSelect,
      'id' | 'state' | 'verifiedProbedAt' | 'purgedAt' | 'verificationErrorMessage'
    >
  ): void {
    assertVerifiedMediaAsset(asset);
  }

  async recordRetentionEvent(
    tx: DbExecutor,
    input: {
      workspaceId: string;
      assetId: string;
      eventType: string;
      actorUserId: string | null;
      previousState?: string | null;
      newState?: string | null;
      details?: Record<string, unknown>;
    }
  ): Promise<void> {
    await tx.insert(mediaRetentionEvents).values({
      id: `revt_${crypto.randomUUID()}`,
      workspaceId: input.workspaceId,
      assetId: input.assetId,
      eventType: input.eventType,
      actorUserId: input.actorUserId,
      previousState: input.previousState ?? null,
      newState: input.newState ?? null,
      detailsJson: input.details ?? {}
    });
  }

  async getActiveHoldCountMap(assetIds: string[]): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (assetIds.length === 0) {
      return counts;
    }
    const rows = await this.db.execute<{ asset_id: string; hold_count: number }>(sql`
      SELECT asset_id, COUNT(*)::int AS hold_count
      FROM media_retention_holds
      WHERE released_at IS NULL
        AND asset_id IN (${sql.join(
          assetIds.map((id) => sql`${id}`),
          sql`, `
        )})
      GROUP BY asset_id
    `);
    for (const row of rows.rows) {
      counts.set(row.asset_id, Number(row.hold_count));
    }
    return counts;
  }

  async listVerificationJobs(assetId: string): Promise<MediaVerificationJob[]> {
    const rows = await this.db
      .select()
      .from(mediaVerificationJobs)
      .where(eq(mediaVerificationJobs.assetId, assetId))
      .orderBy(desc(mediaVerificationJobs.createdAt));
    return rows.map(serializeVerificationJob);
  }

  async enqueueVerificationJob(
    tx: DbExecutor,
    input: {
      assetId: string;
      workspaceId: string;
      projectId: string;
      mode: 'quarantine_promote' | 'legacy_in_place';
      requestedByUserId: string | null;
      maxAttempts?: number;
    }
  ): Promise<typeof mediaVerificationJobs.$inferSelect> {
    const jobId = `mvj_${crypto.randomUUID()}`;
    const inserted = await tx.execute<typeof mediaVerificationJobs.$inferSelect>(sql`
      INSERT INTO media_verification_jobs (
        id, workspace_id, project_id, asset_id, verification_mode, state,
        attempt, max_attempts, requested_by_user_id, created_at, updated_at
      )
      VALUES (
        ${jobId}, ${input.workspaceId}, ${input.projectId}, ${input.assetId},
        ${input.mode}, 'queued', 0, ${input.maxAttempts ?? 3},
        ${input.requestedByUserId}, NOW(), NOW()
      )
      ON CONFLICT (asset_id) WHERE state IN ('queued', 'verifying')
      DO NOTHING
      RETURNING *
    `);

    if (inserted.rows.length > 0) {
      const created = await tx
        .select()
        .from(mediaVerificationJobs)
        .where(eq(mediaVerificationJobs.id, jobId))
        .limit(1);
      return created[0]!;
    }

    const existing = await tx
      .select()
      .from(mediaVerificationJobs)
      .where(
        and(
          eq(mediaVerificationJobs.assetId, input.assetId),
          inArray(mediaVerificationJobs.state, ['queued', 'verifying'])
        )
      )
      .limit(1);
    return existing[0]!;
  }

  async requestAssetStructureVerification(
    asset: typeof mediaAssets.$inferSelect,
    actorUserId: string,
    role: WorkspaceRole
  ): Promise<{ asset: MediaAsset; job: MediaVerificationJob; runInline: boolean }> {
    const verificationStatus = classifyAssetVerification(asset);
    if (verificationStatus === 'purged' || asset.state === 'soft_deleted') {
      throw new AppError(
        409,
        asset.state === 'soft_deleted' ? 'ASSET_SOFT_DELETED' : 'ASSET_PURGED',
        'Deleted or purged assets cannot be verified'
      );
    }

    if (asset.state === 'verification_failed' && role !== 'owner' && role !== 'admin') {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Only workspace owners or admins can re-verify an asset in verification_failed state'
      );
    }

    const mode: 'quarantine_promote' | 'legacy_in_place' =
      asset.quarantineStorageKey && asset.state !== 'ready'
        ? 'quarantine_promote'
        : 'legacy_in_place';

    const jobRow = await this.db.transaction(async (tx) => {
      const existingActive = await tx
        .select()
        .from(mediaVerificationJobs)
        .where(
          and(
            eq(mediaVerificationJobs.assetId, asset.id),
            inArray(mediaVerificationJobs.state, ['queued', 'verifying'])
          )
        )
        .limit(1);

      if (existingActive[0]) {
        return existingActive[0];
      }

      const enqueued = await this.enqueueVerificationJob(tx, {
        assetId: asset.id,
        workspaceId: asset.workspaceId,
        projectId: asset.projectId,
        mode,
        requestedByUserId: actorUserId
      });

      await this.recordRetentionEvent(tx, {
        workspaceId: asset.workspaceId,
        assetId: asset.id,
        eventType: 'asset.verification_requested',
        actorUserId,
        previousState: asset.state,
        newState: asset.state,
        details: { job_id: enqueued.id, mode, verification_status: verificationStatus }
      });

      return enqueued;
    });

    const refreshed = await this.db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, asset.id))
      .limit(1);

    return {
      asset: serializeMediaAsset(refreshed[0] ?? asset),
      job: serializeVerificationJob(jobRow),
      runInline: jobRow.state === 'queued'
    };
  }

  async claimVerificationJob(
    workerId: string,
    opts?: { jobId?: string; leaseSeconds?: number }
  ): Promise<ClaimedVerificationJob | null> {
    const leaseSeconds = opts?.leaseSeconds ?? this.defaultLeaseSeconds;
    const leaseToken = `mvlease_${crypto.randomUUID()}`;

    return this.db.transaction(async (tx) => {
      await this.resourceSlots.reclaimExpiredSlots(tx);

      // Reclaim expired verifying jobs back to queued or failed
      await tx.execute(sql`
        UPDATE media_verification_jobs
        SET
          state = CASE WHEN attempt < max_attempts THEN 'queued' ELSE 'failed' END,
          worker_id = NULL,
          lease_token = NULL,
          lease_expires_at = NULL,
          error_code = 'VERIFICATION_LEASE_EXPIRED',
          error_message = 'Verification worker lease expired before completion',
          finished_at = CASE WHEN attempt >= max_attempts THEN NOW() ELSE NULL END,
          updated_at = NOW()
        WHERE state = 'verifying'
          AND lease_expires_at <= NOW()
      `);

      // Canonical lock order: acquire runtime_resource_slots BEFORE job row
      const probeTargetId = opts?.jobId ?? `mvj_probe_${crypto.randomUUID()}`;
      const acquiredSlot = await this.resourceSlots.acquireSlot(tx, {
        slotClass: 'lightweight_media',
        ownerJobId: probeTargetId,
        ownerJobKind: 'media_verification',
        workerId,
        leaseToken,
        leaseSeconds
      });
      if (!acquiredSlot) {
        return null;
      }

      const candidate = opts?.jobId
        ? await tx.execute<{ id: string }>(sql`
            SELECT id
            FROM media_verification_jobs
            WHERE id = ${opts.jobId}
              AND state = 'queued'
            FOR UPDATE SKIP LOCKED
            LIMIT 1
          `)
        : await tx.execute<{ id: string }>(sql`
            SELECT id
            FROM media_verification_jobs
            WHERE state = 'queued'
            ORDER BY created_at ASC
            FOR UPDATE SKIP LOCKED
            LIMIT 1
          `);

      const jobId = candidate.rows[0]?.id;
      if (!jobId) {
        await this.resourceSlots.releaseSlot(tx, {
          ownerJobId: probeTargetId,
          workerId,
          leaseToken
        });
        return null;
      }

      if (jobId !== probeTargetId) {
        await tx.execute(sql`
          UPDATE runtime_resource_slots
          SET owner_job_id = ${jobId}
          WHERE slot_key = ${acquiredSlot.slotKey}
            AND lease_token = ${leaseToken}
        `);
      }

      const claimedRes = await tx.execute<typeof mediaVerificationJobs.$inferSelect>(sql`
        UPDATE media_verification_jobs
        SET
          state = 'verifying',
          worker_id = ${workerId},
          lease_token = ${leaseToken},
          lease_expires_at = NOW() + (${leaseSeconds} * INTERVAL '1 second'),
          attempt = attempt + 1,
          started_at = COALESCE(started_at, NOW()),
          updated_at = NOW()
        WHERE id = ${jobId}
          AND state = 'queued'
        RETURNING *
      `);

      const claimedRow = await tx
        .select()
        .from(mediaVerificationJobs)
        .where(eq(mediaVerificationJobs.id, jobId))
        .limit(1);
      const job = claimedRow[0];
      if (!job || claimedRes.rows.length === 0) {
        await this.resourceSlots.releaseSlot(tx, {
          ownerJobId: jobId,
          workerId,
          leaseToken
        });
        return null;
      }

      const assetRows = await tx
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, job.assetId))
        .limit(1);
      const asset = assetRows[0];
      if (!asset) {
        await this.resourceSlots.releaseSlot(tx, {
          ownerJobId: jobId,
          workerId,
          leaseToken
        });
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Media asset not found for verification job');
      }

      // Preserve 'ready' DB state for legacy_in_place backward compatibility while verifying;
      // only quarantine_promote transitions quarantined/verification_failed -> verifying
      if (job.verificationMode === 'quarantine_promote' && asset.state !== 'ready') {
        await tx
          .update(mediaAssets)
          .set({ state: 'verifying' })
          .where(eq(mediaAssets.id, asset.id));
        asset.state = 'verifying';
      }

      return {
        job: serializeVerificationJob(job),
        asset,
        leaseToken
      };
    });
  }

  async completeVerificationJob(
    jobId: string,
    workerId: string,
    leaseToken: string,
    probedMetadata: Record<string, unknown>,
    opts?: { skipAutoDerivatives?: boolean }
  ): Promise<{ asset: MediaAsset; job: MediaVerificationJob }> {
    const result = await this.db.transaction(async (tx) => {
      await this.resourceSlots.assertActiveSlotLease(tx, {
        ownerJobId: jobId,
        workerId,
        leaseToken
      });

      const jobRows = await tx
        .select()
        .from(mediaVerificationJobs)
        .where(eq(mediaVerificationJobs.id, jobId))
        .limit(1);
      const job = jobRows[0];
      if (!job) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Verification job not found');
      }
      if (job.state !== 'verifying' || job.workerId !== workerId || job.leaseToken !== leaseToken) {
        throw new AppError(409, 'LEASE_LOST', 'Worker no longer holds verification lease');
      }
      const aliveRes = await tx.execute<{ alive: boolean }>(sql`
        SELECT (lease_expires_at IS NULL OR lease_expires_at > NOW()) AS alive
        FROM media_verification_jobs
        WHERE id = ${job.id}
      `);
      if (!aliveRes.rows[0]?.alive) {
        throw new AppError(409, 'LEASE_LOST', 'Verification lease has expired');
      }

      const assetRows = await tx
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, job.assetId))
        .limit(1);
      const asset = assetRows[0];
      if (!asset) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Media asset not found');
      }

      const width =
        typeof probedMetadata.width === 'number' ? Math.trunc(probedMetadata.width) : asset.width;
      const height =
        typeof probedMetadata.height === 'number'
          ? Math.trunc(probedMetadata.height)
          : asset.height;
      const durationMs =
        typeof probedMetadata.duration_ms === 'number'
          ? Math.trunc(probedMetadata.duration_ms)
          : asset.durationMs;

      const previousState = asset.state;

      await tx.execute(sql`
        UPDATE media_assets
        SET
          state = 'ready',
          quarantine_storage_key = NULL,
          width = ${width},
          height = ${height},
          duration_ms = ${durationMs},
          verified_probed_at = NOW(),
          probed_metadata_json = ${JSON.stringify(probedMetadata)}::jsonb,
          verification_error_code = NULL,
          verification_error_message = NULL,
          integrity_anomaly_code = NULL
        WHERE id = ${asset.id}
      `);

      await tx.execute(sql`
        UPDATE media_verification_jobs
        SET
          state = 'succeeded',
          lease_token = NULL,
          lease_expires_at = NULL,
          probed_metadata_json = ${JSON.stringify(probedMetadata)}::jsonb,
          error_code = NULL,
          error_message = NULL,
          finished_at = NOW(),
          updated_at = NOW()
        WHERE id = ${job.id}
      `);

      await this.resourceSlots.releaseSlot(tx, {
        ownerJobId: job.id,
        workerId,
        leaseToken
      });

      await this.recordRetentionEvent(tx, {
        workspaceId: asset.workspaceId,
        assetId: asset.id,
        eventType:
          job.verificationMode === 'legacy_in_place'
            ? 'asset.legacy_verified'
            : 'asset.quarantine_promoted',
        actorUserId: job.requestedByUserId,
        previousState,
        newState: 'ready',
        details: {
          job_id: job.id,
          worker_id: workerId,
          width,
          height,
          duration_ms: durationMs
        }
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: asset.workspaceId,
        actorUserId: job.requestedByUserId,
        action: 'media.asset.verified',
        resourceType: 'media_asset',
        resourceId: asset.id,
        detailsJson: {
          mode: job.verificationMode,
          width,
          height,
          duration_ms: durationMs
        }
      });

      const [updatedAsset] = await tx
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, asset.id))
        .limit(1);
      const [updatedJob] = await tx
        .select()
        .from(mediaVerificationJobs)
        .where(eq(mediaVerificationJobs.id, job.id))
        .limit(1);

      return { assetRow: updatedAsset!, jobRow: updatedJob! };
    });

    if (!opts?.skipAutoDerivatives && this.autoProcessDerivativesOnVerify) {
      await this.ensureDefaultDerivativesForVerifiedAsset(result.assetRow, workerId);
    }

    return {
      asset: serializeMediaAsset(result.assetRow),
      job: serializeVerificationJob(result.jobRow)
    };
  }

  async failVerificationJob(
    jobId: string,
    workerId: string,
    leaseToken: string,
    errorCode: string,
    errorMessage: string
  ): Promise<{ asset: MediaAsset; job: MediaVerificationJob }> {
    return this.db.transaction(async (tx) => {
      await this.resourceSlots.assertActiveSlotLease(tx, {
        ownerJobId: jobId,
        workerId,
        leaseToken
      });

      const jobRows = await tx
        .select()
        .from(mediaVerificationJobs)
        .where(eq(mediaVerificationJobs.id, jobId))
        .limit(1);
      const job = jobRows[0];
      if (!job) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Verification job not found');
      }
      if (job.state !== 'verifying' || job.workerId !== workerId || job.leaseToken !== leaseToken) {
        throw new AppError(409, 'LEASE_LOST', 'Worker no longer holds verification lease');
      }

      const assetRows = await tx
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, job.assetId))
        .limit(1);
      const asset = assetRows[0]!;
      const previousState = asset.state;

      await tx.execute(sql`
        UPDATE media_assets
        SET
          state = 'verification_failed',
          verification_error_code = ${errorCode},
          verification_error_message = ${errorMessage}
        WHERE id = ${asset.id}
      `);

      await tx.execute(sql`
        UPDATE media_verification_jobs
        SET
          state = 'failed',
          lease_token = NULL,
          lease_expires_at = NULL,
          error_code = ${errorCode},
          error_message = ${errorMessage},
          finished_at = NOW(),
          updated_at = NOW()
        WHERE id = ${job.id}
      `);

      await this.resourceSlots.releaseSlot(tx, {
        ownerJobId: job.id,
        workerId,
        leaseToken
      });

      await this.recordRetentionEvent(tx, {
        workspaceId: asset.workspaceId,
        assetId: asset.id,
        eventType: 'asset.verification_failed',
        actorUserId: job.requestedByUserId,
        previousState,
        newState: 'verification_failed',
        details: {
          job_id: job.id,
          mode: job.verificationMode,
          error_code: errorCode,
          error_message: errorMessage
        }
      });

      const [updatedAsset] = await tx
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, asset.id))
        .limit(1);
      const [updatedJob] = await tx
        .select()
        .from(mediaVerificationJobs)
        .where(eq(mediaVerificationJobs.id, job.id))
        .limit(1);

      return {
        asset: serializeMediaAsset(updatedAsset!),
        job: serializeVerificationJob(updatedJob!)
      };
    });
  }

  /**
   * Executes claim -> structural probe -> crash-safe atomic promotion -> SHA-256 verification
   * -> fenced DB commit (and optional default derivative generation).
   */
  async processVerificationJobById(
    jobId: string,
    workerId = 'api-inline-verifier',
    opts?: {
      skipAutoDerivatives?: boolean;
      simulateCrashAfterMove?: boolean;
      leaseSeconds?: number;
    }
  ): Promise<{ asset: MediaAsset; job: MediaVerificationJob } | null> {
    const claimed = await this.claimVerificationJob(workerId, {
      jobId,
      leaseSeconds: opts?.leaseSeconds ?? this.defaultLeaseSeconds
    });
    if (!claimed) {
      return null;
    }

    const { asset, leaseToken } = claimed;
    const isQuarantinePromote = claimed.job.verification_mode === 'quarantine_promote';

    let targetKeyForProbe: string | null = null;
    if (isQuarantinePromote) {
      const qKey = asset.quarantineStorageKey;
      const qExists = qKey ? await this.mediaStorage.exists(qKey) : false;
      const origExists = await this.mediaStorage.exists(asset.storageKey);

      if (qExists && qKey) {
        targetKeyForProbe = qKey;
      } else if (origExists) {
        // Crash recovery: file was already atomically promoted to originals/ before DB commit
        targetKeyForProbe = asset.storageKey;
      } else {
        return this.failVerificationJob(
          jobId,
          workerId,
          leaseToken,
          'QUARANTINE_FILE_MISSING',
          'Neither quarantine file nor promoted original exists on storage'
        );
      }
    } else {
      const origExists = await this.mediaStorage.exists(asset.storageKey);
      if (!origExists) {
        return this.failVerificationJob(
          jobId,
          workerId,
          leaseToken,
          'ORIGINAL_FILE_MISSING',
          'Legacy original file missing on storage'
        );
      }
      targetKeyForProbe = asset.storageKey;
    }

    const absProbePath = this.mediaStorage.resolveAbsolutePath(targetKeyForProbe);
    const probeResult = await this.probeRunner.probeFile(absProbePath, asset.mimeType);
    if (!probeResult.ok) {
      return this.failVerificationJob(
        jobId,
        workerId,
        leaseToken,
        probeResult.error_code,
        probeResult.error_message
      );
    }

    if (isQuarantinePromote && targetKeyForProbe === asset.quarantineStorageKey) {
      const promoted = await this.mediaStorage.promoteQuarantineToOriginalAtomic(
        asset.quarantineStorageKey,
        asset.storageKey
      );
      if (promoted.sha256 !== asset.sha256 || promoted.byteSize !== asset.byteSize) {
        return this.failVerificationJob(
          jobId,
          workerId,
          leaseToken,
          'PROMOTION_HASH_MISMATCH',
          'Promoted original file SHA-256 or byte size failed post-move verification'
        );
      }
      if (opts?.simulateCrashAfterMove) {
        throw new Error('SIMULATED_CRASH_AFTER_PROMOTION_MOVE');
      }
    } else {
      const verifiedHash = await this.mediaStorage.hashStoredFile(asset.storageKey);
      if (verifiedHash.sha256 !== asset.sha256 || verifiedHash.byteSize !== asset.byteSize) {
        return this.failVerificationJob(
          jobId,
          workerId,
          leaseToken,
          'ORIGINAL_HASH_MISMATCH',
          'Stored original file SHA-256 does not match database record'
        );
      }
    }

    const { ok: _ok, ...probedMetadata } = probeResult;
    return this.completeVerificationJob(jobId, workerId, leaseToken, probedMetadata, {
      skipAutoDerivatives: opts?.skipAutoDerivatives
    });
  }

  async ensureDefaultDerivativesForVerifiedAsset(
    asset: typeof mediaAssets.$inferSelect,
    workerId = 'api-inline-derivative'
  ): Promise<void> {
    if (classifyAssetVerification(asset) !== 'verified') {
      return;
    }
    const existing = await this.db
      .select()
      .from(mediaDerivatives)
      .where(
        and(
          eq(mediaDerivatives.sourceAssetId, asset.id),
          inArray(mediaDerivatives.derivativeKind, ['thumbnail', 'preview'])
        )
      );

    for (const kind of ['thumbnail', 'preview'] as const) {
      const hasKind = existing.some(
        (d) =>
          d.derivativeKind === kind &&
          (d.status === 'ready' || d.status === 'queued' || d.status === 'processing')
      );
      if (hasKind) {
        continue;
      }
      const queued = await this.enqueueDerivativeJob(
        asset,
        kind,
        { max_dim: kind === 'thumbnail' ? 320 : 1280 },
        null,
        true
      );
      if (queued.status === 'queued') {
        await this.processDerivativeJobById(queued.id, workerId).catch(() => undefined);
      }
    }
  }

  async enqueueDerivativeJob(
    asset: typeof mediaAssets.$inferSelect,
    kind: MediaDerivative['derivative_kind'],
    parameters: Record<string, unknown>,
    actorUserId: string | null,
    skipVerifyGateCheck = false
  ): Promise<MediaDerivative> {
    if (!skipVerifyGateCheck) {
      this.requireVerifiedMediaAsset(asset);
    }
    const derivativeId = `drv_${crypto.randomUUID()}`;
    const [inserted] = await this.db
      .insert(mediaDerivatives)
      .values({
        id: derivativeId,
        sourceAssetId: asset.id,
        derivativeKind: kind,
        status: 'queued',
        storageKey: null,
        mimeType: 'image/webp',
        byteSize: null,
        sha256: null,
        transformVersion: `p15-${kind}-v1`,
        parametersJson: parameters,
        attempt: 0,
        maxAttempts: 3
      })
      .returning();

    if (actorUserId) {
      await this.db.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: asset.workspaceId,
        actorUserId,
        action: 'media.derivative.queued',
        resourceType: 'media_derivative',
        resourceId: derivativeId,
        detailsJson: { source_asset_id: asset.id, kind, parameters }
      });
    }

    return serializeMediaDerivative(inserted!);
  }

  async claimDerivativeJob(
    workerId: string,
    opts?: { derivativeId?: string; leaseSeconds?: number }
  ): Promise<ClaimedDerivativeJob | null> {
    const leaseSeconds = opts?.leaseSeconds ?? this.defaultLeaseSeconds;
    const leaseToken = `drvlease_${crypto.randomUUID()}`;

    return this.db.transaction(async (tx) => {
      await this.resourceSlots.reclaimExpiredSlots(tx);

      const probeOwnerId = opts?.derivativeId ?? `drv_probe_${crypto.randomUUID()}`;
      const acquiredSlot = await this.resourceSlots.acquireSlot(tx, {
        slotClass: 'lightweight_media',
        ownerJobId: probeOwnerId,
        ownerJobKind: 'media_derivative',
        workerId,
        leaseToken,
        leaseSeconds
      });
      if (!acquiredSlot) {
        return null;
      }

      const candidate = opts?.derivativeId
        ? await tx.execute<{ id: string }>(sql`
            SELECT id
            FROM media_derivatives
            WHERE id = ${opts.derivativeId}
              AND status = 'queued'
            FOR UPDATE SKIP LOCKED
            LIMIT 1
          `)
        : await tx.execute<{ id: string }>(sql`
            SELECT id
            FROM media_derivatives
            WHERE status = 'queued'
            ORDER BY created_at ASC
            FOR UPDATE SKIP LOCKED
            LIMIT 1
          `);

      const derivId = candidate.rows[0]?.id;
      if (!derivId) {
        await this.resourceSlots.releaseSlot(tx, {
          ownerJobId: probeOwnerId,
          workerId,
          leaseToken
        });
        return null;
      }

      if (derivId !== probeOwnerId) {
        await tx.execute(sql`
          UPDATE runtime_resource_slots
          SET owner_job_id = ${derivId}
          WHERE slot_key = ${acquiredSlot.slotKey}
            AND lease_token = ${leaseToken}
        `);
      }

      const claimedRes = await tx.execute<typeof mediaDerivatives.$inferSelect>(sql`
        UPDATE media_derivatives
        SET
          status = 'processing',
          worker_id = ${workerId},
          lease_token = ${leaseToken},
          lease_expires_at = NOW() + (${leaseSeconds} * INTERVAL '1 second'),
          attempt = attempt + 1,
          started_at = COALESCE(started_at, NOW()),
          error_code = NULL,
          error_message = NULL,
          updated_at = NOW()
        WHERE id = ${derivId}
          AND status = 'queued'
        RETURNING *
      `);

      const [derivRow] = await tx
        .select()
        .from(mediaDerivatives)
        .where(eq(mediaDerivatives.id, derivId))
        .limit(1);
      if (!derivRow || claimedRes.rows.length === 0) {
        await this.resourceSlots.releaseSlot(tx, {
          ownerJobId: derivId,
          workerId,
          leaseToken
        });
        return null;
      }

      const [assetRow] = await tx
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, derivRow.sourceAssetId))
        .limit(1);
      if (!assetRow) {
        await this.resourceSlots.releaseSlot(tx, {
          ownerJobId: derivId,
          workerId,
          leaseToken
        });
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Parent asset not found for derivative');
      }

      return {
        derivative: serializeMediaDerivative(derivRow),
        asset: assetRow,
        leaseToken
      };
    });
  }

  async completeDerivativeJob(
    derivativeId: string,
    workerId: string,
    leaseToken: string,
    completed: {
      storageKey: string;
      mimeType: string;
      byteSize: number;
      sha256: string;
    }
  ): Promise<MediaDerivative> {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(mediaDerivatives)
          .where(eq(mediaDerivatives.id, derivativeId))
          .limit(1);
        if (!row) {
          throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Derivative not found');
        }
        if (row.status === 'cancelled') {
          throw new AppError(409, 'DERIVATIVE_CANCELLED', 'Derivative job was cancelled');
        }
        await this.resourceSlots.assertActiveSlotLease(tx, {
          ownerJobId: derivativeId,
          workerId,
          leaseToken
        });
        if (
          row.status !== 'processing' ||
          row.workerId !== workerId ||
          row.leaseToken !== leaseToken
        ) {
          throw new AppError(409, 'LEASE_LOST', 'Worker no longer holds derivative lease');
        }

        const updatedRes = await tx.execute<typeof mediaDerivatives.$inferSelect>(sql`
          UPDATE media_derivatives
          SET
            status = 'ready',
            storage_key = ${completed.storageKey},
            mime_type = ${completed.mimeType},
            byte_size = ${completed.byteSize},
            sha256 = ${completed.sha256},
            lease_token = NULL,
            lease_expires_at = NULL,
            error_code = NULL,
            error_message = NULL,
            finished_at = NOW(),
            updated_at = NOW()
          WHERE id = ${derivativeId}
            AND status = 'processing'
            AND worker_id = ${workerId}
            AND lease_token = ${leaseToken}
          RETURNING *
        `);

        if (updatedRes.rows.length === 0) {
          throw new AppError(409, 'LEASE_LOST', 'Derivative lease was lost before commit');
        }

        await this.resourceSlots.releaseSlot(tx, {
          ownerJobId: derivativeId,
          workerId,
          leaseToken
        });

        const [saved] = await tx
          .select()
          .from(mediaDerivatives)
          .where(eq(mediaDerivatives.id, derivativeId))
          .limit(1);
        return serializeMediaDerivative(saved!);
      });
    } catch (err) {
      // Never leave orphan files behind if commit/lease fencing failed
      await this.mediaStorage.unlinkIfExists(completed.storageKey);
      throw err;
    }
  }

  async failDerivativeJob(
    derivativeId: string,
    workerId: string,
    leaseToken: string,
    errorCode: string,
    errorMessage: string
  ): Promise<MediaDerivative> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(mediaDerivatives)
        .where(eq(mediaDerivatives.id, derivativeId))
        .limit(1);
      if (!row) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Derivative not found');
      }
      if (row.status === 'cancelled') {
        throw new AppError(409, 'DERIVATIVE_CANCELLED', 'Derivative job was cancelled');
      }
      if (
        row.status !== 'processing' ||
        row.workerId !== workerId ||
        row.leaseToken !== leaseToken
      ) {
        throw new AppError(409, 'LEASE_LOST', 'Worker no longer holds derivative lease');
      }

      await tx.execute(sql`
        UPDATE media_derivatives
        SET
          status = 'failed',
          lease_token = NULL,
          lease_expires_at = NULL,
          error_code = ${errorCode},
          error_message = ${errorMessage},
          finished_at = NOW(),
          updated_at = NOW()
        WHERE id = ${derivativeId}
          AND lease_token = ${leaseToken}
      `);

      await this.resourceSlots.releaseSlot(tx, {
        ownerJobId: derivativeId,
        workerId,
        leaseToken
      });

      const [saved] = await tx
        .select()
        .from(mediaDerivatives)
        .where(eq(mediaDerivatives.id, derivativeId))
        .limit(1);
      return serializeMediaDerivative(saved!);
    });
  }

  async processDerivativeJobById(
    derivativeId: string,
    workerId = 'api-inline-derivative'
  ): Promise<MediaDerivative | null> {
    const claimed = await this.claimDerivativeJob(workerId, { derivativeId });
    if (!claimed) {
      return null;
    }

    const { derivative, asset, leaseToken } = claimed;
    if (derivative.derivative_kind !== 'thumbnail' && derivative.derivative_kind !== 'preview') {
      return this.failDerivativeJob(
        derivativeId,
        workerId,
        leaseToken,
        'UNSUPPORTED_DERIVATIVE_KIND',
        `Automatic worker generation not implemented for ${derivative.derivative_kind}`
      );
    }

    const srcAbsPath = this.mediaStorage.resolveAbsolutePath(asset.storageKey);
    const tempOutPath = this.mediaStorage.createTempFilePath(derivativeId, 'webp');
    const maxDim =
      typeof derivative.parameters?.max_dim === 'number'
        ? Number(derivative.parameters.max_dim)
        : undefined;

    try {
      const gen = await this.probeRunner.generateDerivative(
        srcAbsPath,
        tempOutPath,
        derivative.derivative_kind,
        asset.mimeType,
        maxDim
      );
      if (!gen.ok) {
        await this.mediaStorage.unlinkAbsoluteIfExists(tempOutPath);
        return this.failDerivativeJob(
          derivativeId,
          workerId,
          leaseToken,
          gen.error_code,
          gen.error_message
        );
      }

      const targetKey = this.mediaStorage.buildDerivativeKey(
        derivativeId,
        derivative.derivative_kind,
        'webp'
      );
      const moved = await this.mediaStorage.writeDerivativeFromTempAtomic(tempOutPath, targetKey);
      return await this.completeDerivativeJob(derivativeId, workerId, leaseToken, {
        storageKey: targetKey,
        mimeType: gen.mime_type,
        byteSize: moved.byteSize,
        sha256: moved.sha256
      });
    } catch (err) {
      await this.mediaStorage.unlinkAbsoluteIfExists(tempOutPath);
      if (
        err instanceof AppError &&
        (err.code === 'LEASE_LOST' || err.code === 'DERIVATIVE_CANCELLED')
      ) {
        throw err;
      }
      return this.failDerivativeJob(
        derivativeId,
        workerId,
        leaseToken,
        'DERIVATIVE_GENERATION_FAILED',
        err instanceof Error ? err.message : 'Derivative processing error'
      );
    }
  }

  async retryDerivative(
    asset: typeof mediaAssets.$inferSelect,
    derivativeId: string
  ): Promise<MediaDerivative> {
    this.requireVerifiedMediaAsset(asset);
    const [existing] = await this.db
      .select()
      .from(mediaDerivatives)
      .where(
        and(eq(mediaDerivatives.id, derivativeId), eq(mediaDerivatives.sourceAssetId, asset.id))
      )
      .limit(1);
    if (!existing) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Derivative not found');
    }
    if (existing.status !== 'failed' && existing.status !== 'cancelled') {
      throw new AppError(
        409,
        'INVALID_DERIVATIVE_STATE',
        `Cannot retry derivative in status=${existing.status}`
      );
    }

    const [updated] = await this.db
      .update(mediaDerivatives)
      .set({
        status: 'queued',
        workerId: null,
        leaseToken: null,
        leaseExpiresAt: null,
        errorCode: null,
        errorMessage: null,
        startedAt: null,
        finishedAt: null,
        updatedAt: new Date()
      })
      .where(eq(mediaDerivatives.id, derivativeId))
      .returning();

    return serializeMediaDerivative(updated!);
  }

  async cancelDerivative(
    asset: typeof mediaAssets.$inferSelect,
    derivativeId: string
  ): Promise<MediaDerivative> {
    const [existing] = await this.db
      .select()
      .from(mediaDerivatives)
      .where(
        and(eq(mediaDerivatives.id, derivativeId), eq(mediaDerivatives.sourceAssetId, asset.id))
      )
      .limit(1);
    if (!existing) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Derivative not found');
    }
    if (existing.status === 'ready') {
      throw new AppError(
        409,
        'INVALID_DERIVATIVE_STATE',
        'Cannot cancel an already ready derivative'
      );
    }

    const updated = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(mediaDerivatives)
        .set({
          status: 'cancelled',
          workerId: null,
          leaseToken: null,
          leaseExpiresAt: null,
          finishedAt: new Date(),
          updatedAt: new Date()
        })
        .where(eq(mediaDerivatives.id, derivativeId))
        .returning();

      await this.resourceSlots.releaseSlot(tx, { ownerJobId: derivativeId });
      return row!;
    });

    await this.mediaStorage.unlinkIfExists(existing.storageKey);
    return serializeMediaDerivative(updated);
  }

  async updateRetentionPolicy(
    asset: typeof mediaAssets.$inferSelect,
    actorUserId: string,
    input: {
      retentionMode: RetentionMode;
      retentionExpiresAt?: string | null;
      reason?: string;
    }
  ): Promise<MediaAsset> {
    if (asset.state === 'purged' || asset.state === 'deleted') {
      throw new AppError(410, 'ASSET_PURGED', 'Cannot modify retention of a purged asset');
    }

    let expiresAt: Date | null = null;
    if (input.retentionExpiresAt) {
      const parsed = Date.parse(input.retentionExpiresAt);
      if (Number.isNaN(parsed)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid retention_expires_at timestamp');
      }
      expiresAt = new Date(parsed);
    }

    const updated = await this.db.transaction(async (tx) => {
      const [saved] = await tx
        .update(mediaAssets)
        .set({
          retentionMode: input.retentionMode,
          retentionExpiresAt: expiresAt
        })
        .where(eq(mediaAssets.id, asset.id))
        .returning();

      await this.recordRetentionEvent(tx, {
        workspaceId: asset.workspaceId,
        assetId: asset.id,
        eventType: 'asset.retention_updated',
        actorUserId,
        previousState: asset.retentionMode,
        newState: input.retentionMode,
        details: {
          retention_expires_at: expiresAt ? expiresAt.toISOString() : null,
          ...(input.reason ? { reason: input.reason } : {})
        }
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: asset.workspaceId,
        actorUserId,
        action: 'media.asset.retention_updated',
        resourceType: 'media_asset',
        resourceId: asset.id,
        detailsJson: {
          retention_mode: input.retentionMode,
          retention_expires_at: expiresAt ? expiresAt.toISOString() : null
        }
      });

      return saved!;
    });

    const holdMap = await this.getActiveHoldCountMap([updated.id]);
    return serializeMediaAsset(updated, { activeHoldCount: holdMap.get(updated.id) ?? 0 });
  }

  async listRetentionHolds(assetId: string): Promise<RetentionHold[]> {
    const rows = await this.db
      .select()
      .from(mediaRetentionHolds)
      .where(eq(mediaRetentionHolds.assetId, assetId))
      .orderBy(desc(mediaRetentionHolds.createdAt));
    return rows.map(serializeRetentionHold);
  }

  async createRetentionHold(
    asset: typeof mediaAssets.$inferSelect,
    actorUserId: string,
    input: { holdKind: RetentionHold['hold_kind']; reason: string }
  ): Promise<RetentionHold> {
    if (asset.state === 'purged' || asset.state === 'deleted') {
      throw new AppError(410, 'ASSET_PURGED', 'Cannot place retention hold on a purged asset');
    }

    const holdId = `hold_${crypto.randomUUID()}`;
    const created = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(mediaRetentionHolds)
        .values({
          id: holdId,
          workspaceId: asset.workspaceId,
          assetId: asset.id,
          holdKind: input.holdKind,
          reason: input.reason,
          placedByUserId: actorUserId
        })
        .returning();

      await this.recordRetentionEvent(tx, {
        workspaceId: asset.workspaceId,
        assetId: asset.id,
        eventType: 'asset.hold_placed',
        actorUserId,
        details: { hold_id: holdId, hold_kind: input.holdKind, reason: input.reason }
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: asset.workspaceId,
        actorUserId,
        action: 'media.retention_hold.placed',
        resourceType: 'media_asset',
        resourceId: asset.id,
        detailsJson: { hold_id: holdId, hold_kind: input.holdKind }
      });

      return row!;
    });

    return serializeRetentionHold(created);
  }

  async releaseRetentionHold(
    asset: typeof mediaAssets.$inferSelect,
    holdId: string,
    actorUserId: string,
    releaseReason: string
  ): Promise<RetentionHold> {
    const updated = await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(mediaRetentionHolds)
        .where(and(eq(mediaRetentionHolds.id, holdId), eq(mediaRetentionHolds.assetId, asset.id)))
        .limit(1);
      if (!existing) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Retention hold not found');
      }
      if (existing.releasedAt !== null) {
        return existing;
      }

      const [row] = await tx
        .update(mediaRetentionHolds)
        .set({
          releasedAt: new Date(),
          releasedByUserId: actorUserId,
          releaseReason
        })
        .where(eq(mediaRetentionHolds.id, holdId))
        .returning();

      await this.recordRetentionEvent(tx, {
        workspaceId: asset.workspaceId,
        assetId: asset.id,
        eventType: 'asset.hold_released',
        actorUserId,
        details: { hold_id: holdId, release_reason: releaseReason }
      });

      return row!;
    });

    return serializeRetentionHold(updated);
  }

  async listRetentionEvents(assetId: string): Promise<RetentionEvent[]> {
    const rows = await this.db
      .select()
      .from(mediaRetentionEvents)
      .where(eq(mediaRetentionEvents.assetId, assetId))
      .orderBy(asc(mediaRetentionEvents.createdAt));
    return rows.map(serializeRetentionEvent);
  }

  /** Independently inspects all 6 safe-deletion blocker classes for an asset. */
  async inspectDeletionBlockers(
    db: DbExecutor,
    asset: typeof mediaAssets.$inferSelect
  ): Promise<DeletionBlocker[]> {
    const blockers: DeletionBlocker[] = [];

    // 1. Active analysis jobs
    const activeJobRows = await db.execute<{ id: string; state: string }>(sql`
      SELECT j.id, j.state
      FROM analysis_jobs j
      INNER JOIN job_inputs ji ON ji.job_id = j.id
      WHERE ji.media_asset_id = ${asset.id}
        AND j.state IN ('queued', 'leased', 'running', 'retry_wait')
    `);
    for (const row of activeJobRows.rows) {
      blockers.push({
        blocker_class: 'active_job',
        resource_id: row.id,
        summary: `Active analysis job (${row.state})`
      });
    }

    // 2. Historical analysis results (plus downstream reviews/measurements provenance)
    const historicalResultRows = await db.execute<{ id: string; status: string }>(sql`
      SELECT r.id, r.status
      FROM analysis_results r
      INNER JOIN job_inputs ji ON ji.job_id = r.job_id
      WHERE ji.media_asset_id = ${asset.id}
    `);
    for (const row of historicalResultRows.rows) {
      blockers.push({
        blocker_class: 'historical_analysis',
        resource_id: row.id,
        summary: `Historical analysis result (${row.status})`
      });
    }

    // 3. Published datasets (via registered P17/external DeletionBlockerProvider)
    for (const provider of this.blockerProviders) {
      const provided = await provider.findBlockers(db, asset.id);
      blockers.push(...provided);
    }

    // 4. Annotations (directly referencing asset_id or via job_inputs -> results)
    const annotationRows = await db.execute<{ id: string }>(sql`
      SELECT DISTINCT a.id
      FROM annotations a
      LEFT JOIN analysis_results r ON r.id = a.result_id
      LEFT JOIN job_inputs ji ON ji.job_id = r.job_id
      WHERE a.media_asset_id = ${asset.id}
         OR ji.media_asset_id = ${asset.id}
    `);
    for (const row of annotationRows.rows) {
      blockers.push({
        blocker_class: 'annotation',
        resource_id: row.id,
        summary: 'Collaborative annotation referencing asset'
      });
    }

    // 5. Export artifacts referencing results derived from this asset
    const exportRows = await db.execute<{ id: string; format: string }>(sql`
      SELECT DISTINCT e.id, e.format
      FROM export_artifacts e
      INNER JOIN analysis_results r ON r.id = e.result_id
      INNER JOIN job_inputs ji ON ji.job_id = r.job_id
      WHERE ji.media_asset_id = ${asset.id}
    `);
    for (const row of exportRows.rows) {
      blockers.push({
        blocker_class: 'export_artifact',
        resource_id: row.id,
        summary: `Export artifact (${row.format}) referencing asset provenance`
      });
    }

    // 6. Active retention holds or unexpired retention_expires_at
    const activeHolds = await db
      .select({ id: mediaRetentionHolds.id, holdKind: mediaRetentionHolds.holdKind })
      .from(mediaRetentionHolds)
      .where(
        and(eq(mediaRetentionHolds.assetId, asset.id), isNull(mediaRetentionHolds.releasedAt))
      );
    for (const hold of activeHolds) {
      blockers.push({
        blocker_class: 'retention_hold',
        resource_id: hold.id,
        summary: `Active ${hold.holdKind} retention hold`
      });
    }

    if (asset.retentionExpiresAt && asset.retentionExpiresAt.getTime() > Date.now()) {
      blockers.push({
        blocker_class: 'retention_hold',
        resource_id: asset.id,
        summary: `Unexpired retention policy until ${asset.retentionExpiresAt.toISOString()}`
      });
    }

    return blockers;
  }

  async checkDeletion(asset: typeof mediaAssets.$inferSelect): Promise<DeletionCheckResponse> {
    const blockers = await this.inspectDeletionBlockers(this.db, asset);
    const hasActiveJobs = blockers.some((b) => b.blocker_class === 'active_job');
    return {
      asset_id: asset.id,
      state: asset.state,
      can_soft_delete:
        asset.state !== 'purged' && asset.state !== 'deleted' && blockers.length === 0,
      can_owner_force_purge:
        asset.state !== 'purged' && asset.state !== 'deleted' && !hasActiveJobs,
      blockers
    };
  }

  async deleteAssetSafe(
    asset: typeof mediaAssets.$inferSelect,
    actorUserId: string,
    role: WorkspaceRole,
    input: SafeDeleteRequest
  ): Promise<SafeDeleteResponse> {
    if (asset.state === 'purged' || asset.state === 'deleted') {
      return {
        asset: serializeMediaAsset(asset),
        outcome: 'already_purged'
      };
    }

    const forceException = input.force_exception === true;

    if (forceException) {
      if (role !== 'owner') {
        throw new AppError(
          403,
          'OWNER_EXCEPTION_REQUIRED',
          'Forced provenance-impacting purge requires explicit workspace owner authorization'
        );
      }
      if (!input.force_reason || input.force_reason.trim().length < 10) {
        throw new AppError(
          400,
          'FORCE_REASON_REQUIRED',
          'Owner forced purge requires a documented force_reason (minimum 10 characters)'
        );
      }
      if (input.acknowledge_provenance_impact !== true) {
        throw new AppError(
          400,
          'PROVENANCE_ACKNOWLEDGEMENT_REQUIRED',
          'Owner forced purge requires acknowledge_provenance_impact: true'
        );
      }

      const blockers = await this.inspectDeletionBlockers(this.db, asset);
      const activeJobs = blockers.filter((b) => b.blocker_class === 'active_job');
      if (activeJobs.length > 0) {
        throw new AppError(
          409,
          'DELETION_BLOCKED_BY_REFERENCES',
          'Cancel active jobs before purge',
          {
            blockers: activeJobs
          }
        );
      }

      const derivRows = await this.db
        .select()
        .from(mediaDerivatives)
        .where(eq(mediaDerivatives.sourceAssetId, asset.id));

      const purgedAsset = await this.db.transaction(async (tx) => {
        const previousState = asset.state;
        const [saved] = await tx
          .execute<typeof mediaAssets.$inferSelect>(sql`
          UPDATE media_assets
          SET
            state = 'purged',
            purged_at = NOW(),
            purged_by_user_id = ${actorUserId},
            purge_exception_reason = ${input.force_reason!.trim()},
            quarantine_storage_key = NULL
          WHERE id = ${asset.id}
          RETURNING *
        `)
          .then(async () =>
            tx.select().from(mediaAssets).where(eq(mediaAssets.id, asset.id)).limit(1)
          );

        await this.recordRetentionEvent(tx, {
          workspaceId: asset.workspaceId,
          assetId: asset.id,
          eventType: 'asset.purged_by_owner_exception',
          actorUserId,
          previousState,
          newState: 'purged',
          details: {
            force_reason: input.force_reason!.trim(),
            bypassed_blocker_classes: Array.from(new Set(blockers.map((b) => b.blocker_class))),
            bypassed_blocker_count: blockers.length
          }
        });

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: asset.workspaceId,
          actorUserId,
          action: 'media.asset.purged_by_owner_exception',
          resourceType: 'media_asset',
          resourceId: asset.id,
          detailsJson: {
            force_reason: input.force_reason!.trim(),
            bypassed_blocker_count: blockers.length,
            sha256: asset.sha256
          }
        });

        for (const hook of this.purgeExceptionHooks) {
          await hook.onAssetPurgedByException(tx, {
            asset,
            actorUserId,
            forceReason: input.force_reason!.trim()
          });
        }

        return saved!;
      });

      await this.mediaStorage.unlinkIfExists(asset.storageKey);
      await this.mediaStorage.unlinkIfExists(asset.quarantineStorageKey);
      for (const deriv of derivRows) {
        await this.mediaStorage.unlinkIfExists(deriv.storageKey);
      }

      return {
        asset: serializeMediaAsset(purgedAsset),
        outcome: 'purged_by_owner_exception'
      };
    }

    if (asset.state === 'soft_deleted') {
      return {
        asset: serializeMediaAsset(asset),
        outcome: 'already_soft_deleted'
      };
    }

    const blockers = await this.inspectDeletionBlockers(this.db, asset);
    if (blockers.length > 0) {
      throw new AppError(
        409,
        'DELETION_BLOCKED_BY_REFERENCES',
        'Media asset cannot be deleted while active references, provenance records, or holds exist',
        { blockers }
      );
    }

    const softDeleted = await this.db.transaction(async (tx) => {
      const previousState = asset.state;
      await tx.execute(sql`
        UPDATE media_assets
        SET
          state = 'soft_deleted',
          soft_deleted_at = NOW(),
          soft_deleted_by_user_id = ${actorUserId},
          soft_delete_reason = ${input.reason ?? 'User requested soft deletion'},
          purge_eligible_at = NOW() + (${this.softDeleteGraceSeconds} * INTERVAL '1 second')
        WHERE id = ${asset.id}
      `);

      const [saved] = await tx
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, asset.id))
        .limit(1);

      await this.recordRetentionEvent(tx, {
        workspaceId: asset.workspaceId,
        assetId: asset.id,
        eventType: 'asset.soft_deleted',
        actorUserId,
        previousState,
        newState: 'soft_deleted',
        details: {
          reason: input.reason ?? null,
          grace_seconds: this.softDeleteGraceSeconds
        }
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: asset.workspaceId,
        actorUserId,
        action: 'media.asset.soft_deleted',
        resourceType: 'media_asset',
        resourceId: asset.id,
        detailsJson: { reason: input.reason ?? null }
      });

      return saved!;
    });

    return {
      asset: serializeMediaAsset(softDeleted),
      outcome: 'soft_deleted'
    };
  }

  async restoreSoftDeletedAsset(
    asset: typeof mediaAssets.$inferSelect,
    actorUserId: string,
    role: WorkspaceRole,
    reason?: string
  ): Promise<MediaAsset> {
    if (role !== 'owner' && role !== 'admin') {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Only workspace owners or admins can restore soft-deleted media assets'
      );
    }
    if (asset.state === 'purged' || asset.purgedAt !== null) {
      throw new AppError(
        410,
        'ASSET_PURGED',
        'Physically purged assets cannot be restored; only tombstone and audit records remain'
      );
    }
    if (asset.state !== 'soft_deleted') {
      throw new AppError(409, 'ASSET_NOT_SOFT_DELETED', 'Only soft_deleted assets can be restored');
    }

    const exists = await this.mediaStorage.exists(asset.storageKey);
    if (!exists) {
      throw new AppError(
        409,
        'ORIGINAL_FILE_MISSING',
        'Original file is no longer present on storage and cannot be restored'
      );
    }
    const verified = await this.mediaStorage.hashStoredFile(asset.storageKey);
    if (verified.sha256 !== asset.sha256) {
      throw new AppError(
        409,
        'ORIGINAL_HASH_MISMATCH',
        'Original file SHA-256 mismatch prevented safe restoration'
      );
    }

    const restored = await this.db.transaction(async (tx) => {
      const [saved] = await tx
        .update(mediaAssets)
        .set({
          state: 'ready',
          softDeletedAt: null,
          softDeletedByUserId: null,
          softDeleteReason: null,
          purgeEligibleAt: null
        })
        .where(eq(mediaAssets.id, asset.id))
        .returning();

      await this.recordRetentionEvent(tx, {
        workspaceId: asset.workspaceId,
        assetId: asset.id,
        eventType: 'asset.restored',
        actorUserId,
        previousState: 'soft_deleted',
        newState: 'ready',
        details: { ...(reason ? { reason } : {}) }
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: asset.workspaceId,
        actorUserId,
        action: 'media.asset.restored',
        resourceType: 'media_asset',
        resourceId: asset.id,
        detailsJson: { ...(reason ? { reason } : {}) }
      });

      return saved!;
    });

    return serializeMediaAsset(restored);
  }

  async purgeAssetIfEligible(
    asset: typeof mediaAssets.$inferSelect,
    actorUserId: string | null,
    opts?: { bypassGraceWindow?: boolean }
  ): Promise<{ purged: boolean; reason?: string; asset: MediaAsset }> {
    if (asset.state === 'purged') {
      return { purged: false, reason: 'already_purged', asset: serializeMediaAsset(asset) };
    }
    if (asset.state !== 'soft_deleted') {
      throw new AppError(
        409,
        'ASSET_NOT_SOFT_DELETED',
        'Asset must be in soft_deleted state before governed purge'
      );
    }
    if (
      !opts?.bypassGraceWindow &&
      asset.purgeEligibleAt &&
      asset.purgeEligibleAt.getTime() > Date.now()
    ) {
      throw new AppError(
        409,
        'PURGE_GRACE_WINDOW_ACTIVE',
        `Asset is inside soft-delete recovery grace window until ${asset.purgeEligibleAt.toISOString()}`
      );
    }

    const blockers = await this.inspectDeletionBlockers(this.db, asset);
    if (blockers.length > 0) {
      throw new AppError(
        409,
        'DELETION_BLOCKED_BY_REFERENCES',
        'Cannot physically purge asset while references or holds remain active',
        { blockers }
      );
    }

    const derivRows = await this.db
      .select()
      .from(mediaDerivatives)
      .where(eq(mediaDerivatives.sourceAssetId, asset.id));

    await this.mediaStorage.unlinkIfExists(asset.storageKey);
    await this.mediaStorage.unlinkIfExists(asset.quarantineStorageKey);
    for (const deriv of derivRows) {
      await this.mediaStorage.unlinkIfExists(deriv.storageKey);
    }

    const purged = await this.db.transaction(async (tx) => {
      await tx.execute(sql`
        UPDATE media_assets
        SET
          state = 'purged',
          purged_at = NOW(),
          purged_by_user_id = ${actorUserId},
          quarantine_storage_key = NULL
        WHERE id = ${asset.id}
      `);

      const [saved] = await tx
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, asset.id))
        .limit(1);

      await this.recordRetentionEvent(tx, {
        workspaceId: asset.workspaceId,
        assetId: asset.id,
        eventType: 'asset.purged',
        actorUserId,
        previousState: 'soft_deleted',
        newState: 'purged',
        details: {
          unlinked_derivatives: derivRows.length,
          sha256: asset.sha256
        }
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: asset.workspaceId,
        actorUserId,
        action: 'media.asset.purged',
        resourceType: 'media_asset',
        resourceId: asset.id,
        detailsJson: { sha256: asset.sha256, tombstone_preserved: true }
      });

      return saved!;
    });

    return { purged: true, asset: serializeMediaAsset(purged) };
  }

  async purgeDueSoftDeletedAssets(limit = 50): Promise<number> {
    const dueRows = await this.db
      .select()
      .from(mediaAssets)
      .where(
        and(eq(mediaAssets.state, 'soft_deleted'), lte(mediaAssets.purgeEligibleAt, new Date()))
      )
      .limit(limit);

    let purgedCount = 0;
    for (const row of dueRows) {
      try {
        const res = await this.purgeAssetIfEligible(row, null, { bypassGraceWindow: false });
        if (res.purged) {
          purgedCount += 1;
        }
      } catch {
        // Leave blocked or anomaly assets intact for inspection
      }
    }
    return purgedCount;
  }

  async backfillLegacyUnverifiedAssets(limit = 200): Promise<{
    scanned: number;
    verified: number;
    failed: number;
  }> {
    const rows = await this.db
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.state, 'ready'), isNull(mediaAssets.verifiedProbedAt)))
      .orderBy(asc(mediaAssets.ingestedAt))
      .limit(limit);

    let verified = 0;
    let failed = 0;
    for (const row of rows) {
      const job = await this.db.transaction(async (tx) =>
        this.enqueueVerificationJob(tx, {
          assetId: row.id,
          workspaceId: row.workspaceId,
          projectId: row.projectId,
          mode: 'legacy_in_place',
          requestedByUserId: null
        })
      );
      const outcome = await this.processVerificationJobById(job.id, 'cli-backfill-prober');
      if (outcome?.asset.verification_status === 'verified') {
        verified += 1;
      } else {
        failed += 1;
      }
    }

    return { scanned: rows.length, verified, failed };
  }
}
