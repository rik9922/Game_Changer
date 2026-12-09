import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deployModelToTaskPack,
  getCurrentSession,
  getResultLineage,
  listModelDeployments,
  rollbackModelDeployment,
  runDeployedInferenceForJob,
  setCsrfToken,
  transitionModelLifecycle
} from '../src/lib/api.js';

describe('P19 Model Governance, Deployment & Lineage API client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setCsrfToken(null);
  });

  it('approves, deploys, rolls back, runs deployed inference, and fetches lineage with CSRF token', async () => {
    setCsrfToken('test_csrf_p19');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'mod_1', lifecycle_status: 'approved' }), {
          status: 200
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ deployments: [], events: [] }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            deployment: { id: 'dep_1', status: 'active' },
            model: { id: 'mod_1', lifecycle_status: 'deployed' }
          }),
          { status: 201 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            deployment: { id: 'dep_2', status: 'active' },
            rolled_back_deployment: { id: 'dep_1', status: 'rolled_back' }
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            job: { id: 'job_1', state: 'succeeded' },
            result: { id: 'res_1', model_artifact_id: 'mod_1' },
            deployment: { id: 'dep_2', status: 'active' }
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            result: { id: 'res_1' },
            provenance_sha256: 'abc'
          }),
          { status: 200 }
        )
      );

    const approved = await transitionModelLifecycle('mod_1', {
      decision: 'approve',
      rationale: 'Meets macro F1 and ECE acceptance gates.'
    });
    expect(approved.lifecycle_status).toBe('approved');

    const listing = await listModelDeployments();
    expect(listing.deployments).toEqual([]);

    const deployed = await deployModelToTaskPack({
      workspace_id: null,
      task_pack_id: 'baseline-inspection',
      task_pack_version_id: 'tpv_1',
      model_artifact_id: 'mod_1',
      rationale: 'Promote approved model to baseline inspection.'
    });
    expect(deployed.deployment.id).toBe('dep_1');

    const rolledBack = await rollbackModelDeployment('dep_1', {
      target_model_artifact_id: 'mod_0',
      rationale: 'Revert to previous baseline.'
    });
    expect(rolledBack.deployment.id).toBe('dep_2');

    const runResult = await runDeployedInferenceForJob('job_1');
    expect(runResult.result.id).toBe('res_1');

    const lineage = await getResultLineage('res_1');
    expect(lineage.result.id).toBe('res_1');

    expect(fetchSpy).toHaveBeenCalledTimes(6);
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('x-csrf-token')).toBe(
      'test_csrf_p19'
    );
  });

  it('probes /api/v1/auth/status cleanly without 401 when unauthenticated', async () => {
    setCsrfToken('stale_token');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ authenticated: false, user: null, csrf_token: null }), {
        status: 200
      })
    );

    const session = await getCurrentSession();
    expect(session).toBeNull();
    expect(fetchSpy).toHaveBeenCalledWith('/api/v1/auth/status', expect.any(Object));
  });
});
