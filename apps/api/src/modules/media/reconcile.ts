import { and, eq, inArray, isNotNull, isNull, lt, ne, notInArray } from 'drizzle-orm';
import type { AppDb } from '../../db/client.js';
import {
  mediaAssets,
  mediaDerivatives,
  mediaVerificationJobs,
  uploadSessions
} from '../../db/schema.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';
import type { MediaLifecycleService } from './media-lifecycle.service.js';

export interface ReconcileOptions {
  dryRun?: boolean;
  now?: Date;
  mediaLifecycle?: MediaLifecycleService;
  /** Grace window before an in-progress `finalizing` upload or orphan `.tmp` file is reclaimed. */
  staleFinalizingGraceMs?: number;
}

export interface ReconcileReport {
  expiredUploads: number;
  recoveredStaleFinalizing: number;
  removedOrphanTempFiles: number;
  orphanKeys: string[];
  missingDbKeys: string[];
  removedOrphanKeys: string[];
  recoveredPromotions: string[];
  flaggedIntegrityAnomalies: string[];
  enqueuedMissingDerivatives: number;
  legacyUnverifiedCount: number;
}

/**
 * Expire overdue open uploads, reclaim stale `finalizing` sessions & orphaned `.tmp` files,
 * reconcile quarantine/originals/derivatives against PostgreSQL, recover incomplete quarantine
 * promotions, and flag storage anomalies without silent corruption.
 */
