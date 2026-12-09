import { describe, expect, it } from 'vitest';
import {
  listPendingUploads,
  removePendingUpload,
  savePendingUpload
} from '../src/camera/pending-upload-store.js';

describe('P24 pending capture IndexedDB / memory store', () => {
  it('persists, isolates by project/actor mode, and removes pending captures cleanly', async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' });
    await savePendingUpload({
      id: 'pend_op_1',
      projectId: 'prj_a',
      uploadId: 'upl_op_1',
      filename: 'op1.png',
      mimeType: 'image/png',
      byteSize: 4,
      blob,
      capturedAt: '2026-12-09T10:00:00.000Z',
      metadata: { source: 'web_camera' },
      isPairedDevice: false,
      status: 'interrupted',
      lastError: 'Network lost',
      updatedAt: '2026-12-09T10:00:01.000Z'
    });

    await savePendingUpload({
      id: 'pend_dev_1',
      projectId: 'prj_a',
      uploadId: 'upl_dev_1',
      filename: 'dev1.png',
      mimeType: 'image/png',
      byteSize: 4,
      blob,
      capturedAt: '2026-12-09T10:00:00.000Z',
      metadata: { source: 'paired_device_camera' },
      isPairedDevice: true,
      status: 'interrupted',
      updatedAt: '2026-12-09T10:00:02.000Z'
    });

    const opList = await listPendingUploads('prj_a', false);
    expect(opList.map((x) => x.id)).toEqual(['pend_op_1']);

    const devList = await listPendingUploads('prj_a', true);
    expect(devList.map((x) => x.id)).toEqual(['pend_dev_1']);

    expect(await listPendingUploads('prj_other', false)).toEqual([]);

    await removePendingUpload('pend_op_1');
    expect(await listPendingUploads('prj_a', false)).toEqual([]);
    await removePendingUpload('pend_dev_1');
  });
});
