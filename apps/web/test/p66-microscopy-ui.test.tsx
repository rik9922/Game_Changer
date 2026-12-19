import { describe, expect, it } from 'vitest';
import { extractResultOverlayBoxes } from '../src/components/VisualCanvasViewer.js';
import { MOBILE_LIVE_PACK_OPTIONS } from '../src/devices/MobileLiveStreamPanel.js';
import { resolveTaskPackExecutionModes } from '../src/jobs/batchAnalysisHelpers.js';
import { PUBLIC_INDUSTRIES, PUBLIC_TASK_PACKS } from '../src/public/publicCatalogData.js';

describe('P66 microscopy & materials lab morphology PWA wiring', () => {
  it('extracts morphology_feature overlay boxes for both pixel and calibrated_um payloads', () => {
    const boxes = extractResultOverlayBoxes({
      coordinate_space: 'calibrated_um',
      feature_count: 2,
      items: [
        {
          asset_id: 'ast_sem_1',
          features: [
            {
              feature_id: 'morph_1',
              label: 'morphology_feature',
              bbox_px: { x: 20, y: 30, width: 42, height: 38 },
              centroid_px: { x: 41, y: 49 },
              equivalent_diameter_um: 19.6
            }
          ]
        }
      ],
      features: [
        {
          id: 'morph_px_1',
          label: 'morphology_feature',
          bbox: { x: 80, y: 90, width: 24, height: 24 }
        }
      ]
    });

    expect(boxes.length).toBe(2);
    expect(boxes[0]).toMatchObject({
      id: 'morph_1',
      tone: 'particle',
      label: 'morph_1 · morphology_feature (19.6um)',
      bbox: { x: 20, y: 30, width: 42, height: 38 }
    });
    expect(boxes[1]).toMatchObject({
      id: 'morph_px_1',
      tone: 'particle'
    });
  });

  it('registers microscopy-materials-morphology across PUBLIC_TASK_PACKS, MOBILE_LIVE_PACK_OPTIONS, and batchAnalysisHelpers', () => {
    const modes = resolveTaskPackExecutionModes({
      id: 'microscopy-materials-morphology',
      display_name: 'Microscopy & Materials Lab Morphology',
      description: 'Zenodo benchmark morphology pack',
      category: 'materials',
      current_status: 'enabled',
      created_at: '2026-12-19T00:00:00Z',
      updated_at: '2026-12-19T00:00:00Z',
      latest_version: {
        id: 'tpv_morph',
        task_pack_id: 'microscopy-materials-morphology',
        version: '0.1.0',
        manifest_hash: 'b'.repeat(64),
        status: 'active',
        manifest: {
          supported_input_kinds: ['image'],
          supports_calibration: true,
          live: { supports_live_input: true, max_fps: 10 },
          parameters_schema: { type: 'object', properties: {} }
        },
        parameters_schema: { type: 'object', properties: {} },
        created_at: '2026-12-19T00:00:00Z'
      }
    } as never);
    expect(modes.supportsLive).toBe(true);
    expect(modes.modeBadge).toBe('LIVE + BATCH');

    const mobileOption = MOBILE_LIVE_PACK_OPTIONS.find(
      (opt) => opt.id === 'microscopy-materials-morphology'
    );
    expect(mobileOption).toBeDefined();
    expect(mobileOption?.version).toBe('0.1.0');

    const publicPack = PUBLIC_TASK_PACKS.find(
      (pack) => pack.id === 'microscopy-materials-morphology'
    );
    expect(publicPack).toBeDefined();
    expect(publicPack?.version).toBe('0.1.0');
    expect(publicPack?.licence).toBe('MIT');
    expect(publicPack?.nonGoals.join(' ').toLowerCase()).toContain('clinical');

    const materialsInd = PUBLIC_INDUSTRIES.find((ind) => ind.slug === 'manufacturing');
    const researchInd = PUBLIC_INDUSTRIES.find((ind) => ind.slug === 'research');
    expect(materialsInd?.recommendedPackIds).toContain('microscopy-materials-morphology');
    expect(researchInd?.recommendedPackIds).toContain('microscopy-materials-morphology');
  });
});
