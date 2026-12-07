import { describe, expect, it, vi } from 'vitest';
import { uploadWithResume } from '../src/transfer/resumable-upload.js';

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...headers
    }
  });
}

describe('P06 resumable chunked upload client', () => {
  it('resumes an existing interrupted upload by skipping already received chunks', async () => {
    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const file = new Blob([payload], { type: 'image/png' });
    const putIndices: number[] = [];
    const seenChunkHashes: string[] = [];
    let seenExpectedSha = '';

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url === '/api/v1/uploads/upl_resume_1' && method === 'GET') {
        return jsonResponse(200, {
          id: 'upl_resume_1',
          project_id: 'prj_1',
          workspace_id: 'ws_1',
          asset_id: null,
          original_filename: 'still.png',
          mime_type: 'image/png',
          expected_size: 8,
          chunk_size: 4,
          total_chunks: 2,
          received_bytes: 4,
          received_chunks: [0],
          state: 'open',
          expires_at: '2026-12-08T00:00:00.000Z',
          created_at: '2026-12-07T00:00:00.000Z'
        });
      }

      if (url.startsWith('/api/v1/uploads/upl_resume_1/chunks/') && method === 'PUT') {
        const idx = Number(url.split('/').pop());
        putIndices.push(idx);
        const headers = new Headers(init?.headers);
        seenChunkHashes.push(headers.get('x-chunk-sha256') ?? '');
        expect(headers.get('Authorization')).toBe('Bearer devtok_test_value');
        return jsonResponse(200, {
          upload_id: 'upl_resume_1',
          chunk_index: idx,
          byte_size: 4,
          sha256: 'a'.repeat(64),
          received_bytes: 8,
          received_chunks: [0, 1]
        });
      }

      if (url === '/api/v1/uploads/upl_resume_1/finalize' && method === 'POST') {
        const parsed = JSON.parse(String(init?.body)) as { expected_sha256?: string };
        seenExpectedSha = parsed.expected_sha256 ?? '';
        return jsonResponse(201, {
          duplicate: false,
          asset: {
            id: 'ast_1',
            workspace_id: 'ws_1',
            project_id: 'prj_1',
            capture_session_id: null,
            asset_kind: 'image',
            original_filename: 'still.png',
            mime_type: 'image/png',
            byte_size: 8,
            sha256: seenExpectedSha || 'a'.repeat(64),
            width: null,
            height: null,
            duration_ms: null,
            captured_at: null,
            ingested_at: '2026-12-07T00:00:00.000Z',
            state: 'ready',
            metadata: {}
          }
        });
      }

      throw new Error(`Unexpected call: ${method} ${url}`);
    };

    const result = await uploadWithResume({
      projectId: 'prj_1',
      file,
      filename: 'still.png',
      mimeType: 'image/png',
      authMode: { kind: 'device', deviceToken: 'devtok_test_value' },
      existingUploadId: 'upl_resume_1',
      fetchFn: mockFetch,
      delayFn: async () => undefined
    });

    expect(result.asset.id).toBe('ast_1');
    expect(putIndices).toEqual([1]); // Skipped chunk 0 cleanly
    expect(seenChunkHashes[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(seenExpectedSha).toMatch(/^[0-9a-f]{64}$/);
  });

  it('retries 429 Retry-After and transient network drops cleanly, and honors AbortSignal', async () => {
    const file = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' });
    const delays: number[] = [];
    let chunkAttempts = 0;

    const retryFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url === '/api/v1/projects/prj_1/uploads' && method === 'POST') {
        return jsonResponse(201, {
          id: 'upl_new_1',
          project_id: 'prj_1',
          workspace_id: 'ws_1',
          asset_id: null,
          original_filename: 'still.png',
          mime_type: 'image/png',
          expected_size: 4,
          chunk_size: 4,
          total_chunks: 1,
          received_bytes: 0,
          received_chunks: [],
          state: 'open',
          expires_at: '2026-12-08T00:00:00.000Z',
          created_at: '2026-12-07T00:00:00.000Z'
        });
      }

      if (url === '/api/v1/uploads/upl_new_1' && method === 'GET') {
        return jsonResponse(200, {
          id: 'upl_new_1',
          project_id: 'prj_1',
          workspace_id: 'ws_1',
          asset_id: null,
          original_filename: 'still.png',
          mime_type: 'image/png',
          expected_size: 4,
          chunk_size: 4,
          total_chunks: 1,
          received_bytes: 0,
          received_chunks: [],
          state: 'open',
          expires_at: '2026-12-08T00:00:00.000Z',
          created_at: '2026-12-07T00:00:00.000Z'
        });
      }

      if (url === '/api/v1/uploads/upl_new_1/chunks/0' && method === 'PUT') {
        chunkAttempts += 1;
        if (chunkAttempts === 1) {
          throw new TypeError('Network connection dropped');
        }
        if (chunkAttempts === 2) {
          return jsonResponse(
            429,
            { error: { code: 'TOO_MANY_CONCURRENT_UPLOADS', message: 'busy', request_id: 'r' } },
            { 'Retry-After': '1' }
          );
        }
        return jsonResponse(200, {
          upload_id: 'upl_new_1',
          chunk_index: 0,
          byte_size: 4,
          sha256: 'a'.repeat(64),
          received_bytes: 4,
          received_chunks: [0]
        });
      }

      if (url === '/api/v1/uploads/upl_new_1/finalize' && method === 'POST') {
        return jsonResponse(201, {
          duplicate: false,
          asset: {
            id: 'ast_2',
            workspace_id: 'ws_1',
            project_id: 'prj_1',
            capture_session_id: null,
            asset_kind: 'image',
            original_filename: 'still.png',
            mime_type: 'image/png',
            byte_size: 4,
            sha256: 'a'.repeat(64),
            width: null,
            height: null,
            duration_ms: null,
            captured_at: null,
            ingested_at: '2026-12-07T00:00:00.000Z',
            state: 'ready',
            metadata: {}
          }
        });
      }

      throw new Error(`Unexpected call: ${method} ${url}`);
    };

    const res = await uploadWithResume({
      projectId: 'prj_1',
      file,
      authMode: { kind: 'operator', csrfToken: 'csrf_test' },
      baseDelayMs: 50,
      fetchFn: retryFetch,
      delayFn: async (ms) => {
        delays.push(ms);
      }
    });

    expect(chunkAttempts).toBe(3);
    expect(delays).toEqual([50, 1000]);
    expect(res.asset.id).toBe('ast_2');

    // Aborted upload stops without making network calls
    const ac = new AbortController();
    ac.abort();
    const fetchSpy = vi.fn(retryFetch);
    await expect(
      uploadWithResume({
        projectId: 'prj_1',
        file,
        authMode: { kind: 'operator', csrfToken: 'csrf_test' },
        signal: ac.signal,
        fetchFn: fetchSpy
      })
    ).rejects.toThrow('Upload cancelled by caller');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
