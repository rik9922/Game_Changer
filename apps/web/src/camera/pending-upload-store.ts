import type { RetentionMode } from '@camera-intel/api-contracts';

export interface PendingUploadRecord {
  id: string;
  projectId: string;
  uploadId?: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  blob: Blob;
  captureSessionId?: string;
  width?: number;
  height?: number;
  durationMs?: number;
  capturedAt: string;
  retentionMode?: RetentionMode;
  metadata: Record<string, unknown>;
  isPairedDevice: boolean;
  status: 'pending' | 'interrupted' | 'uploading';
  lastError?: string;
  updatedAt: string;
}

const DB_NAME = 'camera_intel_pending_uploads_v1';
const DB_VERSION = 1;
const STORE_NAME = 'pending_captures';

const memoryPendingStore = new Map<string, PendingUploadRecord>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openPendingDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open pending uploads IndexedDB'));
  });
}

/** Persists a pending or interrupted media capture (with Blob) so browser reloads can resume chunked transfer. */
export async function savePendingUpload(record: PendingUploadRecord): Promise<void> {
  if (!hasIndexedDb()) {
    memoryPendingStore.set(record.id, record);
    return;
  }
  const db = await openPendingDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to persist pending upload'));
    });
  } finally {
    db.close();
  }
}

/** Lists pending/interrupted captures for a project and actor mode (operator vs paired device), newest first. */
export async function listPendingUploads(
  projectId: string,
  isPairedDevice: boolean
): Promise<PendingUploadRecord[]> {
  if (!hasIndexedDb()) {
    return Array.from(memoryPendingStore.values())
      .filter((r) => r.projectId === projectId && r.isPairedDevice === isPairedDevice)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  const db = await openPendingDb();
  try {
    const all = await new Promise<PendingUploadRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as PendingUploadRecord[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Failed to read pending uploads'));
    });
    return all
      .filter((r) => r.projectId === projectId && r.isPairedDevice === isPairedDevice)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } finally {
    db.close();
  }
}

/** Removes a completed or discarded pending capture from IndexedDB. */
export async function removePendingUpload(id: string): Promise<void> {
  if (!hasIndexedDb()) {
    memoryPendingStore.delete(id);
    return;
  }
  const db = await openPendingDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete pending upload'));
    });
  } finally {
    db.close();
  }
}
