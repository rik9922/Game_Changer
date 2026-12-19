import { describe, expect, it } from 'vitest';
import { extractResultOverlayBoxes } from '../src/components/VisualCanvasViewer.js';
import { MOBILE_LIVE_PACK_OPTIONS } from '../src/devices/MobileLiveStreamPanel.js';
import { resolveTaskPackExecutionModes } from '../src/jobs/batchAnalysisHelpers.js';
import { PUBLIC_INDUSTRIES, PUBLIC_TASK_PACKS } from '../src/public/publicCatalogData.js';

describe('P62 manufacturing surface inspection PWA wiring', () => {
  it('renders surface anomaly candidate overlays with foreign-alert tone and score suffix', () => {
    const boxes = extractResultOverlayBoxes({
      coordinate_space: 'pixel',
      defect_candidate_count: 2,
      items: [
        {
          asset_id: 'ast_vis_1',
          defect_candidates: [
            {
              candidate_id: 'sfc_1',
              label: 'surface_anomaly_candidate',
              bbox_px: { x: 24, y: 40, width: 48, height: 32 },
              centroid_px: { x: 48, y: 56 },
              peak_score: 7.25
            }
          ]
        }
      ],
      defect_candidates: [
        {
          id: 'sfc_top_1',
          label: 'surface_anomaly_candidate',
          bbox: { x: 10, y: 12, width: 20, height: 18 }
        }
      ]
    });

    expect(boxes.length).toBe(2);
    expect(boxes[0]).toMatchObject({
      id: 'sfc_1',
      tone: 'foreign',
      label: 'sfc_1 · surface_anomaly_candidate (7.25)',
      bbox: { x: 24, y: 40, width: 48, height: 32 }
    });
    expect(boxes[1]).toMatchObject({
      id: 'sfc_top_1',
      tone: 'foreign'
    });
  });

  it('registers manufacturing-surface-inspection across live, mobile, and public catalog with benchmark disclaimers', () => {
    const modes = resolveTaskPackExecutionModes({
      id: 'manufacturing-surface-inspection',
      display_name: 'Manufacturing Surface Inspection',
      description: 'VisA benchmark baseline',
      category: 'manufacturing',
      current_status: 'enabled',
      created_at: '2026-12-19T00:00:00Z',
      updated_at: '2026-12-19T00:00:00Z',
      latest_version: {
        id: 'tpv_mfg',
        task_pack_id: 'manufacturing-surface-inspection',
        version: '0.1.0',
        manifest_hash: 'a'.repeat(64),
        status: 'active',
        manifest: {
          supported_input_kinds: ['image'],
          supports_calibration: true,
          live: { supports_live_input: true, max_fps: 6 },
          parameters_schema: { type: 'object', properties: {} }
        },
        parameters_schema: { type: 'object', properties: {} },
        created_at: '2026-12-19T00:00:00Z'
      }
    } as never);
    expect(modes.supportsLive).toBe(true);
    expect(modes.modeBadge).toBe('LIVE + BATCH');

    const mobileOption = MOBILE_LIVE_PACK_OPTIONS.find(
      (opt) => opt.id === 'manufacturing-surface-inspection'
    );
    expect(mobileOption).toBeDefined();

    const publicPack = PUBLIC_TASK_PACKS.find(
      (pack) => pack.id === 'manufacturing-surface-inspection'
    );
    expect(publicPack).toBeDefined();
    expect(publicPack?.domain).toBe('manufacturing');
    expect(publicPack?.limitations.join(' ').toLowerCase()).toContain('not factory-qualified');
    expect(publicPack?.nonGoals.join(' ').toLowerCase()).toContain('particle');

    const mfgIndustry = PUBLIC_INDUSTRIES.find((ind) => ind.slug === 'manufacturing');
    expect(mfgIndustry?.recommendedPackIds).toContain('manufacturing-surface-inspection');
  });
});
