import { and, eq, lt, ne } from 'drizzle-orm';
import type { AppDb } from '../../db/client.js';
import { mediaAssets, mediaDerivatives, uploadSessions } from '../../db/schema.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';

export interface ReconcileOptions {
  dryRun?: boolean;
  now?: Date;
}

export interface ReconcileReport {
  expiredUploads: number;
  orphanKeys: string[];
  missingDbKeys: string[];
  removedOrphanKeys: string[];
}

/** Expire overdue open uploads and reconcile filesystem media keys against PostgreSQL records. */
export async function reconcileMediaStorage(
  db: AppDb,
  mediaStorage: MediaStorageAdapter,
  opts: ReconcileOptions = {}
): Promise<ReconcileReport> {
  const dryRun = opts.dryRun ?? true;
  const now = opts.now ?? new Date();

  const expiredRows = await db
    .select({ id: uploadSessions.id })
    .from(uploadSessions)
    .where(and(eq(uploadSessions.state, 'open'), lt(uploadSessions.expiresAt, now)));

  if (!dryRun) {
    for (const row of expiredRows) {
      await db
        .update(uploadSessions)
        .set({ state: 'expired' })
        .where(eq(uploadSessions.id, row.id));
      await mediaStorage.cleanupUploadStaging(row.id);
    }
  }

  const activeAssets = await db
    .select({ storageKey: mediaAssets.storageKey })
    .from(mediaAssets)
    .where(ne(mediaAssets.state, 'deleted'));

  const activeDerivatives = await db
    .select({ storageKey: mediaDerivatives.storageKey })
    .from(mediaDerivatives)
    .innerJoin(mediaAssets, eq(mediaDerivatives.sourceAssetId, mediaAssets.id))
    .where(ne(mediaAssets.state, 'deleted'));

  const dbKeys = new Set<string>([
    ...activeAssets.map((r) => r.storageKey),
    ...activeDerivatives.map((r) => r.storageKey)
  ]);

  const diskKeys = [
    ...(await mediaStorage.listStoredKeys('originals')),
    ...(await mediaStorage.listStoredKeys('derivatives'))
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

  return {
    expiredUploads: expiredRows.length,
    orphanKeys,
    missingDbKeys,
    removedOrphanKeys
  };
}
