import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bootstrapFirstOwner,
  getSetupStatus,
  listAuditEvents,
  setCsrfToken
} from '../src/lib/api.js';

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
});
