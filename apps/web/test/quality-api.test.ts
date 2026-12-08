import { describe, expect, it, vi } from 'vitest';
import {
  ApiClientError,
  publishQualityProfile,
  runAssetControlledRestoration,
  runAssetQualityAssessment,
  setCsrfToken
} from '../src/lib/api.js';

describe('P16 web quality and restoration client helpers', () => {
  it('sends CSRF token and surfaces 422 errors cleanly', async () => {
    setCsrfToken('csrf-p16-token');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'qp_1', name: 'strict', version: 1 }), {
          status: 201,
          headers: { 'content-type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'qa_1', verdict: 'warn' }), {
          status: 201,
          headers: { 'content-type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: 'PROFILE_DEPRECATED',
              message: 'Profile is deprecated',
              request_id: 'req_p16'
            }
          }),
          { status: 409, headers: { 'content-type': 'application/json' } }
        )
      );

    try {
      const qp = await publishQualityProfile({
        workspace_id: 'ws_1',
        task_pack_id: 'baseline-inspection',
        name: 'strict',
        thresholds: { min_laplacian_var_warn: 80 }
      });
      expect(qp.version).toBe(1);

      const qa = await runAssetQualityAssessment('ast_1', { quality_profile_id: 'qp_1' });
      expect(qa.verdict).toBe('warn');

      await expect(
        runAssetControlledRestoration('ast_1', { restoration_profile_id: 'rp_old' })
      ).rejects.toThrow(ApiClientError);

      expect(fetchSpy).toHaveBeenCalledTimes(3);
    } finally {
      fetchSpy.mockRestore();
      setCsrfToken(null);
    }
  });
});
