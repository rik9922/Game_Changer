import type { AnalysisResult, AnnotationDraft } from '@camera-intel/api-contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  cacheResultSnapshot,
  clearPendingOps,
  enqueuePendingOp,
  getCachedResultSnapshot,
  listPendingOps,
  removePendingOp
} from '../src/collaboration/offline-store.js';

describe('P13 offline cache and pending queue unit tests', () => {
  beforeEach(async () => {
    await clearPendingOps('ws_alpha');
    await clearPendingOps('ws_beta');
  });

  it('caches result snapshots and isolates pending operations per workspace in FIFO order', async () => {
    const sampleResult: AnalysisResult = {
      id: 'res_1',
      job_id: 'job_1',
      workspace_id: 'ws_alpha',
      project_id: 'prj_1',
      schema_version: '1.0',
      status: 'complete',
      payload: { visible_particle_count: 14 },
      quality: {},
      limitations: [],
      execution: {},
      created_at: '2026-12-08T00:00:00.000Z'
    };
    const sampleDraft: AnnotationDraft = {
      id: 'drf_1',
      result_id: 'res_1',
      workspace_id: 'ws_alpha',
      project_id: 'prj_1',
      content: 'Cached local note',
      revision: 2,
      updated_by_user_id: 'usr_1',
      updated_at: '2026-12-08T00:00:00.000Z',
      authoritative: false
    };

    await cacheResultSnapshot({
      result_id: 'res_1',
      workspace_id: 'ws_alpha',
      project_id: 'prj_1',
      result: sampleResult,
      draft: sampleDraft,
      cached_at: '2026-12-08T00:00:01.000Z'
    });

    const loaded = await getCachedResultSnapshot('res_1');
    expect(loaded?.draft?.content).toBe('Cached local note');
    expect(loaded?.draft?.revision).toBe(2);

    await enqueuePendingOp('ws_alpha', {
      client_op_id: 'op_first',
      op_type: 'annotation.create',
      result_id: 'res_1',
      kind: 'comment',
      body: 'First queued note'
    });
    await new Promise((r) => setTimeout(r, 5));
    await enqueuePendingOp('ws_alpha', {
      client_op_id: 'op_second',
      op_type: 'draft.update',
      result_id: 'res_1',
      expected_revision: 2,
      content: 'Updated offline draft'
    });
    await enqueuePendingOp('ws_beta', {
      client_op_id: 'op_other_ws',
      op_type: 'annotation.create',
      result_id: 'res_9',
      kind: 'comment',
      body: 'Isolated workspace note'
    });

    const alphaOps = await listPendingOps('ws_alpha');
    expect(alphaOps.map((o) => o.id)).toEqual(['op_first', 'op_second']);
    const betaOps = await listPendingOps('ws_beta');
    expect(betaOps.map((o) => o.id)).toEqual(['op_other_ws']);

    await removePendingOp('op_first');
    const remaining = await listPendingOps('ws_alpha');
    expect(remaining.map((o) => o.id)).toEqual(['op_second']);
  });
});
