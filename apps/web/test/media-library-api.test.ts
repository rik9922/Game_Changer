import { describe, expect, it, vi } from 'vitest';
import {
  ApiClientError,
  checkAssetDeletion,
  listProjectAssetsPage,
  restoreMediaAsset,
  safeDeleteAsset,
  setCsrfToken,
  updateAssetRetention,
  verifyAssetStructure
} from '../src/lib/api.js';

describe('P15 web media lifecycle api client helpers', () => {
  it('sends CSRF header on mutations and surfaces 409 blocker errors cleanly', async () => {
    setCsrfToken('csrf-test-token');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            asset: { id: 'ast_1', verification_status: 'verified' },
            job: { id: 'mvj_1', state: 'succeeded' }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            asset_id: 'ast_1',
            state: 'ready',
            can_soft_delete: false,
            can_owner_force_purge: true,
            blockers: [
              {
                blocker_class: 'retention_hold',
                resource_id: 'hold_1',
                summary: 'Active legal hold'
              }
            ]
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: 'DELETION_BLOCKED_BY_REFERENCES',
              message: 'Blocked by retention hold',
              request_id: 'req_1'
            }
          }),
          { status: 409, headers: { 'content-type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'ast_1', retention_mode: 'training_enabled' }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'ast_1', state: 'ready' }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      );

    try {
      const ver = await verifyAssetStructure('ast_1');
      expect(ver.job.state).toBe('succeeded');

      const check = await checkAssetDeletion('ast_1');
      expect(check.can_soft_delete).toBe(false);
      expect(check.blockers[0]?.blocker_class).toBe('retention_hold');

      await expect(safeDeleteAsset('ast_1', { reason: 'Delete blocked asset' })).rejects.toThrow(
        ApiClientError
      );

      const ret = await updateAssetRetention('ast_1', { retention_mode: 'training_enabled' });
      expect(ret.retention_mode).toBe('training_enabled');

      const rest = await restoreMediaAsset('ast_1', 'Restore asset');
      expect(rest.state).toBe('ready');

      expect(fetchSpy).toHaveBeenCalledTimes(5);
      const firstInit = fetchSpy.mock.calls[0]?.[1];
      expect(new Headers(firstInit?.headers).get('x-csrf-token')).toBe('csrf-test-token');
    } finally {
      fetchSpy.mockRestore();
      setCsrfToken(null);
    }
  });

  it('builds server-side search, filter, and pagination parameters on listProjectAssetsPage', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          assets: [],
          total_count: 14,
          limit: 12,
          offset: 12
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    try {
      const page = await listProjectAssetsPage('prj_1', {
        includeDeleted: true,
        q: 'quartz',
        retentionMode: 'training_enabled',
        verificationStatus: 'verified',
        limit: 12,
        offset: 12
      });
      expect(page.total_count).toBe(14);
      expect(page.limit).toBe(12);
      expect(page.offset).toBe(12);
      const url = String(fetchSpy.mock.calls[0]?.[0] ?? '');
      expect(url).toContain('/api/v1/projects/prj_1/assets?');
      expect(url).toContain('include_deleted=true');
      expect(url).toContain('q=quartz');
      expect(url).toContain('retention_mode=training_enabled');
      expect(url).toContain('verification_status=verified');
      expect(url).toContain('limit=12');
      expect(url).toContain('offset=12');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
