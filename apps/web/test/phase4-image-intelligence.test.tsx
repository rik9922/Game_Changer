import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const src = (rel: string) =>
  fs.readFileSync(path.resolve(import.meta.dirname, '../src', rel), 'utf8');

describe('Phase 4 Image Intelligence Workflow structure', () => {
  it('registers Figma Desktop 07-11 routes', () => {
    const router = src('router.tsx');
    for (const route of [
      '/projects/$projectId/media/$assetId',
      '/projects/$projectId/media/$assetId/quality',
      '/projects/$projectId/task-packs',
      '/projects/$projectId/analyze',
      '/projects/$projectId/calibrate'
    ]) {
      expect(router).toContain(route);
    }
  });

  it('asset detail enforces the legacy verification gate and preserves originals', () => {
    const code = src('media/AssetDetailPage.tsx');
    expect(code).toContain('LEGACY UNVERIFIED');
    expect(code).toContain('Queue structural verification');
    expect(code).toContain('verifyAssetStructure');
    expect(code).toContain('verifyAssetIntegrity');
    expect(code).toContain('ORIGINAL PRESERVED');
    // content is only requested when verified
    expect(code).toContain("asset.verification_status === 'verified'");
  });

  it('quality workbench only restores verified images as derivatives and labels metrology status', () => {
    const code = src('quality/QualityRestorationPanel.tsx');
    expect(code).toContain("a.verification_status === 'verified'");
    expect(code).toContain('DERIVATIVE ONLY');
    expect(code).toContain('Original media is never overwritten.');
    expect(code).toContain('Not validated for physical planar_mm measurements');
    expect(code).toContain('restoration-metrology-status');
  });

  it('inspection studio separates model output from measurement uncertainty and keeps test hooks', () => {
    const code = src('jobs/JobsQueuePanel.tsx');
    expect(code).toContain('Detection confidence is not measurement uncertainty.');
    expect(code).toContain('MODEL OUTPUT');
    expect(code).toContain('VISUAL OVERLAY ONLY');
    expect(code).toContain('Uncalibrated (pixel-only)');
    for (const id of ['submit-analysis-job', 'job-derivative-caution-confirm', 'jobs-list']) {
      expect(code).toContain(id);
    }
  });

  it('task pack catalogue derives categories from live registry data', () => {
    const code = src('task-packs/TaskPacksPanel.tsx');
    expect(code).toContain('listTaskPacks');
    expect(code).toContain('task-packs-list');
    expect(code).toContain('Register Declarative Task Pack Manifest');
  });

  it('calibration manager keeps pixel-only safeguard and uses Figma token colours in canvas overlays', () => {
    expect(src('calibration/CalibrationPanel.tsx')).toContain('Uncalibrated (pixel-only)');
    const viewer = src('components/VisualCanvasViewer.tsx');
    expect(viewer).toContain('#347A58');
    expect(viewer).not.toContain('#7c3aed');
  });
});
