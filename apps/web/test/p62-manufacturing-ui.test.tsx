import { describe, expect, it } from 'vitest';
import { extractResultOverlayBoxes } from '../src/components/VisualCanvasViewer.js';
import { MOBILE_LIVE_PACK_OPTIONS } from '../src/devices/MobileLiveStreamPanel.js';
import { resolveTaskPackExecutionModes } from '../src/jobs/batchAnalysisHelpers.js';
import { mapLiveResultToUiOverlay } from '../src/live/liveStreamClient.js';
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

    const thresholdParam = publicPack?.parameters.find((p) => p.name === 'anomaly_threshold');
    expect(thresholdParam?.constraints).toBe('1.0 .. 25.0');
    expect(publicPack?.parameters.some((p) => p.name === 'pixel_z_threshold')).toBe(true);
  });

  it('maps manufacturing live telemetry fields into telemetryPatch cleanly', () => {
    const mapped = mapLiveResultToUiOverlay({
      schema_version: 'live.result.v1',
      session_id: 'lsn_mfg_1',
      event_seq: 1,
      frame_seq: 1,
      capture_ts_ms: 1000,
      completed_ts_ms: 1020,
      task_pack_id: 'manufacturing-surface-inspection',
      task_pack_version: '0.2.0',
      model_version: 'opencv-surface-coreset-v2@0.2.0',
      coordinate_space: 'pixel',
      calibration_profile_id: null,
      evidence_taxonomy: 'model_derived',
      quality_flags: [],
      abstained: false,
      abstention_reasons: [],
      current_frame: {
        detection_count: 1,
        detections: [],
        anomaly_score: 6.42,
        glare_suppressed_fraction: 0.084,
        scoring_mode: 'hybrid_coreset_chroma_v2',
        capture_quality_verdict: 'pass',
        human_review_required: true,
        benchmark_status: 'tier1_public_visa_benchmark_not_factory_qualified'
      } as never,
      session_aggregate: {
        counting_semantics: 'stationary_bench',
        active_tracks: 1,
        tentative_tracks: 0,
        lost_tracks: 0,
        unique_session_count: 1,
        frames_processed: 1,
        frames_abstained: 0,
        frames_dropped_superseded: 0,
        drop_ratio: 0,
        rolling_inference_fps: 5,
        latency_p50_ms: 12,
        latency_p95_ms: 14,
        tracking_degraded: false,
        degradation_reasons: []
      },
      milestone_events: [],
      timings_ms: {
        decode: 2,
        preprocess: 1,
        inference: 8,
        postprocess: 1,
        worker_total: 12
      },
      worker_rss_mb: 150
    });

    expect(mapped.telemetryPatch.anomalyScore).toBe(6.42);
    expect(mapped.telemetryPatch.glareSuppressedFraction).toBe(0.084);
    expect(mapped.telemetryPatch.scoringMode).toBe('hybrid_coreset_chroma_v2');
    expect(mapped.telemetryPatch.captureQualityVerdict).toBe('pass');
    expect(mapped.telemetryPatch.humanReviewRequired).toBe(true);
    expect(mapped.telemetryPatch.benchmarkStatus).toBe(
      'tier1_public_visa_benchmark_not_factory_qualified'
    );
  });
});
