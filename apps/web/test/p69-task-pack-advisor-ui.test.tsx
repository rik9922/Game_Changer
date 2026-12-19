import type { LiveResultEnvelopeV1Contract } from '@camera-intel/api-contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  MOBILE_LIVE_PACK_VERSIONS,
  MobileLiveStreamPanel
} from '../src/devices/MobileLiveStreamPanel.js';
import {
  TaskPackAdvisorPanel,
  resolveComparePairVersions
} from '../src/jobs/TaskPackAdvisorPanel.js';
import { mapLiveResultToUiOverlay } from '../src/live/liveStreamClient.js';
import { PUBLIC_TASK_PACKS } from '../src/public/publicCatalogData.js';

describe('P69 Task Pack advisor, comparison UI, mobile version pinning & live segmentation telemetry', () => {
  it('resolves comparison version pair cleanly and renders TaskPackAdvisorPanel controls', () => {
    expect(resolveComparePairVersions([{ version: '0.1.0' }])).toBeNull();
    expect(resolveComparePairVersions([{ version: '0.2.0' }, { version: '0.1.0' }])).toEqual({
      versionA: '0.1.0',
      versionB: '0.2.0'
    });

    const html = renderToStaticMarkup(
      <TaskPackAdvisorPanel
        projectId="prj_1"
        assetId="ast_1"
        assetName="sem_sample.png"
        taskPackId="microscopy-materials-morphology"
        versions={[
          {
            id: 'tpv_1',
            task_pack_id: 'microscopy-materials-morphology',
            version: '0.1.0',
            manifest_version: '1',
            manifest_sha256: 'a'.repeat(64),
            manifest: {},
            parameters_schema: {},
            result_schema: {},
            compatibility: {},
            licence: {},
            status: 'active',
            published_by: null,
            published_at: '2026-12-19T00:00:00Z'
          },
          {
            id: 'tpv_2',
            task_pack_id: 'microscopy-materials-morphology',
            version: '0.2.0',
            manifest_version: '1',
            manifest_sha256: 'b'.repeat(64),
            manifest: {},
            parameters_schema: {},
            result_schema: {},
            compatibility: {},
            licence: {},
            status: 'active',
            published_by: null,
            published_at: '2026-12-19T00:00:00Z'
          }
        ]}
        onPinVersion={vi.fn()}
      />
    );
    expect(html).toContain('Analyze Frame Suitability');
    expect(html).toContain('Compare v0.1.0 vs v0.2.0');
    expect(html).toContain('sem_sample.png');
  });

  it('maps segmentation_mode and polarity_used in liveStreamClient telemetry patch', () => {
    const sample: LiveResultEnvelopeV1Contract = {
      schema_version: 'live.result.v1',
      session_id: 'lsn_p69',
      event_seq: 1,
      frame_seq: 1,
      capture_ts_ms: 1000,
      completed_ts_ms: 1040,
      task_pack_id: 'microscopy-materials-morphology',
      task_pack_version: '0.2.0',
      model_version: 'opencv-microscopy-morphology-0.2',
      coordinate_space: 'calibrated_um',
      calibration_profile_id: null,
      evidence_taxonomy: 'calibrated_physical',
      quality_flags: [],
      abstained: false,
      abstention_reasons: [],
      current_frame: {
        detection_count: 1,
        detections: [],
        segmentation_mode: 'shading_resistant_v2',
        polarity_used: 'dark_on_bright',
        feature_count: 4,
        morphology_summary: { d50_px: 38.0, d50_um: 19.0, mean_circularity: 0.91 }
      } as LiveResultEnvelopeV1Contract['current_frame'],
      session_aggregate: {
        active_tracks: 0,
        tentative_tracks: 0,
        lost_tracks: 0,
        unique_session_count: 4,
        counting_semantics: 'stationary_bench',
        repeated_observations: 1,
        rolling_inference_fps: 3.0,
        latency_p50_ms: 30.0,
        tracking_degraded: false,
        degradation_reasons: []
      },
      timings_ms: {
        decode: 2,
        preprocess: 3,
        inference: 20,
        postprocess: 2,
        worker_total: 27
      }
    };
    const mapped = mapLiveResultToUiOverlay(sample);
    expect(mapped.telemetryPatch.segmentationMode).toBe('shading_resistant_v2');
    expect(mapped.telemetryPatch.polarityUsed).toBe('dark_on_bright');
    expect(mapped.telemetryPatch.morphologyD50Um).toBe(19.0);
  });

  it('exposes multi-version options in MobileLiveStreamPanel and publicCatalogData without breaking v0.1.0 entries', () => {
    expect(
      MOBILE_LIVE_PACK_VERSIONS['microscopy-materials-morphology']?.map((v) => v.version)
    ).toEqual(['0.2.0', '0.1.0']);
    expect(
      MOBILE_LIVE_PACK_VERSIONS['manufacturing-surface-inspection']?.map((v) => v.version)
    ).toEqual(['0.2.0', '0.1.0']);

    const mobileHtml = renderToStaticMarkup(
      <MobileLiveStreamPanel
        projectId="prj_1"
        deviceId="dev_1"
        deviceLabel="Phone Rear"
        deviceToken="tok_1"
      />
    );
    expect(mobileHtml).toContain('mobile-live-stream-panel');

    const microPub = PUBLIC_TASK_PACKS.find((p) => p.id === 'microscopy-materials-morphology');
    const mfgPub = PUBLIC_TASK_PACKS.find((p) => p.id === 'manufacturing-surface-inspection');
    expect(microPub?.availableVersions).toEqual(['0.1.0', '0.2.0']);
    expect(mfgPub?.availableVersions).toEqual(['0.1.0', '0.2.0']);
  });
});
