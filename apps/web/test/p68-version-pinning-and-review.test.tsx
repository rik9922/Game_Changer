import type { AnalysisResult } from '@camera-intel/api-contracts';
import { describe, expect, it } from 'vitest';
import { buildMicroscopyLiveParameters } from '../src/live/LiveAnalysisStudioPage.js';
import { getQueuePriority, getReviewPrimarySummary } from '../src/reviews/ReviewExportPanel.js';

function makeResult(payload: Record<string, unknown>, status = 'complete'): AnalysisResult {
  return {
    id: 'res_p68_1',
    job_id: 'job_p68_1',
    workspace_id: 'ws_1',
    project_id: 'prj_1',
    task_pack_version_id: 'tpv_1',
    schema_version: '1.0',
    status: status as AnalysisResult['status'],
    payload,
    quality: {},
    limitations: [],
    execution: {},
    created_at: '2026-12-19T12:00:00Z'
  };
}

describe('P68 review priority/summary and live microscopy parameter helpers', () => {
  it('assigns review priority and domain-aware primary summaries for manufacturing & microscopy results', () => {
    const mfgReview = makeResult({
      defect_candidate_count: 3,
      human_review_required: true,
      capture_quality_verdict: 'pass'
    });
    expect(getQueuePriority(mfgReview)).toEqual({ label: 'HIGH', tone: 'warning' });
    expect(getReviewPrimarySummary(mfgReview)).toMatchObject({
      label: 'Surface anomaly candidates',
      count: 3,
      queueText: '3 candidates'
    });

    const mfgOptional = makeResult({
      defect_candidate_count: 2,
      human_review_required: false
    });
    expect(getQueuePriority(mfgOptional)).toEqual({ label: 'MEDIUM', tone: 'info' });

    const morphResult = makeResult({
      feature_count: 14,
      coordinate_space: 'calibrated_um',
      morphology_summary: { d50_um: 21.4, mean_circularity: 0.91, mean_solidity: 0.97 }
    });
    expect(getQueuePriority(morphResult)).toEqual({ label: 'LOW', tone: 'neutral' });
    expect(getReviewPrimarySummary(morphResult)).toMatchObject({
      label: 'Morphology features',
      count: 14,
      queueText: '14 features'
    });

    const baseResult = makeResult({ detected_region_count: 5 });
    expect(getReviewPrimarySummary(baseResult)).toMatchObject({
      label: 'Detected regions',
      count: 5,
      queueText: '5 regions'
    });
  });

  it('builds live microscopy stage-micrometer parameters strictly when scale > 0', () => {
    expect(
      buildMicroscopyLiveParameters({
        backgroundPolarity: 'auto',
        stageMicrometerUmPerPx: '',
        stageMicrometerVerified: true,
        stageMicrometerUncertaintyPct: '2.5'
      })
    ).toEqual({ background_polarity: 'auto' });

    expect(
      buildMicroscopyLiveParameters({
        backgroundPolarity: 'dark_on_bright',
        stageMicrometerUmPerPx: '0.5',
        stageMicrometerVerified: false,
        stageMicrometerUncertaintyPct: '1.0'
      })
    ).toEqual({
      background_polarity: 'dark_on_bright',
      stage_micrometer_um_per_px: 0.5,
      stage_micrometer_verified: false
    });

    expect(
      buildMicroscopyLiveParameters({
        backgroundPolarity: 'bright_on_dark',
        stageMicrometerUmPerPx: '0.25',
        stageMicrometerVerified: true,
        stageMicrometerUncertaintyPct: '3.0'
      })
    ).toEqual({
      background_polarity: 'bright_on_dark',
      stage_micrometer_um_per_px: 0.25,
      stage_micrometer_verified: true,
      stage_micrometer_uncertainty_pct: 3.0
    });
  });
});
