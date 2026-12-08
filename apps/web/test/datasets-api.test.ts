import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createTrainingAuthorization,
  listProjectDatasets,
  publishDatasetVersion,
  setCsrfToken,
  withdrawTrainingAuthorization
} from '../src/lib/api.js';

describe('P17 Dataset curation API client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setCsrfToken(null);
  });

  it('calls training authorization, dataset list, publish, and withdrawal endpoints with CSRF', async () => {
    setCsrfToken('test_csrf_token_p17');

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'tau_1', status: 'active' }), { status: 201 })
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ datasets: [] }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            dataset: { id: 'ds_1', name: 'qc-v1' },
            version: { id: 'dver_1', status: 'published', snapshot_sha256: 'a'.repeat(64) },
            samples: [],
            near_duplicate_reviews: [],
            compliance_events: []
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            authorization: { id: 'tau_1', status: 'withdrawn' },
            affected_dataset_version_ids: ['dver_1']
          }),
          { status: 200 }
        )
      );

    const auth = await createTrainingAuthorization('prj_1', {
      scope_type: 'project',
      target_project_id: 'prj_1',
      authorized_basis: 'internal_qc_consent',
      source_reference: 'sop-2026'
    });
    expect(auth.id).toBe('tau_1');

    const datasets = await listProjectDatasets('prj_1');
    expect(datasets).toEqual([]);

    const published = await publishDatasetVersion('dver_1');
    expect(published.version.status).toBe('published');

    const withdrawn = await withdrawTrainingAuthorization('tau_1', {
      withdrawal_reason: 'Revoked'
    });
    expect(withdrawn.affected_dataset_version_ids).toEqual(['dver_1']);

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/v1/projects/prj_1/training-authorizations');
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get('x-csrf-token')).toBe(
      'test_csrf_token_p17'
    );
  });
});
