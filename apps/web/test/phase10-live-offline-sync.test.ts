import type { LiveSession } from '@camera-intel/api-contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  cacheLiveSessionSummary,
  clearLiveOfflineOps,
  enqueueLiveOfflineOp,
  getCachedLiveSessionSummary,
  listCachedLiveSessionSummaries,
  listLiveOfflineOps,
  syncPendingLiveOps
} from '../src/live/liveOfflineStore.js';

function makeSampleSession(id: string, workspaceId: string): LiveSession {
  return {
    id,
    workspace_id: workspaceId,
    project_id: 'prj_1',
    device_id: null,
    created_by_user_id: 'usr_1',
    task_pack_id: 'particle-inspection',
    task_pack_version: '0.1.0',
    task_pack_manifest_hash: 'a'.repeat(64),
    model_deployment_id: null,
    calibration_profile_id: null,
    processing_location: 'local_worker_python',
    status: 'completed',
    source_label: 'FaceTime HD Camera',
    config: { target_fps: 5 },
    summary: { unique_session_count: 14 },
    last_event_seq: 3,
    started_at: '2026-12-15T16:00:00.000Z',
    ended_at: '2026-12-15T16:02:00.000Z',
    last_heartbeat_at: '2026-12-15T16:02:00.000Z',
    created_at: '2026-12-15T16:00:00.000Z',
    updated_at: '2026-12-15T16:02:00.000Z'
  };
}

describe('Phase 10 Live Offline Store & Outbox (P51)', () => {
  beforeEach(async () => {
    await clearLiveOfflineOps('ws_1');
    await clearLiveOfflineOps('ws_2');
  });

  it('caches session summaries and replays pending ops in FIFO order while keeping failed ops queued', async () => {
    await cacheLiveSessionSummary({
      session_id: 'lsn_a',
      workspace_id: 'ws_1',
      project_id: 'prj_1',
      session: makeSampleSession('lsn_a', 'ws_1'),
      cached_at: '2026-12-15T16:02:05.000Z'
    });

    const loaded = await getCachedLiveSessionSummary('lsn_a');
    expect(loaded?.session.summary.unique_session_count).toBe(14);
    expect((await listCachedLiveSessionSummaries('ws_1')).length).toBe(1);

    await enqueueLiveOfflineOp({
      id: 'lop_1',
      workspace_id: 'ws_1',
      session_id: 'lsn_a',
      op_type: 'session.stop',
      payload: { ended_at: '2026-12-15T16:02:00.000Z' }
    });
    await new Promise((r) => setTimeout(r, 5));
    await enqueueLiveOfflineOp({
      id: 'lop_2',
      workspace_id: 'ws_1',
      session_id: 'lsn_a',
      op_type: 'session.snapshot_metadata',
      payload: { frame_seq: 42 }
    });
    await enqueueLiveOfflineOp({
      id: 'lop_other',
      workspace_id: 'ws_2',
      session_id: 'lsn_b',
      op_type: 'session.stop',
      payload: {}
    });

    const ws1Ops = await listLiveOfflineOps('ws_1');
    expect(ws1Ops.map((o) => o.id)).toEqual(['lop_1', 'lop_2']);

    const replayed: string[] = [];
    const res1 = await syncPendingLiveOps('ws_1', async (op) => {
      replayed.push(op.id);
      if (op.id === 'lop_2') {
        throw new Error('offline node still unreachable');
      }
    });

    expect(replayed).toEqual(['lop_1', 'lop_2']);
    expect(res1).toEqual({ synced: 1, failed: 1 });
    expect((await listLiveOfflineOps('ws_1')).map((o) => o.id)).toEqual(['lop_2']);
    expect((await listLiveOfflineOps('ws_2')).map((o) => o.id)).toEqual(['lop_other']);
  });

  it('rejects attempts to store raw binary video/frame payloads offline', async () => {
    await expect(
      enqueueLiveOfflineOp({
        id: 'lop_bad',
        workspace_id: 'ws_1',
        session_id: 'lsn_bad',
        op_type: 'session.snapshot_metadata',
        payload: { frameBytes: new Uint8Array([1, 2, 3]) }
      })
    ).rejects.toThrow(/Forbidden raw frame key/i);
  });
});
