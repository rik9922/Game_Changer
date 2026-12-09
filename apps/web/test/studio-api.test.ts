import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bootstrapFirstOwner,
  createAnalysisJob,
  createExportArtifact,
  getSetupStatus,
  listAuditEvents,
  setCsrfToken
} from '../src/lib/api.js';
import { extractReviewOverlayBoxes } from '../src/reviews/ReviewExportPanel.js';

describe('P22 Studio setup, bootstrap & admin audit API client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setCsrfToken(null);
  });

  it('fetches setup-status, bootstraps first owner, and lists workspace audit events', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ needs_setup: true, node_env: 'development' }), {
          status: 200
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: {
              id: 'usr_1',
              email: 'owner@local.dev',
              display_name: 'Owner',
              status: 'active'
            },
            csrf_token: 'csrf_boot_1'
          }),
          { status: 201 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            events: [
              {
                id: 'aud_1',
                workspace_id: 'ws_1',
                actor_user_id: 'usr_1',
                action: 'auth.owner.bootstrapped',
                resource_type: 'user',
                resource_id: 'usr_1',
                details: {},
                created_at: '2026-12-09T00:00:00.000Z'
              }
            ]
          }),
          { status: 200 }
        )
      );

    const status = await getSetupStatus();
    expect(status.needs_setup).toBe(true);

    const boot = await bootstrapFirstOwner({
      email: 'owner@local.dev',
      display_name: 'Owner',
      password: 'strong-password-123',
      workspace_name: 'Studio Lab'
    });
    expect(boot.user.email).toBe('owner@local.dev');

    const events = await listAuditEvents('ws_1');
    expect(events).toHaveLength(1);
    expect(events[0]?.action).toBe('auth.owner.bootstrapped');
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('extracts region, particle, foreign-object, and annotation overlays and sends P23 calibration job & PDF/PNG export payloads', async () => {
    const boxes = extractReviewOverlayBoxes(
      {
        items: [
          {
            regions: [
              { bbox_px: { x: 10, y: 20, width: 40, height: 30 }, area_px: 1200 },
              {
                bbox_px: { x: 80, y: 90, width: 25, height: 25 },
                centroid_px: { x: 92, y: 102 }
              }
            ],
            instances: [
              {
                instance_id: 'pt_1',
                class_label: 'foreign_object',
                bbox_px: { x: 150, y: 60, width: 20, height: 20 }
              }
            ]
          }
        ]
      },
      [
        {
          id: 'ann_1',
          result_id: 'res_1',
          workspace_id: 'ws_1',
          project_id: 'prj_1',
          media_asset_id: 'ast_1',
          author_user_id: 'usr_1',
          kind: 'region',
          body: 'Suspect grain',
          geometry: { x: 5, y: 5, width: 30, height: 30 },
          status: 'open',
          resolved_by_user_id: null,
          resolved_at: null,
          revision: 1,
          created_at: '2026-12-09T00:00:00.000Z',
          updated_at: '2026-12-09T00:00:00.000Z'
        }
      ]
    );
    expect(boxes.map((b) => b.tone)).toEqual(['region', 'region', 'foreign', 'annotation']);

    setCsrfToken('csrf_test');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'job_1',
            workspace_id: 'ws_1',
            project_id: 'prj_1',
            task_pack_id: 'baseline-inspection',
            task_pack_version: '0.1.0',
            task_pack_version_id: 'tpv_1',
            manifest_sha256: null,
            requested_by: 'usr_1',
            idempotency_key: 'ui-1',
            state: 'queued',
            priority: 0,
            parameters: { minimum_object_area_px: 25 },
            input_manifest: [],
            progress: { stage: 'queued', percent: 0 },
            worker_id: null,
            attempt: 0,
            max_attempts: 3,
            timeout_seconds: 300,
            error_code: null,
            error_message: null,
            result_id: null,
            cancel_requested_at: null,
            next_run_at: '2026-12-09T00:00:00.000Z',
            created_at: '2026-12-09T00:00:00.000Z',
            started_at: null,
            finished_at: null
          }),
          { status: 201 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'exp_pdf',
            workspace_id: 'ws_1',
            project_id: 'prj_1',
            result_id: 'res_1',
            requested_by_user_id: 'usr_1',
            format: 'pdf',
            redacted: true,
            mime_type: 'application/pdf',
            byte_size: 1024,
            sha256: 'a'.repeat(64),
            manifest: {},
            download_path: '/api/v1/exports/exp_pdf/download',
            created_at: '2026-12-09T00:00:00.000Z'
          }),
          { status: 201 }
        )
      );

    await createAnalysisJob('prj_1', {
      task_pack_id: 'baseline-inspection',
      task_pack_version: '0.1.0',
      input_asset_ids: ['ast_1'],
      calibration_profile_id: 'cal_1',
      parameters: { minimum_object_area_px: 25 }
    });
    const exp = await createExportArtifact({ result_id: 'res_1', format: 'pdf' });
    expect(exp.format).toBe('pdf');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
