import fs from 'node:fs';
import path from 'node:path';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../src/components/ui/index.js';
import { getRouteSeoMeta, isPrivateAppPath } from '../src/public/seo.js';
import { ThemeProvider } from '../src/theme/ThemeContext.js';

const mockAdminStudio = vi.hoisted(() => ({
  readyState: {
    status: 'ready',
    uptime_s: 200,
    checks: {
      database: { status: 'ok' },
      media_storage: { status: 'ok' },
      migrations: { status: 'ok' }
    }
  },
  nodeInfo: {
    node_name: 'CIP-TEST-NODE',
    capabilities: { vision_worker_connected: true },
    storage: {
      free_bytes: 200 * 1024 * 1024 * 1024,
      total_bytes: 512 * 1024 * 1024 * 1024
    }
  },
  refreshHealth: vi.fn(),
  healthError: null as string | null,
  selectedWorkspaceId: 'ws_1',
  selectedWorkspace: {
    id: 'ws_1',
    name: 'Admin Lab',
    role: 'owner' as 'owner' | 'admin' | 'member' | 'viewer',
    created_at: '2026-12-01T00:00:00.000Z'
  },
  selectedProjectId: 'prj_1'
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
  useStudio: () => mockAdminStudio,
  getStudioErrorMessage: (err: unknown) => (err instanceof Error ? err.message : 'Error')
}));

import {
  AdminAuditSecurityPage,
  AdminDiagnosticsConsolePage,
  AdminJobsDevicesPage,
  AdminLiveSessionsPage,
  AdminOverviewPage,
  AdminUsersWorkspacesPage
} from '../src/admin/AdminConsolePages.js';

const src = (rel: string) =>
  fs.readFileSync(path.resolve(import.meta.dirname, '../src', rel), 'utf8');

function renderAdmin(node: ReactNode): string {
  return renderToStaticMarkup(
    <ThemeProvider>
      <ToastProvider>{node}</ToastProvider>
    </ThemeProvider>
  );
}

describe('Phase 14 Complete Admin Console & Catalog Sync (P55)', () => {
  it('registers all /admin/* routes, admin nav hook, SEO noindex rules, and updates public catalog copy', () => {
    const router = src('router.tsx');
    const shell = src('studio/StudioShell.tsx');
    const catalog = src('public/publicCatalogData.ts');
    const css = src('styles.css');

    for (const route of [
      '/admin',
      '/admin/live',
      '/admin/users',
      '/admin/workspaces',
      '/admin/jobs',
      '/admin/devices',
      '/admin/audit',
      '/admin/security',
      '/admin/diagnostics'
    ]) {
      expect(router).toContain(route);
      expect(isPrivateAppPath(route)).toBe(true);
      expect(getRouteSeoMeta(route, true).robots).toBe('noindex, nofollow');
    }

    expect(shell).toContain('nav-admin-console');
    expect(catalog).not.toContain('Live Target (P49)');
    expect(catalog).not.toContain('completing across P47–P52');
    expect(css).toContain('.cip-admin-banner');
  });

  it('blocks member/viewer roles cleanly and renders full Admin Console screens for owner/admin', () => {
    mockAdminStudio.selectedWorkspace.role = 'viewer';
    const deniedHtml = renderAdmin(<AdminOverviewPage />);
    expect(deniedHtml).toContain('admin-access-denied');
    expect(deniedHtml).toContain('Administrator role required');
    expect(deniedHtml).not.toContain('admin-overview-page');

    mockAdminStudio.selectedWorkspace.role = 'member';
    expect(renderAdmin(<AdminLiveSessionsPage />)).toContain('admin-access-denied');

    mockAdminStudio.selectedWorkspace.role = 'owner';
    const overviewHtml = renderAdmin(<AdminOverviewPage />);
    expect(overviewHtml).toContain('admin-overview-page');
    expect(overviewHtml).toContain('ADMINISTRATION CONSOLE');
    expect(overviewHtml).toContain('Honest Local-First Scope');

    expect(renderAdmin(<AdminLiveSessionsPage />)).toContain('admin-live-sessions-page');
    expect(renderAdmin(<AdminUsersWorkspacesPage />)).toContain('admin-users-workspaces-page');
    expect(renderAdmin(<AdminJobsDevicesPage />)).toContain('admin-jobs-devices-page');
    expect(renderAdmin(<AdminAuditSecurityPage />)).toContain('admin-audit-security-page');
    expect(renderAdmin(<AdminDiagnosticsConsolePage />)).toContain(
      'admin-diagnostics-console-page'
    );
    expect(src('admin/AdminConsolePages.tsx')).toContain('admin-governance-status-card');
    expect(src('lib/api.ts')).toContain('/api/v1/admin/governance-status');
  });
});
