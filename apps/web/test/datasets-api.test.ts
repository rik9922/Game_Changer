import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createTrainingAuthorization,
  exportDatasetVersionCoco,
  grabCutAnnotationAssist,
  importCocoAnnotations,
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

  it('calls P27 COCO 1.0 export/import and GrabCut assist endpoints with CSRF', async () => {
    setCsrfToken('csrf_p27');
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            info: {
              description: 'test',
              version: '1',
              dataset_id: 'ds_1',
              dataset_version_id: 'dver_1',
              dataset_status: 'published',
              snapshot_sha256: 'a'.repeat(64),
              date_created: '2026-12-09T00:00:00.000Z'
            },
            licenses: [],
            categories: [{ id: 1, name: 'quartz' }],
            images: [],
            annotations: []
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            imported_assets: 1,
            staged_annotations: 1,
            verification_status: 'draft',
            skipped_filenames: [],
            skipped_annotations: 0
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            polygon: [
              { x: 10, y: 10 },
              { x: 40, y: 10 },
              { x: 40, y: 40 }
            ],
            method: 'opencv_grabcut',
            source_origin: 'model_prediction',
            verification_status: 'draft',
            disclaimer: 'Requires human review'
          }),
          { status: 200 }
        )
      );

    const coco = await exportDatasetVersionCoco('dver_1');
    expect(coco.info.snapshot_sha256).toBe('a'.repeat(64));

    const imp = await importCocoAnnotations('prj_1', {
      coco: {
        categories: [{ id: 1, name: 'quartz' }],
        images: [{ id: 1, file_name: 'a.png', width: 64, height: 64 }],
        annotations: [{ id: 1, image_id: 1, category_id: 1, bbox: [1, 1, 10, 10] }]
      }
    });
    expect(imp.verification_status).toBe('draft');

    const gc = await grabCutAnnotationAssist('ast_1', {
      bbox: { x: 10, y: 10, width: 30, height: 30 }
    });
    expect(gc.method).toBe('opencv_grabcut');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
