import crypto from 'node:crypto';
import { type ReadStream, createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import type { DerivativeKind, ExportFormat } from '@camera-intel/api-contracts';

export interface StoredMediaResult {
  storageKey: string;
  byteSize: number;
  sha256: string;
  headerBytes?: Buffer;
}

export interface AssembledMediaResult extends StoredMediaResult {
  headerBytes: Buffer;
}

export interface StoredChunkResult {
  byteSize: number;
  sha256: string;
}

export interface StagedChunkResult extends StoredChunkResult {
  tempPath: string;
}

export interface ChunkSpec {
  chunkIndex: number;
  byteSize?: number;
  sha256?: string;
}

export interface StorageHealthReport {
  writable: boolean;
  freeBytes: number;
  hasEnoughDisk: boolean;
  error?: string;
}

export class ChunkSizeExceededError extends Error {
  constructor(maxBytes: number) {
    super(`Chunk exceeds allowed maximum of ${maxBytes} bytes`);
    this.name = 'ChunkSizeExceededError';
  }
}

export class ChunkIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChunkIntegrityError';
  }
}

export type { ExportFormat };

export interface MediaStorageAdapter {
  ensureLayout(): Promise<void>;
  buildQuarantineKey(assetId: string, ext: string, date?: Date): string;
  buildOriginalKey(assetId: string, ext: string, date?: Date): string;
  buildDerivativeKey(derivativeId: string, kind: DerivativeKind, ext: string): string;
  buildModelWeightKey(modelArtifactId: string, ext: string): string;
  buildModelCheckpointKey(trainingJobId: string, ext: string): string;
  buildExportKey(exportId: string, format: ExportFormat): string;
  resolveAbsolutePath(storageKey: string): string;
  createTempFilePath(prefix: string, ext: string): string;
  writeOriginalAtomic(
    storageKey: string,
    input: Buffer | Readable,
    maxBytes?: number
  ): Promise<StoredMediaResult>;
  writeDerivativeAtomic(
    storageKey: string,
    input: Buffer | Readable,
    maxBytes?: number
  ): Promise<StoredMediaResult>;
  writeDerivativeFromTempAtomic(
    tempAbsolutePath: string,
    derivativeKey: string
  ): Promise<{ byteSize: number; sha256: string }>;
  promoteTempFileAtomic(
    tempAbsolutePath: string,
    targetKey: string
  ): Promise<{ byteSize: number; sha256: string }>;
  writeExportAtomic(
    storageKey: string,
    input: Buffer | Readable,
    maxBytes?: number
  ): Promise<StoredMediaResult>;
  writeModelWeightAtomic(
    storageKey: string,
    input: Buffer | Readable,
    maxBytes?: number
  ): Promise<StoredMediaResult>;
  writeUploadChunk(
    uploadId: string,
    chunkIndex: number,
    input: Buffer | Readable,
    maxBytes?: number
  ): Promise<StoredChunkResult>;
  stageUploadChunkTemp?(input: Buffer | Readable, maxBytes?: number): Promise<StagedChunkResult>;
  promoteStagedChunk?(tempPath: string, uploadId: string, chunkIndex: number): Promise<void>;
  discardStagedTemp?(tempPath: string): Promise<void>;
  cleanupOrphanTempFiles?(olderThanMs: number): Promise<number>;
  assembleChunksAtomic(
    uploadId: string,
    chunkIndices: Array<number | ChunkSpec>,
    targetStorageKey: string
  ): Promise<AssembledMediaResult>;
  promoteQuarantineToOriginalAtomic(
    quarantineKey: string,
    originalKey: string
  ): Promise<{ byteSize: number; sha256: string }>;
  cleanupUploadStaging(uploadId: string): Promise<void>;
  createReadStream(storageKey: string): ReadStream;
  hashStoredFile(storageKey: string): Promise<{ sha256: string; byteSize: number }>;
  listStoredKeys(prefix: 'originals' | 'derivatives' | 'quarantine'): Promise<string[]>;
  read(storageKey: string): Promise<Buffer>;
  exists(storageKey: string): Promise<boolean>;
  delete(storageKey: string): Promise<void>;
  unlinkIfExists(storageKey: string | null | undefined): Promise<void>;
  unlinkAbsoluteIfExists(absPath: string | null | undefined): Promise<void>;
  checkHealth(minFreeBytes: number): Promise<StorageHealthReport>;
}

