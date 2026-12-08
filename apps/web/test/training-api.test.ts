import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cancelTrainingJob,
  listTrainedModels,
  runTrainingJobLocally,
  setCsrfToken,
  submitTrainingJob
} from '../src/lib/api.js';

describe('P18 Model Studio & Training API client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setCsrfToken(null);
  });

  it('queues, runs, lists models, and cancels training jobs with CSRF token', async () => {
    setCsrfToken('test_csrf_p18');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'tjob_1', state: 'queued' }), { status: 201 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            job: { id: 'tjob_1', state: 'succeeded' },
            training_run: { id: 'trun_1' },
            model: { id: 'mod_1', signature_status: 'unsigned_checksum_only' },
            evaluations: []
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ models: [] }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'tjob_2', state: 'cancelled' }), { status: 200 })
      );

    const queued = await submitTrainingJob('prj_1', {
      dataset_version_id: 'dver_1',
      architecture: 'classical_logreg_features'
    });
    expect(queued.state).toBe('queued');

    const detail = await runTrainingJobLocally('tjob_1');
    expect(detail.job.state).toBe('succeeded');

    const models = await listTrainedModels();
    expect(models).toEqual([]);

    const cancelled = await cancelTrainingJob('tjob_2');
    expect(cancelled.state).toBe('cancelled');

    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('x-csrf-token')).toBe(
      'test_csrf_p18'
    );
  });
});
