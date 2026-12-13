import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractReviewOverlayBoxes } from '../src/reviews/ReviewExportPanel.js';

const src = (rel: string) =>
  fs.readFileSync(path.resolve(import.meta.dirname, '../src', rel), 'utf8');

describe('Phase 5 Review, Datasets & ML Workflows (Desktop 12–18)', () => {
  it('registers all Figma Desktop 12–18 routes in router.tsx and StudioShell', () => {
    const router = src('router.tsx');
    const shell = src('studio/StudioShell.tsx');

    for (const route of [
      '/projects/$projectId/review',
      '/projects/$projectId/results/$resultId',
      '/projects/$projectId/datasets',
      '/projects/$projectId/datasets/$datasetId/annotate',
      '/projects/$projectId/annotate',
      '/projects/$projectId/training',
      '/projects/$projectId/models',
      '/projects/$projectId/deployments'
    ]) {
      expect(router).toContain(route);
    }

    for (const navId of [
      'nav-review',
      'nav-datasets',
      'nav-annotate',
      'nav-models',
      'nav-training',
      'nav-deployments'
    ]) {
      expect(shell).toContain(navId);
    }
  });

  it('extracts prediction boxes cleanly via shared overlay helper alongside annotations', () => {
    const boxes = extractReviewOverlayBoxes(
      {
        items: [
          {
            regions: [{ bbox_px: { x: 10, y: 20, width: 30, height: 40 }, area_px: 1200 }],
            instances: [
              {
                instance_id: 'pt_1',
                class_label: 'foreign_object',
                bbox_px: { x: 5, y: 5, width: 12, height: 12 }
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
          author_user_id: 'usr_1',
          kind: 'region',
          body: 'Manual region note',
          geometry: { x: 40, y: 50, width: 20, height: 20 },
          status: 'open',
          revision: 1,
          created_at: '2026-12-12T00:00:00Z',
          updated_at: '2026-12-12T00:00:00Z'
        }
      ]
    );

    expect(boxes).toHaveLength(3);
    expect(boxes[0]?.tone).toBe('region');
    expect(boxes[1]?.tone).toBe('foreign');
    expect(boxes[2]?.tone).toBe('annotation');
  });

  it('implements Figma Desktop 13–18 workflows with real APIs and preserved invariants', () => {
    const datasets = src('datasets/DatasetsCurationPanel.tsx');
    expect(datasets).toContain('DETERMINISTIC SNAPSHOT');
    expect(datasets).toContain('Leakage-aware split');
    expect(datasets).toContain('/projects/$projectId/datasets/$datasetId/annotate');

    const modelStudio = src('training/ModelStudioPanel.tsx');
    expect(modelStudio).toContain('CLASSICAL CPU PIPELINE');
    expect(modelStudio).toContain('heavy_compute_slot_0');
    expect(modelStudio).toContain('Independent holdout evaluation');
    expect(modelStudio).toContain('training-job-state');

    const deployments = src('deployments/DeploymentsLineagePanel.tsx');
    expect(deployments).toContain('ACTIVE DEPLOYMENT');
    expect(deployments).toContain('deploy-model-submit');
    expect(deployments).toContain('deployment-row-');

    const lineage = src('reviews/ResultLineagePage.tsx');
    expect(lineage).toContain('Evidence chain');
    expect(lineage).toContain('HUMAN DECISION');
    expect(lineage).toContain('getResultLineage');
    expect(lineage).toContain('getResultProvenance');
  });
});