const ALLOWED_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'webm', 'mp4', 'mov']);
const MODEL_EXTENSIONS = new Set(['json', 'onnx']);
const TEMP_EXTENSIONS = new Set([...ALLOWED_EXTENSIONS, ...MODEL_EXTENSIONS]);
const OPAQUE_ID_RE = /^[a-zA-Z0-9_-]{8,80}$/;

/** Local filesystem media store rooted at `<varRoot>/data/media`. */
export class LocalFilesystemMediaStorage implements MediaStorageAdapter {
  private readonly mediaRoot: string;
  private readonly tempUploadsDir: string;

  constructor(varRoot: string) {
    this.mediaRoot = path.resolve(varRoot, 'data', 'media');
    this.tempUploadsDir = path.join(this.mediaRoot, 'temporary', 'uploads');
  }

  async ensureLayout(): Promise<void> {
    const dirs = [
      this.mediaRoot,
      path.join(this.mediaRoot, 'quarantine'),
      path.join(this.mediaRoot, 'originals'),
      path.join(this.mediaRoot, 'derivatives', 'thumbnails'),
      path.join(this.mediaRoot, 'derivatives', 'previews'),
      path.join(this.mediaRoot, 'derivatives', 'overlays'),
      path.join(this.mediaRoot, 'derivatives', 'normalizeds'),
      path.join(this.mediaRoot, 'derivatives', 'enhanceds'),
      path.join(this.mediaRoot, 'derivatives', 'masks'),
      path.join(this.mediaRoot, 'derivatives', 'crops'),
      path.join(this.mediaRoot, 'exports'),
      path.join(this.mediaRoot, 'models', 'weights'),
      path.join(this.mediaRoot, 'models', 'checkpoints'),
      this.tempUploadsDir,
      path.join(this.mediaRoot, 'temporary', 'processing')
    ];
    for (const dir of dirs) {
      await fs.mkdir(dir, { recursive: true });
    }
  }

  private validateOpaqueId(id: string): void {
    if (!OPAQUE_ID_RE.test(id)) {
      throw new Error('Invalid opaque identifier for storage key');
    }
  }

  private normalizeExtension(ext: string): string {
    const cleanExt = ext.trim().toLowerCase().replace(/^\./, '');
    if (!ALLOWED_EXTENSIONS.has(cleanExt)) {
      throw new Error(`Unsupported media extension: ${ext}`);
    }
    return cleanExt;
  }

  buildQuarantineKey(assetId: string, ext: string, date = new Date()): string {
    this.validateOpaqueId(assetId);
    const cleanExt = this.normalizeExtension(ext);
    const year = String(date.getUTCFullYear());
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    return `quarantine/${year}/${month}/${assetId}.${cleanExt}`;
  }

  buildOriginalKey(assetId: string, ext: string, date = new Date()): string {
    this.validateOpaqueId(assetId);
    const cleanExt = this.normalizeExtension(ext);
    const year = String(date.getUTCFullYear());
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    return `originals/${year}/${month}/${assetId}.${cleanExt}`;
  }

  buildDerivativeKey(derivativeId: string, kind: DerivativeKind, ext: string): string {
    this.validateOpaqueId(derivativeId);
    const cleanExt = this.normalizeExtension(ext);
    return `derivatives/${kind}s/${derivativeId}.${cleanExt}`;
  }

  buildModelWeightKey(modelArtifactId: string, ext: string): string {
    this.validateOpaqueId(modelArtifactId);
    const cleanExt = ext.trim().toLowerCase().replace(/^\./, '');
    if (!MODEL_EXTENSIONS.has(cleanExt)) {
      throw new Error(`Unsupported model artifact extension: ${ext}`);
    }
    return `models/weights/${modelArtifactId}.${cleanExt}`;
  }

  buildModelCheckpointKey(trainingJobId: string, ext: string): string {
    this.validateOpaqueId(trainingJobId);
    const cleanExt = ext.trim().toLowerCase().replace(/^\./, '');
    if (!MODEL_EXTENSIONS.has(cleanExt)) {
      throw new Error(`Unsupported model checkpoint extension: ${ext}`);
    }
    return `models/checkpoints/${trainingJobId}.${cleanExt}`;
  }

