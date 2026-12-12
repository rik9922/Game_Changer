import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Phase 3 Workspace & Capture Workflow structure', () => {
  it('wires Figma Desktop 01–06 routes in router.tsx and StudioShell', () => {
    const routerCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '../src/router.tsx'),
      'utf8'
    );
    const shellCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '../src/studio/StudioShell.tsx'),
      'utf8'
    );

    for (const route of [
      '/overview',
      '/projects',
      '/projects/$projectId',
      '/capture',
      '/devices'
    ]) {
      expect(routerCode).toContain(route);
    }
    for (const testId of [
      'nav-overview',
      'nav-projects',
      'nav-capture',
      'nav-devices',
      'nav-media'
    ]) {
      expect(shellCode).toContain(testId);
    }
  });

  it('implements Figma Desktop 01–03 page modules using shared UI components and real APIs', () => {
    const overviewCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '../src/studio/WorkspaceOverviewPage.tsx'),
      'utf8'
    );
    const projectsCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '../src/studio/ProjectsPage.tsx'),
      'utf8'
    );
    const detailCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '../src/studio/ProjectDetailPage.tsx'),
      'utf8'
    );

    expect(overviewCode).toContain('Workspace overview');
    expect(overviewCode).toContain('listProjectAnalysisJobs');
    expect(overviewCode).toContain('listProjectDatasets');
    expect(projectsCode).toContain('Search projects...');
    expect(projectsCode).toContain('All projects');
    expect(detailCode).toContain('Readiness checks');
    expect(detailCode).toContain('listCalibrationProfiles');
  });
});
