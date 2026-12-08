import type {
  AnalysisResult,
  AnnotationDraft,
  OfflineSyncOperation
} from '@camera-intel/api-contracts';

export interface CachedResultSnapshot {
  result_id: string;
  workspace_id: string;
  project_id: string;
  result: AnalysisResult;
  draft: AnnotationDraft | null;
  cached_at: string;
}

export interface QueuedOfflineOp {
  id: string;
  workspace_id: string;
  created_at: string;
  op: OfflineSyncOperation;
}

const DB_NAME = 'camera_intel_offline_v1';
const DB_VERSION = 1;
const STORE_CACHE = 'result_cache';
const STORE_QUEUE = 'pending_ops';

const memoryCache = new Map<string, CachedResultSnapshot>();
const memoryQueue = new Map<string, QueuedOfflineOp>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CACHE)) {
        db.createObjectStore(STORE_CACHE, { keyPath: 'result_id' });
      }
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        db.createObjectStore(STORE_QUEUE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open offline IndexedDB'));
  });
}

export async function cacheResultSnapshot(snapshot: CachedResultSnapshot): Promise<void> {
  if (!hasIndexedDb()) {
    memoryCache.set(snapshot.result_id, snapshot);
    return;
  }
  const db = await openOfflineDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CACHE, 'readwrite');
      tx.objectStore(STORE_CACHE).put(snapshot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to cache result snapshot'));
    });
  } finally {
    db.close();
  }
}

export async function getCachedResultSnapshot(
  resultId: string
): Promise<CachedResultSnapshot | null> {
  if (!hasIndexedDb()) {
    return memoryCache.get(resultId) ?? null;
  }
  const db = await openOfflineDb();
  try {
    return await new Promise<CachedResultSnapshot | null>((resolve, reject) => {
      const tx = db.transaction(STORE_CACHE, 'readonly');
      const req = tx.objectStore(STORE_CACHE).get(resultId);
      req.onsuccess = () => resolve((req.result as CachedResultSnapshot | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Failed to read cached snapshot'));
    });
  } finally {
    db.close();
  }
}

export async function enqueuePendingOp(
  workspaceId: string,
  op: OfflineSyncOperation
): Promise<QueuedOfflineOp> {
  const item: QueuedOfflineOp = {
    id: op.client_op_id,
    workspace_id: workspaceId,
    created_at: new Date().toISOString(),
    op
  };

  if (!hasIndexedDb()) {
    memoryQueue.set(item.id, item);
    return item;
  }

  const db = await openOfflineDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      tx.objectStore(STORE_QUEUE).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to enqueue offline operation'));
    });
    return item;
  } finally {
    db.close();
  }
}

export async function listPendingOps(workspaceId: string): Promise<QueuedOfflineOp[]> {
  if (!hasIndexedDb()) {
    return Array.from(memoryQueue.values())
      .filter((item) => item.workspace_id === workspaceId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  const db = await openOfflineDb();
  try {
    const all = await new Promise<QueuedOfflineOp[]>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readonly');
      const req = tx.objectStore(STORE_QUEUE).getAll();
      req.onsuccess = () => resolve((req.result as QueuedOfflineOp[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Failed to list pending operations'));
    });
    return all
      .filter((item) => item.workspace_id === workspaceId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  } finally {
    db.close();
  }
}

export async function removePendingOp(id: string): Promise<void> {
  if (!hasIndexedDb()) {
    memoryQueue.delete(id);
    return;
  }
  const db = await openOfflineDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      tx.objectStore(STORE_QUEUE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to remove pending operation'));
    });
  } finally {
    db.close();
  }
}

export async function clearPendingOps(workspaceId: string): Promise<void> {
  const pending = await listPendingOps(workspaceId);
  for (const item of pending) {
    await removePendingOp(item.id);
  }
}