  resolveAbsolutePath(storageKey: string): string {
    return this.resolveSafePath(storageKey);
  }

  createTempFilePath(prefix: string, ext: string): string {
    const cleanExt = ext.trim().toLowerCase().replace(/^\./, '');
    if (!TEMP_EXTENSIONS.has(cleanExt)) {
      throw new Error(`Unsupported temp file extension: ${ext}`);
    }
    const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32) || 'tmp';
    return path.join(
      this.mediaRoot,
      'temporary',
      'processing',
      `${safePrefix}_${crypto.randomUUID()}.${cleanExt}`
    );
  }

  buildExportKey(exportId: string, format: ExportFormat): string {
    this.validateOpaqueId(exportId);
    if (
      format !== 'json' &&
      format !== 'csv' &&
      format !== 'html' &&
      format !== 'pdf' &&
      format !== 'overlay_png'
    ) {
      throw new Error(`Unsupported export format: ${String(format)}`);
    }
    const ext = format === 'overlay_png' ? 'overlay.png' : format;
    return `exports/${exportId}.${ext}`;
  }

  private resolveSafePath(storageKey: string): string {
    if (
      !storageKey ||
      storageKey.includes('\0') ||
      path.isAbsolute(storageKey) ||
      storageKey.startsWith('\\')
    ) {
      throw new Error('Invalid storage key');
    }

    const normalized = path.posix.normalize(storageKey);
    if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
      throw new Error('Path traversal in storage key');
    }

    const resolved = path.resolve(this.mediaRoot, normalized);
    const rootWithSep = this.mediaRoot.endsWith(path.sep)
      ? this.mediaRoot
      : `${this.mediaRoot}${path.sep}`;
    if (!resolved.startsWith(rootWithSep)) {
      throw new Error('Resolved path escapes media storage root');
    }
    return resolved;
  }

  private async writeAtomicToPath(
    targetPath: string,
    input: Buffer | Readable,
    maxBytes?: number
  ): Promise<{ byteSize: number; sha256: string; headerBytes: Buffer }> {
    await this.ensureLayout();
    const tempPath = path.join(this.tempUploadsDir, `${crypto.randomUUID()}.tmp`);

    const hash = crypto.createHash('sha256');
    let byteSize = 0;
    const headerChunks: Buffer[] = [];
    let headerLen = 0;

    const handle = await fs.open(tempPath, 'wx', 0o600);
    try {
      const processBuf = async (buf: Buffer) => {
        byteSize += buf.byteLength;
        if (maxBytes !== undefined && byteSize > maxBytes) {
          throw new ChunkSizeExceededError(maxBytes);
        }
        hash.update(buf);
        if (headerLen < 16) {
          const take = buf.subarray(0, Math.min(buf.byteLength, 16 - headerLen));
          headerChunks.push(Buffer.from(take));
          headerLen += take.byteLength;
        }
        await handle.write(buf, 0, buf.byteLength);
      };

      if (Buffer.isBuffer(input)) {
        await processBuf(input);
      } else {
        for await (const chunk of input) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          await processBuf(buf);
        }
      }
      await handle.sync();
    } catch (err) {
      await handle.close().catch(() => undefined);
      await fs.unlink(tempPath).catch(() => undefined);
      throw err;
    }

    await handle.close();

    try {
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.rename(tempPath, targetPath);
    } catch (err) {
      await fs.unlink(tempPath).catch(() => undefined);
      throw err;
    }

    return {
      byteSize,
      sha256: hash.digest('hex'),
      headerBytes: Buffer.concat(headerChunks)
    };
  }

  async writeOriginalAtomic(
    storageKey: string,
    input: Buffer | Readable,
    maxBytes?: number
  ): Promise<StoredMediaResult> {
    const targetPath = this.resolveSafePath(storageKey);
    const written = await this.writeAtomicToPath(targetPath, input, maxBytes);
    return {
      storageKey,
      byteSize: written.byteSize,
      sha256: written.sha256
    };
  }

  async writeDerivativeAtomic(
    storageKey: string,
    input: Buffer | Readable,
    maxBytes?: number
  ): Promise<StoredMediaResult> {
    const targetPath = this.resolveSafePath(storageKey);
    const written = await this.writeAtomicToPath(targetPath, input, maxBytes);
    return {
      storageKey,
      byteSize: written.byteSize,
      sha256: written.sha256,
      headerBytes: written.headerBytes
    };
  }

  async writeExportAtomic(
    storageKey: string,
    input: Buffer | Readable,
    maxBytes?: number
  ): Promise<StoredMediaResult> {
    const targetPath = this.resolveSafePath(storageKey);
    const written = await this.writeAtomicToPath(targetPath, input, maxBytes);
    return {
      storageKey,
      byteSize: written.byteSize,
      sha256: written.sha256
    };
  }

  async writeModelWeightAtomic(
    storageKey: string,
    input: Buffer | Readable,
    maxBytes?: number
  ): Promise<StoredMediaResult> {
    const targetPath = this.resolveSafePath(storageKey);
    const written = await this.writeAtomicToPath(targetPath, input, maxBytes);
    return {
      storageKey,
      byteSize: written.byteSize,
      sha256: written.sha256
    };
  }

  private resolveSafeTempUploadPath(tempPath: string): string {
    const resolved = path.resolve(tempPath);
    const baseWithSep = this.tempUploadsDir.endsWith(path.sep)
      ? this.tempUploadsDir
      : `${this.tempUploadsDir}${path.sep}`;
    if (!resolved.startsWith(baseWithSep)) {
      throw new Error('Staged temp path escapes temp uploads directory');
    }
    return resolved;
  }

  async stageUploadChunkTemp(
    input: Buffer | Readable,
    maxBytes?: number
  ): Promise<StagedChunkResult> {
    await this.ensureLayout();
    const tempPath = path.join(this.tempUploadsDir, `${crypto.randomUUID()}.tmp`);
    const hash = crypto.createHash('sha256');
    let byteSize = 0;

    const handle = await fs.open(tempPath, 'wx', 0o600);
    try {
      const processBuf = async (buf: Buffer) => {
        byteSize += buf.byteLength;
        if (maxBytes !== undefined && byteSize > maxBytes) {
          throw new ChunkSizeExceededError(maxBytes);
        }
        hash.update(buf);
        await handle.write(buf, 0, buf.byteLength);
      };
      if (Buffer.isBuffer(input)) {
        await processBuf(input);
      } else {
        for await (const chunk of input) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          await processBuf(buf);
        }
      }
      await handle.sync();
    } catch (err) {
      await handle.close().catch(() => undefined);
      await fs.unlink(tempPath).catch(() => undefined);
      throw err;
    }

    await handle.close();
    return { tempPath, byteSize, sha256: hash.digest('hex') };
  }

  async promoteStagedChunk(tempPath: string, uploadId: string, chunkIndex: number): Promise<void> {
    this.validateOpaqueId(uploadId);
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
      throw new Error('Invalid chunk index');
    }
    const safeTemp = this.resolveSafeTempUploadPath(tempPath);
    const chunkPath = path.join(this.tempUploadsDir, uploadId, `chunk-${chunkIndex}.part`);
    await fs.mkdir(path.dirname(chunkPath), { recursive: true });
    await fs.rename(safeTemp, chunkPath);
  }

  async discardStagedTemp(tempPath: string): Promise<void> {
    try {
      const safeTemp = this.resolveSafeTempUploadPath(tempPath);
      await fs.unlink(safeTemp).catch(() => undefined);
    } catch {
      // Ignore unsafe/invalid temp paths during best-effort cleanup
    }
  }

  async cleanupOrphanTempFiles(olderThanMs: number): Promise<number> {
    await this.ensureLayout();
    const cutoff = Date.now() - Math.max(0, olderThanMs);
    const entries = await fs.readdir(this.tempUploadsDir, { withFileTypes: true }).catch(() => []);
    let removed = 0;
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.tmp')) continue;
      const full = path.join(this.tempUploadsDir, entry.name);
      const st = await fs.stat(full).catch(() => null);
      if (st && st.mtimeMs < cutoff) {
        await fs.unlink(full).catch(() => undefined);
        removed += 1;
      }
    }
    return removed;
  }

  async writeUploadChunk(
    uploadId: string,
    chunkIndex: number,
    input: Buffer | Readable,
    maxBytes?: number
  ): Promise<StoredChunkResult> {
    this.validateOpaqueId(uploadId);
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
      throw new Error('Invalid chunk index');
    }
    const chunkPath = path.join(this.tempUploadsDir, uploadId, `chunk-${chunkIndex}.part`);
    const written = await this.writeAtomicToPath(chunkPath, input, maxBytes);
    return {
      byteSize: written.byteSize,
      sha256: written.sha256
    };
  }

  async assembleChunksAtomic(
    uploadId: string,
    chunkSpecs: Array<number | ChunkSpec>,
    targetStorageKey: string
  ): Promise<AssembledMediaResult> {
    this.validateOpaqueId(uploadId);
    await this.ensureLayout();
    const targetPath = this.resolveSafePath(targetStorageKey);
    const tempPath = path.join(
      this.tempUploadsDir,
      `${uploadId}.${crypto.randomUUID()}.assembled.tmp`
    );

    const hash = crypto.createHash('sha256');
    let byteSize = 0;
    const headerChunks: Buffer[] = [];
    let headerLen = 0;

    const handle = await fs.open(tempPath, 'wx', 0o600);
    try {
      for (const spec of chunkSpecs) {
        const idx = typeof spec === 'number' ? spec : spec.chunkIndex;
        const expectedBytes = typeof spec === 'number' ? undefined : spec.byteSize;
        const expectedSha = typeof spec === 'number' ? undefined : spec.sha256;
        if (!Number.isInteger(idx) || idx < 0) {
          throw new Error('Invalid chunk index');
        }
        const partPath = path.join(this.tempUploadsDir, uploadId, `chunk-${idx}.part`);
        const chunkHash = crypto.createHash('sha256');
        let chunkBytes = 0;
        const stream = createReadStream(partPath);
        for await (const chunk of stream) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          hash.update(buf);
          chunkHash.update(buf);
          byteSize += buf.byteLength;
          chunkBytes += buf.byteLength;
          if (headerLen < 16) {
            const take = buf.subarray(0, Math.min(buf.byteLength, 16 - headerLen));
            headerChunks.push(Buffer.from(take));
            headerLen += take.byteLength;
          }
          await handle.write(buf, 0, buf.byteLength);
        }
        if (expectedBytes !== undefined && chunkBytes !== expectedBytes) {
          throw new ChunkIntegrityError(
            `Chunk ${idx} byte size mismatch: expected ${expectedBytes}, got ${chunkBytes}`
          );
        }
        const actualChunkSha = chunkHash.digest('hex');
        if (expectedSha !== undefined && actualChunkSha !== expectedSha) {
          throw new ChunkIntegrityError(`Chunk ${idx} SHA-256 mismatch against committed metadata`);
        }
      }
      await handle.sync();
    } catch (err) {
      await handle.close().catch(() => undefined);
      await fs.unlink(tempPath).catch(() => undefined);
      throw err;
    }

    await handle.close();

    try {
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.rename(tempPath, targetPath);
    } catch (err) {
      await fs.unlink(tempPath).catch(() => undefined);
      throw err;
    }

    return {
      storageKey: targetStorageKey,
      byteSize,
      sha256: hash.digest('hex'),
      headerBytes: Buffer.concat(headerChunks)
    };
  }

  async promoteQuarantineToOriginalAtomic(
    quarantineKey: string,
    originalKey: string
  ): Promise<{ byteSize: number; sha256: string }> {
    const srcPath = this.resolveSafePath(quarantineKey);
    const dstPath = this.resolveSafePath(originalKey);
    await fs.mkdir(path.dirname(dstPath), { recursive: true });
    try {
      await fs.rename(srcPath, dstPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EXDEV') {
        throw err;
      }
      const stagedPath = `${dstPath}.${crypto.randomUUID()}.tmp`;
      try {
        await fs.copyFile(srcPath, stagedPath);
        const h = await fs.open(stagedPath, 'r+');
        try {
          await h.sync();
        } finally {
          await h.close();
        }
        await fs.rename(stagedPath, dstPath);
        await fs.unlink(srcPath).catch(() => undefined);
      } catch (copyErr) {
        await fs.unlink(stagedPath).catch(() => undefined);
        throw copyErr;
      }
    }
    return this.hashStoredFile(originalKey);
  }

  async writeDerivativeFromTempAtomic(
    tempAbsolutePath: string,
    derivativeKey: string
  ): Promise<{ byteSize: number; sha256: string }> {
    return this.promoteTempFileAtomic(tempAbsolutePath, derivativeKey);
  }

  async promoteTempFileAtomic(
    tempAbsolutePath: string,
    targetKey: string
  ): Promise<{ byteSize: number; sha256: string }> {
    await this.ensureLayout();
    const resolvedTemp = path.resolve(tempAbsolutePath);
    const processingDir = path.join(this.mediaRoot, 'temporary', 'processing');
    if (!resolvedTemp.startsWith(`${processingDir}${path.sep}`)) {
      throw new Error('Temp file path escapes processing directory');
    }
    const stat = await fs.stat(resolvedTemp);
    if (!stat.isFile() || stat.size <= 0) {
      throw new Error('Generated temp file is empty or missing');
    }
    const dstPath = this.resolveSafePath(targetKey);
    await fs.mkdir(path.dirname(dstPath), { recursive: true });
    await fs.rename(resolvedTemp, dstPath);
    return this.hashStoredFile(targetKey);
  }

  async cleanupUploadStaging(uploadId: string): Promise<void> {
    this.validateOpaqueId(uploadId);
    const stagingDir = path.join(this.tempUploadsDir, uploadId);
    await fs.rm(stagingDir, { recursive: true, force: true });
  }

  createReadStream(storageKey: string): ReadStream {
    const targetPath = this.resolveSafePath(storageKey);
    return createReadStream(targetPath);
  }

  async hashStoredFile(storageKey: string): Promise<{ sha256: string; byteSize: number }> {
    const stream = this.createReadStream(storageKey);
    const hash = crypto.createHash('sha256');
    let byteSize = 0;
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      hash.update(buf);
      byteSize += buf.byteLength;
    }
    return {
      sha256: hash.digest('hex'),
      byteSize
    };
  }

  async listStoredKeys(prefix: 'originals' | 'derivatives' | 'quarantine'): Promise<string[]> {
    const startDir = path.join(this.mediaRoot, prefix);
    const results: string[] = [];

    async function walk(dir: string, relPrefix: string): Promise<void> {
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        const nextRel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full, nextRel);
        } else if (entry.isFile()) {
          results.push(nextRel);
        }
      }
    }

    await walk(startDir, prefix);
    return results.sort();
  }

  async read(storageKey: string): Promise<Buffer> {
    const targetPath = this.resolveSafePath(storageKey);
    return fs.readFile(targetPath);
  }

  async exists(storageKey: string): Promise<boolean> {
    const targetPath = this.resolveSafePath(storageKey);
    try {
      await fs.access(targetPath);
      return true;
    } catch {
      return false;
    }
  }

  async delete(storageKey: string): Promise<void> {
    const targetPath = this.resolveSafePath(storageKey);
    await fs.rm(targetPath, { force: true });
  }

  async unlinkIfExists(storageKey: string | null | undefined): Promise<void> {
    if (!storageKey) {
      return;
    }
    try {
      await this.delete(storageKey);
    } catch {
      // ignore missing/invalid keys during cleanup
    }
  }

  async unlinkAbsoluteIfExists(absPath: string | null | undefined): Promise<void> {
    if (!absPath) {
      return;
    }
    const resolved = path.resolve(absPath);
    const processingDir = path.join(this.mediaRoot, 'temporary', 'processing');
    if (!resolved.startsWith(`${processingDir}${path.sep}`)) {
      return;
    }
    await fs.rm(resolved, { force: true }).catch(() => undefined);
  }

  async checkHealth(minFreeBytes: number): Promise<StorageHealthReport> {
    try {
      await this.ensureLayout();
      const probePath = path.join(this.tempUploadsDir, `.probe_${crypto.randomUUID()}`);
      await fs.writeFile(probePath, 'ok', 'utf8');
      await fs.unlink(probePath);

      const stats = await fs.statfs(this.mediaRoot);
      const freeBytes = Number(stats.bavail) * Number(stats.bsize);
      return {
        writable: true,
        freeBytes,
        hasEnoughDisk: freeBytes >= minFreeBytes
      };
    } catch (err) {
      return {
        writable: false,
        freeBytes: 0,
        hasEnoughDisk: false,
        error: err instanceof Error ? err.message : 'Media storage check failed'
      };
    }
  }
}
