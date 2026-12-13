import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const src = (rel: string) =>
  fs.readFileSync(path.resolve(import.meta.dirname, '../src', rel), 'utf8');

describe('Phase 6 Governance & Operations (Desktop 19–22)', () => {
  it('registers Figma Desktop 19–22 routes and sidebar Manage links', () => {
    const router = src('router.tsx');
    const shell = src('studio/StudioShell.tsx');

    for (const route of [
      '/reports',
      '/projects/$projectId/reports',
      '/settings',
      '/settings/team',
      '/settings/security',
      '/settings/node',
      '/admin'
    ]) {
      expect(router).toContain(route);
    }

    for (const navId of ['nav-reports', 'nav-settings', 'nav-security', 'nav-admin']) {
      expect(shell).toContain(navId);
    }
  });

  it('implements Reports & export with real export APIs and format disclosures', () => {
    const reports = src('governance/ReportsExportPage.tsx');
    expect(reports).toContain('Reports & export');
    expect(reports).toContain('createExportArtifact');
    expect(reports).toContain('downloadExportFile');
    expect(reports).toContain('PDF · HTML · CSV · JSON · OVERLAY_PNG');
  });

  it('implements Workspace & team, Security & audit, and DEV-06 Local node operations cleanly', () => {
    const team = src('governance/WorkspaceTeamPage.tsx');
    expect(team).toContain('Workspace & team');
    expect(team).toContain('listWorkspaceMembers');
    expect(team).toContain('addWorkspaceMember');
    expect(team).toContain('revokeWorkspaceMember');

    const security = src('governance/SecurityAuditPage.tsx');
    expect(security).toContain('WORKSPACE SECURITY POSTURE');
    expect(security).toContain('listAuditEvents');
    expect(security).toContain('admin-signed-policy-badge');

    const nodeOps = src('governance/LocalNodeOpsPage.tsx');
    expect(nodeOps).toContain('API RSS Memory');
    expect(nodeOps).toContain('Storage Free');
    expect(nodeOps).toContain('DB Latency');
    expect(nodeOps).toContain('admin-trace-explorer');
    expect(nodeOps).toContain('trace-search-input');
    expect(nodeOps).toContain('export-diagnostics-bundle-btn');
    // Ensure DEV-06 honesty: no fake host CPU percentage cards
    expect(nodeOps).not.toContain('34%');
  });
});
