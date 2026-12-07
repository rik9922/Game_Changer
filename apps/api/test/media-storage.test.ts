import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';

const tempDirs: string[] = [];

async function makeTempVarRoot(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ci-storage-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('LocalFilesystemMediaStorage', () => {
  it('writes media atomically, computes SHA-256, reads back, and deletes cleanly', async () => {
    const varRoot = await makeTempVarRoot();
    const storage = new LocalFilesystemMediaStorage(varRoot);

    const payload = Buffer.from('camera-intel-test-image-bytes', 'utf8');
    const expectedSha = crypto.createHash('sha256').update(payload).digest('hex');
    const key = storage.buildOriginalKey('ast_12345678', 'jpg', new Date('2026-12-07T00:00:00Z'));
    expect(key).toBe('originals/2026/12/ast_12345678.jpg');

    const stored = await storage.writeOriginalAtomic(key, Readable.from([payload]));
    expect(stored.byteSize).toBe(payload.byteLength);
    expect(stored.sha256).toBe(expectedSha);
    expect(await storage.exists(key)).toBe(true);

    const readBack = await storage.read(key);
    expect(readBack.equals(payload)).toBe(true);

    await storage.delete(key);
    expect(await storage.exists(key)).toBe(false);
  });

  it('rejects path traversal and unsupported extensions', async () => {
    const varRoot = await makeTempVarRoot();
    const storage = new LocalFilesystemMediaStorage(varRoot);

    expect(() => storage.buildOriginalKey('../escape', 'jpg')).toThrow();
    expect(() => storage.buildOriginalKey('ast_12345678', 'exe')).toThrow();
    await expect(storage.read('../etc/passwd')).rejects.toThrow();
    await expect(storage.writeOriginalAtomic('/tmp/evil.jpg', Buffer.from('x'))).rejects.toThrow();
  });

  it('reports healthy when writable and fails disk threshold check when threshold is huge', async () => {
    const varRoot = await makeTempVarRoot();
    const storage = new LocalFilesystemMediaStorage(varRoot);

    const okReport = await storage.checkHealth(1024);
    expect(okReport.writable).toBe(true);
    expect(okReport.freeBytes).toBeGreaterThan(1024);
    expect(okReport.hasEnoughDisk).toBe(true);

    const lowDiskReport = await storage.checkHealth(Number.MAX_SAFE_INTEGER);
    expect(lowDiskReport.writable).toBe(true);
    expect(lowDiskReport.hasEnoughDisk).toBe(false);
  });
});
