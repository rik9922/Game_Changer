import fs from 'node:fs';
import path from 'node:path';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../src/components/ui/index.js';
import { getRouteSeoMeta, isPrivateAppPath } from '../src/public/seo.js';
import { ThemeProvider } from '../src/theme/ThemeContext.js';

const mockStudioState = vi.hoisted(() => ({
  readyState: { status: 'ready', uptime_s: 120 },
  nodeInfo: {
    capabilities: { vision_worker_connected: true }
  },
  healthError: null as string | null,
  browserOffline: false,
  offlinePendingCount: 2,
  user: {
    id: 'usr_1',
    email: 'lead@local.dev',
    display_name: 'Lab Lead'
  },
  selectedWorkspaceId: 'ws_1',
  selectedWorkspace: {
    id: 'ws_1',
    name: 'Materials Inspection Lab',
    role: 'owner' as 'owner' | 'admin' | 'member' | 'viewer',
    created_at: '2026-12-01T00:00:00.000Z'
  },
  selectedProjectId: 'prj_1',
  selectedProject: {
    id: 'prj_1',
    workspace_id: 'ws_1',
    name: 'Quartz Assay Study',
    description: null
  }
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    children,
    className
  }: {
    to: string;
    children: unknown;
    className?: string;
  }) => (
    <a href={to} className={className}>
      {children as never}
    </a>
  )
}));

vi.mock('../src/studio/StudioContext.js', () => ({
  useStudio: () => mockStudioState,
  getStudioErrorMessage: (err: unknown) => (err instanceof Error ? err.message : 'Error')
}));

import { HelpDiagnosticsPage } from '../src/governance/HelpDiagnosticsPage.js';
import { NotificationsCenterPage } from '../src/governance/NotificationsCenterPage.js';
import { OfflineSyncCenterPage } from '../src/governance/OfflineSyncCenterPage.js';
import { WorkspaceTeamPage } from '../src/governance/WorkspaceTeamPage.js';

const src = (rel: string) =>
  fs.readFileSync(path.resolve(import.meta.dirname, '../src', rel), 'utf8');

function renderWithProviders(node: ReactNode): string {
  return renderToStaticMarkup(
    <ThemeProvider>
      <ToastProvider>{node}</ToastProvider>
    </ThemeProvider>
  );
}

describe('Phase 13 Complete PWA Workflows & Route Parity (P54)', () => {
  it('registers all Part 8 PWA routes, sidebar nav links, SEO noindex rules, and clears stale P47-P52 labels', () => {
    const router = src('router.tsx');
    const shell = src('studio/StudioShell.tsx');
    const liveStudio = src('live/LiveAnalysisStudioPage.tsx');
    const css = src('styles.css');

    for (const route of [
      '/notifications',
      '/settings/sync',
      '/help',
      '/settings',
      '/settings/team',
      '/settings/security',
      '/settings/node',
      '/reports',
      '/projects',
      '/live',
      '/capture',
      '/devices'
    ]) {
      expect(router).toContain(route);
    }

    for (const navHook of ['nav-notifications', 'nav-sync', 'nav-help']) {
      expect(shell).toContain(navHook);
    }

    for (const privatePath of ['/notifications', '/settings/sync', '/help', '/settings']) {
      expect(isPrivateAppPath(privatePath)).toBe(true);
      expect(getRouteSeoMeta(privatePath, true).robots).toBe('noindex, nofollow');
    }

    expect(liveStudio).not.toContain('P49 Streaming Pending');
    expect(liveStudio).not.toContain('Live Supported (P49)');
    expect(liveStudio).not.toContain('Remote Stream (P52)');
    expect(liveStudio).not.toContain('CONNECTED (P49 TARGET)');
    expect(liveStudio).not.toContain('before P51 PostgreSQL live_sessions migration');

    expect(css).toContain('.cip-sync-quota-bar');
    expect(css).toContain('.cip-perm-matrix');
    expect(css).toContain('.cip-shortcut-grid');
  });

  it('renders SET-06 Notifications, SET-07 Offline & Sync, and HELP-01 Diagnostics cleanly via SSR', () => {
    const notifHtml = renderWithProviders(<NotificationsCenterPage />);
    expect(notifHtml).toContain('notifications-center-page');
    expect(notifHtml).toContain('Notification centre');
    expect(notifHtml).toContain('Local Processing Node Healthy');
    expect(notifHtml).toContain('Pending Offline Sync Queue');

    const syncHtml = renderWithProviders(<OfflineSyncCenterPage />);
    expect(syncHtml).toContain('offline-sync-center-page');
    expect(syncHtml).toContain('Offline &amp; sync centre');
    expect(syncHtml).toContain('PostgreSQL Remains Authoritative');
    expect(syncHtml).toContain('Sync Live Outbox');

    const helpHtml = renderWithProviders(<HelpDiagnosticsPage />);
    expect(helpHtml).toContain('help-diagnostics-page');
    expect(helpHtml).toContain('Help &amp; diagnostics');
    expect(helpHtml).toContain('Keyboard shortcuts');
    expect(helpHtml).toContain('Control Plane API');
  });

  it('enforces RBAC between owner and viewer on WorkspaceTeamPage while exposing Personal Profile & Permissions Matrix to all roles', () => {
    mockStudioState.selectedWorkspace.role = 'viewer';
    const viewerHtml = renderWithProviders(<WorkspaceTeamPage />);
    expect(viewerHtml).toContain('settings-personal-profile');
    expect(viewerHtml).toContain('Lab Lead');
    expect(viewerHtml).toContain('settings-permissions-matrix');
    expect(viewerHtml).toContain(
      'Only workspace owners or admins can view or manage workspace member assignments.'
    );
    expect(viewerHtml).not.toContain('Invite member');

    mockStudioState.selectedWorkspace.role = 'owner';
    const ownerHtml = renderWithProviders(<WorkspaceTeamPage />);
    expect(ownerHtml).toContain('settings-personal-profile');
    expect(ownerHtml).toContain('settings-permissions-matrix');
    expect(ownerHtml).toContain('Invite member');
  });
});