export async function reconcileMediaStorage(
  db: AppDb,
  mediaStorage: MediaStorageAdapter,
  opts: ReconcileOptions = {}
): Promise<ReconcileReport> {
  const dryRun = opts.dryRun ?? true;
  const now = opts.now ?? new Date();
  const staleGraceMs = opts.staleFinalizingGraceMs ?? 15 * 60 * 1000;
  const staleCutoff = new Date(now.getTime() - staleGraceMs);

  const expiredRows = await db
    .select({ id: uploadSessions.id })
    .from(uploadSessions)
    .where(and(eq(uploadSessions.state, 'open'), lt(uploadSessions.expiresAt, now)));

  if (!dryRun) {
    for (const row of expiredRows) {
      await db
        .update(uploadSessions)
        .set({ state: 'expired' })
        .where(and(eq(uploadSessions.id, row.id), eq(uploadSessions.state, 'open')));
      await mediaStorage.cleanupUploadStaging(row.id);
    }
  }

  // P75: recover upload sessions stuck in `finalizing` beyond the grace window (e.g. API crash)
  const staleFinalizingRows = await db
    .select({
      id: uploadSessions.id,
      assetId: uploadSessions.assetId,
      expiresAt: uploadSessions.expiresAt,
      createdAt: uploadSessions.createdAt,
      finalizingStartedAt: uploadSessions.finalizingStartedAt
    })
    .from(uploadSessions)
    .where(eq(uploadSessions.state, 'finalizing'));

  let recoveredStaleFinalizing = 0;
  for (const row of staleFinalizingRows) {
    const refTime = row.finalizingStartedAt ?? row.createdAt;
    if (refTime.getTime() > staleCutoff.getTime()) {
      continue;
    }
    recoveredStaleFinalizing += 1;
    if (!dryRun) {
      if (row.assetId) {
        await db
          .update(uploadSessions)
          .set({ state: 'completed', finalizingStartedAt: null })
          .where(and(eq(uploadSessions.id, row.id), eq(uploadSessions.state, 'finalizing')));
      } else {
        const nextState = row.expiresAt.getTime() <= now.getTime() ? 'expired' : 'open';
        await db
          .update(uploadSessions)
          .set({ state: nextState, finalizingStartedAt: null })
          .where(and(eq(uploadSessions.id, row.id), eq(uploadSessions.state, 'finalizing')));
        if (nextState === 'expired') {
          await mediaStorage.cleanupUploadStaging(row.id);
        }
      }
    }
  }

  const removedOrphanTempFiles =
    !dryRun && mediaStorage.cleanupOrphanTempFiles
      ? await mediaStorage.cleanupOrphanTempFiles(staleGraceMs)
      : 0;

  // Crash recovery: quarantine/verifying asset whose quarantine file was moved to originals/ before DB commit
  const incompletePromotions = await db
    .select()
    .from(mediaAssets)
    .where(inArray(mediaAssets.state, ['quarantined', 'verifying']));

  const recoveredPromotions: string[] = [];
  if (!dryRun && opts.mediaLifecycle) {
    for (const asset of incompletePromotions) {
      const qExists = asset.quarantineStorageKey
        ? await mediaStorage.exists(asset.quarantineStorageKey)
        : false;
      const origExists = await mediaStorage.exists(asset.storageKey);
      if (!qExists && origExists) {
        const job = await db.transaction(async (tx) =>
          opts.mediaLifecycle!.enqueueVerificationJob(tx, {
            assetId: asset.id,
            workspaceId: asset.workspaceId,
            projectId: asset.projectId,
            mode: 'quarantine_promote',
            requestedByUserId: null
          })
        );
        const outcome = await opts.mediaLifecycle.processVerificationJobById(
          job.id,
          'reconcile-recovery'
        );
        if (outcome?.asset.verification_status === 'verified') {
          recoveredPromotions.push(asset.id);
        }
      }
    }
  }

  const activeAssets = await db
    .select({
      id: mediaAssets.id,
      workspaceId: mediaAssets.workspaceId,
      state: mediaAssets.state,
      storageKey: mediaAssets.storageKey,
      quarantineStorageKey: mediaAssets.quarantineStorageKey,
      verifiedProbedAt: mediaAssets.verifiedProbedAt
    })
    .from(mediaAssets)
    .where(notInArray(mediaAssets.state, ['deleted', 'purged']));

  const readyDerivatives = await db
    .select({ storageKey: mediaDerivatives.storageKey })
    .from(mediaDerivatives)
    .innerJoin(mediaAssets, eq(mediaDerivatives.sourceAssetId, mediaAssets.id))
    .where(
      and(
        notInArray(mediaAssets.state, ['deleted', 'purged']),
        isNotNull(mediaDerivatives.storageKey)
      )
    );

  const dbKeys = new Set<string>();
  for (const a of activeAssets) {
    if (a.state === 'quarantined' || a.state === 'verifying' || a.state === 'verification_failed') {
      if (a.quarantineStorageKey) {
        dbKeys.add(a.quarantineStorageKey);
      }
      if (await mediaStorage.exists(a.storageKey)) {
        dbKeys.add(a.storageKey);
      }
    } else {
      dbKeys.add(a.storageKey);
    }
  }
  for (const d of readyDerivatives) {
    if (d.storageKey) {
      dbKeys.add(d.storageKey);
    }
  }

  const diskKeys = [
    ...(await mediaStorage.listStoredKeys('originals')),
    ...(await mediaStorage.listStoredKeys('derivatives')),
    ...(await mediaStorage.listStoredKeys('quarantine'))
  ];
  const diskSet = new Set(diskKeys);

  const orphanKeys = diskKeys.filter((key) => !dbKeys.has(key));
  const missingDbKeys = [...dbKeys].filter((key) => !diskSet.has(key));
  const removedOrphanKeys: string[] = [];

  if (!dryRun) {
    for (const orphan of orphanKeys) {
      await mediaStorage.delete(orphan);
      removedOrphanKeys.push(orphan);
    }
  }

  // Flag ready assets whose original is missing on disk as integrity anomaly (do not auto-delete!)
  const flaggedIntegrityAnomalies: string[] = [];
  for (const a of activeAssets) {
    if ((a.state === 'ready' || a.state === 'soft_deleted') && !diskSet.has(a.storageKey)) {
      flaggedIntegrityAnomalies.push(a.id);
      if (!dryRun) {
        await db
          .update(mediaAssets)
          .set({ integrityAnomalyCode: 'MISSING_ORIGINAL_ON_DISK' })
          .where(eq(mediaAssets.id, a.id));
        if (opts.mediaLifecycle) {
          await opts.mediaLifecycle.recordRetentionEvent(db, {
            workspaceId: a.workspaceId,
            assetId: a.id,
            eventType: 'asset.integrity_anomaly_detected',
            actorUserId: null,
            previousState: a.state,
            newState: a.state,
            details: { anomaly_code: 'MISSING_ORIGINAL_ON_DISK', storage_key: a.storageKey }
          });
        }
      }
    }
  }

  // Enqueue missing default derivatives for verified ready assets when lifecycle service is available
  let enqueuedMissingDerivatives = 0;
  if (!dryRun && opts.mediaLifecycle) {
    const verifiedReady = await db
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.state, 'ready'), isNotNull(mediaAssets.verifiedProbedAt)));
    for (const asset of verifiedReady) {
      if (diskSet.has(asset.storageKey)) {
        const before = await db
          .select({ id: mediaDerivatives.id })
          .from(mediaDerivatives)
          .where(eq(mediaDerivatives.sourceAssetId, asset.id));
        await opts.mediaLifecycle.ensureDefaultDerivativesForVerifiedAsset(
          asset,
          'reconcile-worker'
        );
        const after = await db
          .select({ id: mediaDerivatives.id })
          .from(mediaDerivatives)
          .where(eq(mediaDerivatives.sourceAssetId, asset.id));
        if (after.length > before.length) {
          enqueuedMissingDerivatives += after.length - before.length;
        }
      }
    }
  }

  const legacyRows = await db
    .select({ id: mediaAssets.id })
    .from(mediaAssets)
    .where(and(eq(mediaAssets.state, 'ready'), isNull(mediaAssets.verifiedProbedAt)));

  // Unused import keep clean
  void ne;
  void mediaVerificationJobs;

  return {
    expiredUploads: expiredRows.length,
    recoveredStaleFinalizing,
    removedOrphanTempFiles,
    orphanKeys,
    missingDbKeys,
    removedOrphanKeys,
    recoveredPromotions,
    flaggedIntegrityAnomalies,
    enqueuedMissingDerivatives,
    legacyUnverifiedCount: legacyRows.length
  };
}
