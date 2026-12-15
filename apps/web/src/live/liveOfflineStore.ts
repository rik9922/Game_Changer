import type { LiveSession } from '@camera-intel/api-contracts';

export interface CachedLiveSessionSummary {
  session_id: string;
  workspace_id: string;
  project_id: string;
  session: LiveSession;
  cached_at: string;
}

export type LiveOfflineOpType = 'session.stop' | 'session.snapshot_metadata';

export interface LiveOfflineOp {
  id: string;
  workspace_id: string;
  session_id: string;
  op_type: LiveOfflineOpType;
  payload: Record<string, unknown>;
  created_at: string;
}

const DB_NAME = 'camera_intel_live_offline_v1';
const DB_VERSION = 1;
const STORE_CACHE = 'live_session_cache';
const STORE_QUEUE = 'live_pending_ops';

const memoryCache = new Map<string, CachedLiveSessionSummary>();
const memoryQueue = new Map<string, LiveOfflineOp>();

const FORBIDDEN_RAW_FRAME_KEYS = new Set([
  'frameBytes',
  'frame_bytes',
  'rawFrame',
  'raw_frame',
  'videoBlob',
  'video_blob',
  'imageData'
]);

function assertNoRawFramePayload(value: unknown, depth = 0): void {
  if (depth > 4 || value === null || typeof value !== 'object') {
    return;
  }
  if (
    value instanceof Uint8Array ||
    value instanceof ArrayBuffer ||
    (typeof Blob !== 'undefined' && value instanceof Blob)
  ) {
    throw new Error('Raw binary frames/blobs must never be cached in IndexedDB offline storage');
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      assertNoRawFramePayload(item, depth + 1);
    }
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_RAW_FRAME_KEYS.has(k)) {
      throw new Error(`Forbidden raw frame key '${k}' in live offline store`);
    }
    assertNoRawFramePayload(v, depth + 1);
  }
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openLiveOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CACHE)) {
        db.createObjectStore(STORE_CACHE, { keyPath: 'session_id' });
      }
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        db.createObjectStore(STORE_QUEUE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open live offline IndexedDB'));
  });
}

export async function cacheLiveSessionSummary(entry: CachedLiveSessionSummary): Promise<void> {
  assertNoRawFramePayload(entry);
  if (!hasIndexedDb()) {
    memoryCache.set(entry.session_id, entry);
    return;
  }
  const db = await openLiveOfflineDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CACHE, 'readwrite');
      tx.objectStore(STORE_CACHE).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to cache live session summary'));
    });
  } finally {
    db.close();
  }
}

export async function getCachedLiveSessionSummary(
  sessionId: string
): Promise<CachedLiveSessionSummary | null> {
  if (!hasIndexedDb()) {
    return memoryCache.get(sessionId) ?? null;
  }
  const db = await openLiveOfflineDb();
  try {
    return await new Promise<CachedLiveSessionSummary | null>((resolve, reject) => {
      const tx = db.transaction(STORE_CACHE, 'readonly');
      const req = tx.objectStore(STORE_CACHE).get(sessionId);
      req.onsuccess = () => resolve((req.result as CachedLiveSessionSummary | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Failed to read live session summary'));
    });
  } finally {
    db.close();
  }
}

export async function listCachedLiveSessionSummaries(
  workspaceId: string
): Promise<CachedLiveSessionSummary[]> {
  if (!hasIndexedDb()) {
    return Array.from(memoryCache.values())
      .filter((item) => item.workspace_id === workspaceId)
      .sort((a, b) => b.cached_at.localeCompare(a.cached_at));
  }
  const db = await openLiveOfflineDb();
  try {
    const all = await new Promise<CachedLiveSessionSummary[]>((resolve, reject) => {
      const tx = db.transaction(STORE_CACHE, 'readonly');
      const req = tx.objectStore(STORE_CACHE).getAll();
      req.onsuccess = () => resolve((req.result as CachedLiveSessionSummary[] | undefined) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Failed to list live session summaries'));
    });
    return all
      .filter((item) => item.workspace_id === workspaceId)
      .sort((a, b) => b.cached_at.localeCompare(a.cached_at));
  } finally {
    db.close();
  }
}

export async function enqueueLiveOfflineOp(input: {
  id: string;
  workspace_id: string;
  session_id: string;
  op_type: LiveOfflineOpType;
  payload: Record<string, unknown>;
}): Promise<LiveOfflineOp> {
  assertNoRawFramePayload(input.payload);
  const op: LiveOfflineOp = {
    id: input.id,
    workspace_id: input.workspace_id,
    session_id: input.session_id,
    op_type: input.op_type,
    payload: input.payload,
    created_at: new Date().toISOString()
  };

  if (!hasIndexedDb()) {
    memoryQueue.set(op.id, op);
    return op;
  }

  const db = await openLiveOfflineDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      tx.objectStore(STORE_QUEUE).put(op);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to enqueue live offline op'));
    });
    return op;
  } finally {
    db.close();
  }
}

export async function listLiveOfflineOps(workspaceId: string): Promise<LiveOfflineOp[]> {
  if (!hasIndexedDb()) {
    return Array.from(memoryQueue.values())
      .filter((item) => item.workspace_id === workspaceId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  const db = await openLiveOfflineDb();
  try {
    const all = await new Promise<LiveOfflineOp[]>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readonly');
      const req = tx.objectStore(STORE_QUEUE).getAll();
      req.onsuccess = () => resolve((req.result as LiveOfflineOp[] | undefined) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Failed to list live offline ops'));
    });
    return all
      .filter((item) => item.workspace_id === workspaceId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  } finally {
    db.close();
  }
}

export async function removeLiveOfflineOp(opId: string): Promise<void> {
  if (!hasIndexedDb()) {
    memoryQueue.delete(opId);
    return;
  }
  const db = await openLiveOfflineDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      tx.objectStore(STORE_QUEUE).delete(opId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete live offline op'));
    });
  } finally {
    db.close();
  }
}

export async function clearLiveOfflineOps(workspaceId: string): Promise<void> {
  const existing = await listLiveOfflineOps(workspaceId);
  for (const op of existing) {
    await removeLiveOfflineOp(op.id);
  }
}

export async function syncPendingLiveOps(
  workspaceId: string,
  dispatch: (op: LiveOfflineOp) => Promise<void>
): Promise<{ synced: number; failed: number }> {
  const ops = await listLiveOfflineOps(workspaceId);
  let synced = 0;
  let failed = 0;
  for (const op of ops) {
    try {
      await dispatch(op);
      await removeLiveOfflineOp(op.id);
      synced += 1;
    } catch {
      failed += 1;
    }
  }
  return { synced, failed };
}
