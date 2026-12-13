import type {
  ErrorEnvelope,
  FinalizeUploadResponse,
  RetentionMode,
  UploadChunkResponse,
  UploadSessionResponse
} from '@camera-intel/api-contracts';

export type ResumableUploadAuthMode =
  | { kind: 'operator'; csrfToken: string | null }
  | { kind: 'device'; deviceToken: string };

export interface ResumableUploadProgress {
  uploadId: string;
  uploadedBytes: number;
  totalBytes: number;
  completedChunks: number;
  totalChunks: number;
}

export interface ResumableUploadOptions {
  projectId: string;
  file: Blob & { name?: string };
  filename?: string;
  mimeType?: string;
  authMode: ResumableUploadAuthMode;
  existingUploadId?: string;
  chunkSize?: number;
  captureSessionId?: string;
  width?: number;
  height?: number;
  durationMs?: number;
  capturedAt?: string;
  retentionMode?: RetentionMode;
  metadata?: Record<string, unknown>;
  signal?: AbortSignal;
  maxRetries?: number;
  baseDelayMs?: number;
  fetchFn?: typeof fetch;
  delayFn?: (ms: number) => Promise<void>;
  onUploadSessionCreated?: (uploadId: string) => void;
  onProgress?: (progress: ResumableUploadProgress) => void;
}

export class ResumableUploadHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly uploadId?: string
  ) {
    super(message);
    this.name = 'ResumableUploadHttpError';
  }
}

const WHOLE_FILE_HASH_LIMIT_BYTES = 20 * 1024 * 1024;

async function computeSha256Hex(bytes: ArrayBuffer): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return null;
  }
  const digest = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function buildAuthHeaders(authMode: ResumableUploadAuthMode, isMutation: boolean): Headers {
  const headers = new Headers();
  if (authMode.kind === 'device') {
    headers.set('Authorization', `Bearer ${authMode.deviceToken}`);
  } else if (isMutation && authMode.csrfToken) {
    headers.set('x-csrf-token', authMode.csrfToken);
  }
  return headers;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 408 || (status >= 500 && status <= 599);
}

function parseRetryAfterMs(response: Response, fallbackMs: number): number {
  const raw = response.headers.get('Retry-After');
  if (!raw) return fallbackMs;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(10_000, Math.round(seconds * 1000));
  }
  return fallbackMs;
}

function createAbortError(): Error {
  const err = new Error('Upload cancelled by caller');
  err.name = 'AbortError';
  return err;
}

async function parseJsonResponse<T>(response: Response, uploadId?: string): Promise<T> {
  const text = await response.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      const statusCode = response.status || 502;
      throw new ResumableUploadHttpError(
        statusCode,
        statusCode >= 500 ? 'API_PROXY_ERROR' : 'INVALID_API_RESPONSE',
        `Upload endpoint returned HTTP ${statusCode} non-JSON response`,
        uploadId
      );
    }
  }
  if (!response.ok) {
    const errEnv = parsed as Partial<ErrorEnvelope>;
    const code = errEnv.error?.code ?? `HTTP_${response.status}`;
    const message = errEnv.error?.message ?? `Request failed with status ${response.status}`;
    throw new ResumableUploadHttpError(response.status, code, message, uploadId);
  }
  return parsed as T;
}

function computeReceivedBytes(
  receivedChunks: Set<number>,
  totalSize: number,
  chunkSize: number,
  totalChunks: number
): number {
  let total = 0;
  for (const idx of receivedChunks) {
    if (idx < totalChunks - 1) {
      total += chunkSize;
    } else {
      const rem = totalSize - idx * chunkSize;
      total += Math.max(0, rem);
    }
  }
  return Math.min(totalSize, total);
}

export async function uploadWithResume(
  opts: ResumableUploadOptions
): Promise<FinalizeUploadResponse> {
  if (opts.signal?.aborted) {
    throw createAbortError();
  }

  const fetchImpl = opts.fetchFn ?? fetch;
  const delayImpl =
    opts.delayFn ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const maxRetries = opts.maxRetries ?? 4;
  const baseDelayMs = opts.baseDelayMs ?? 300;
  const requestedChunkSize = opts.chunkSize ?? 1024 * 1024;
  const fileName = opts.filename ?? opts.file.name ?? 'capture.bin';
  const mimeType = opts.mimeType || opts.file.type || 'application/octet-stream';
  const credentials: RequestCredentials = opts.authMode.kind === 'operator' ? 'include' : 'omit';

  let session: UploadSessionResponse;
  if (opts.existingUploadId) {
    const resumeHeaders = buildAuthHeaders(opts.authMode, false);
    const res = await fetchImpl(`/api/v1/uploads/${encodeURIComponent(opts.existingUploadId)}`, {
      method: 'GET',
      headers: resumeHeaders,
      credentials,
      signal: opts.signal
    });
    session = await parseJsonResponse<UploadSessionResponse>(res, opts.existingUploadId);
    if (session.state !== 'open') {
      throw new ResumableUploadHttpError(
        409,
        'UPLOAD_NOT_OPEN',
        `Cannot resume upload in state ${session.state}`,
        session.id
      );
    }
  } else {
    const initHeaders = buildAuthHeaders(opts.authMode, true);
    initHeaders.set('Content-Type', 'application/json');
    const initRes = await fetchImpl(
      `/api/v1/projects/${encodeURIComponent(opts.projectId)}/uploads`,
      {
        method: 'POST',
        headers: initHeaders,
        credentials,
        signal: opts.signal,
        body: JSON.stringify({
          original_filename: fileName,
          mime_type: mimeType,
          expected_size: opts.file.size,
          chunk_size: requestedChunkSize,
          width: opts.width,
          height: opts.height,
          duration_ms: opts.durationMs,
          captured_at: opts.capturedAt,
          metadata: opts.metadata
        })
      }
    );
    session = await parseJsonResponse<UploadSessionResponse>(initRes);
    opts.onUploadSessionCreated?.(session.id);
  }

  const activeChunkSize = session.chunk_size;
  const totalChunks = session.total_chunks;
  const receivedSet = new Set<number>(session.received_chunks);

  const emitProgress = () => {
    opts.onProgress?.({
      uploadId: session.id,
      uploadedBytes: computeReceivedBytes(
        receivedSet,
        opts.file.size,
        activeChunkSize,
        totalChunks
      ),
      totalBytes: opts.file.size,
      completedChunks: receivedSet.size,
      totalChunks
    });
  };

  emitProgress();

  const refreshUploadState = async (): Promise<void> => {
    try {
      const headers = buildAuthHeaders(opts.authMode, false);
      const statusRes = await fetchImpl(`/api/v1/uploads/${encodeURIComponent(session.id)}`, {
        method: 'GET',
        headers,
        credentials,
        signal: opts.signal
      });
      if (statusRes.ok) {
        const refreshed = await parseJsonResponse<UploadSessionResponse>(statusRes, session.id);
        for (const idx of refreshed.received_chunks) {
          receivedSet.add(idx);
        }
      }
    } catch {
      // Best-effort state probe during retry
    }
  };

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
    if (receivedSet.has(chunkIndex)) {
      continue;
    }

    const start = chunkIndex * activeChunkSize;
    const end = Math.min(opts.file.size, start + activeChunkSize);
    const slice = opts.file.slice(start, end);
    const sliceBytes = await slice.arrayBuffer();
    const chunkSha = await computeSha256Hex(sliceBytes);

    let uploadedChunk = false;
    let lastError: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (opts.signal?.aborted) {
        throw createAbortError();
      }
      if (attempt > 0) {
        await refreshUploadState();
        if (receivedSet.has(chunkIndex)) {
          uploadedChunk = true;
          break;
        }
      }

      const chunkHeaders = buildAuthHeaders(opts.authMode, true);
      chunkHeaders.set('Content-Type', 'application/octet-stream');
      if (chunkSha) {
        chunkHeaders.set('x-chunk-sha256', chunkSha);
      }

      try {
        const res = await fetchImpl(
          `/api/v1/uploads/${encodeURIComponent(session.id)}/chunks/${chunkIndex}`,
          {
            method: 'PUT',
            headers: chunkHeaders,
            credentials,
            signal: opts.signal,
            body: slice
          }
        );

        if (!res.ok) {
          if (isRetryableStatus(res.status) && attempt < maxRetries) {
            const backoff = parseRetryAfterMs(res, baseDelayMs * 2 ** attempt);
            await delayImpl(backoff);
            continue;
          }
          await parseJsonResponse<UploadChunkResponse>(res, session.id);
        }

        const chunkAck = await parseJsonResponse<UploadChunkResponse>(res, session.id);
        for (const idx of chunkAck.received_chunks) {
          receivedSet.add(idx);
        }
        receivedSet.add(chunkIndex);
        uploadedChunk = true;
        emitProgress();
        break;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          throw err;
        }
        if (err instanceof ResumableUploadHttpError && !isRetryableStatus(err.status)) {
          throw err;
        }
        lastError = err;
        if (attempt < maxRetries) {
          await delayImpl(baseDelayMs * 2 ** attempt);
        }
      }
    }

    if (!uploadedChunk) {
      if (lastError instanceof Error) {
        throw lastError;
      }
      throw new ResumableUploadHttpError(
        0,
        'UPLOAD_INTERRUPTED',
        `Chunk ${chunkIndex} upload failed after ${maxRetries + 1} attempts`,
        session.id
      );
    }
  }

  let expectedSha256: string | undefined;
  if (opts.file.size <= WHOLE_FILE_HASH_LIMIT_BYTES) {
    const fullBytes = await opts.file.arrayBuffer();
    const digest = await computeSha256Hex(fullBytes);
    if (digest) {
      expectedSha256 = digest;
    }
  }

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (opts.signal?.aborted) {
      throw createAbortError();
    }
    const finalizeHeaders = buildAuthHeaders(opts.authMode, true);
    finalizeHeaders.set('Content-Type', 'application/json');

    try {
      const res = await fetchImpl(`/api/v1/uploads/${encodeURIComponent(session.id)}/finalize`, {
        method: 'POST',
        headers: finalizeHeaders,
        credentials,
        signal: opts.signal,
        body: JSON.stringify({
          ...(opts.captureSessionId ? { capture_session_id: opts.captureSessionId } : {}),
          ...(expectedSha256 ? { expected_sha256: expectedSha256 } : {}),
          ...(opts.width !== undefined ? { width: opts.width } : {}),
          ...(opts.height !== undefined ? { height: opts.height } : {}),
          ...(opts.durationMs !== undefined ? { duration_ms: opts.durationMs } : {}),
          ...(opts.capturedAt ? { captured_at: opts.capturedAt } : {}),
          ...(opts.retentionMode ? { retention_mode: opts.retentionMode } : {}),
          ...(opts.metadata ? { metadata: opts.metadata } : {})
        })
      });

      if (!res.ok && isRetryableStatus(res.status) && attempt < maxRetries) {
        await delayImpl(parseRetryAfterMs(res, baseDelayMs * 2 ** attempt));
        continue;
      }

      return await parseJsonResponse<FinalizeUploadResponse>(res, session.id);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      if (err instanceof ResumableUploadHttpError && !isRetryableStatus(err.status)) {
        throw err;
      }
      if (attempt === maxRetries) {
        throw err;
      }
      await delayImpl(baseDelayMs * 2 ** attempt);
    }
  }

  throw new ResumableUploadHttpError(0, 'FINALIZE_FAILED', 'Finalize failed', session.id);
}
