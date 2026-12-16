import fs from 'node:fs';
import path from 'node:path';
import type { LiveSession, MediaAsset, TaskPackSummary } from '@camera-intel/api-contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  buildVideoSamplingConfig,
  getAssetVerificationBadge,
  packDeclaresVideoSampling,
  partitionAssetsByVerification,
  resolveTaskPackExecutionModes
} from '../src/jobs/batchAnalysisHelpers.js';
import { liveSessionDtoToRecord } from '../src/live/liveSessionMachine.js';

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

import { JobsQueuePanel } from '../src/jobs/JobsQueuePanel.js';

function makeAsset(overrides: Partial<MediaAsset>): MediaAsset {
  return {
    id: 'ast_1',
    project_id: 'prj_1',
    asset_kind: 'image',
    state: 'ready',
    verification_status: 'verified',
    original_filename: 'sample.jpg',
    mime_type: 'image/jpeg',
    byte_size: 4096,
    sha256: 'a'.repeat(64),
    width: 1280,
    height: 720,
    duration_ms: null,
    retention_mode: 'standard',
    retention_expires_at: null,
    legal_hold_active: false,
    soft_deleted_at: null,
    purged_at: null,
    created_at: '2026-12-16T00:00:00Z',
    updated_at: '2026-12-16T00:00:00Z',
    verified_probed_at: '2026-12-16T00:00:05Z',
    ...overrides
  } as MediaAsset;
}

function makePack(id: string, liveSupport: boolean, withVideoSchema = false): TaskPackSummary {
  return {
    id,
    display_name: id,
    description: 'Pack',
    category: 'inspection',
    current_status: 'enabled',
    created_at: '2026-12-16T00:00:00Z',
    updated_at: '2026-12-16T00:00:00Z',
    latest_version: {
      id: `tpv_${id}`,
      task_pack_id: id,
      version: '0.1.0',
      manifest_hash: 'b'.repeat(64),
      status: 'active',
      manifest: {
        supported_input_kinds: withVideoSchema ? ['image', 'video'] : ['image'],
        supports_calibration: id === 'particle-inspection',
        live: {
          supports_live_input: liveSupport,
          max_fps: liveSupport ? 8 : undefined
        },
        parameters_schema: {
          type: 'object',
          additionalProperties: false,
          properties: withVideoSchema
            ? { video_sampling: { type: 'object' } }
            : { calibration: { type: 'object' } }
        }
      },
      parameters_schema: {
        type: 'object',
        additionalProperties: false,
        properties: { calibration: { type: 'object' } }
      },
      created_at: '2026-12-16T00:00:00Z'
    }
  } as unknown as TaskPackSummary;
}

describe('Phase 12 Harmonised Batch Image/Video Analysis (P53) & P51/P52 Helpers', () => {
  it('partitions assets across P15 verification states and resolves image/video badges accurately', () => {
    const assets: MediaAsset[] = [
      makeAsset({
        id: 'a_ver',
        asset_kind: 'image',
        state: 'ready',
        verification_status: 'verified'
      }),
      makeAsset({
        id: 'a_vid',
        asset_kind: 'video',
        mime_type: 'video/mp4',
        duration_ms: 8500,
        state: 'quarantined',
        verification_status: 'pending_verification',
        verified_probed_at: null
      }),
      makeAsset({
        id: 'a_leg',
        asset_kind: 'image',
        state: 'ready',
        verification_status: 'legacy_unverified',
        verified_probed_at: null
      }),
      makeAsset({
        id: 'a_fail',
        asset_kind: 'video',
        mime_type: 'video/webm',
        state: 'verification_failed',
        verification_status: 'verification_failed',
        verified_probed_at: null
      })
    ];

    const part = partitionAssetsByVerification(assets);
    expect(part.totalCount).toBe(4);
    expect(part.verified).toHaveLength(1);
    expect(part.verifyingOrQuarantined).toHaveLength(1);
    expect(part.legacyUnverified).toHaveLength(1);
    expect(part.failedOrBlocked).toHaveLength(1);
    expect(part.imageCount).toBe(2);
    expect(part.videoCount).toBe(2);
    expect(part.readinessPercent).toBe(25);

    expect(getAssetVerificationBadge(assets[0]!).label).toBe('P15 VERIFIED');
    expect(getAssetVerificationBadge(assets[1]!).canVerify).toBe(true);
    expect(getAssetVerificationBadge(assets[2]!).label).toBe('LEGACY UNVERIFIED');
    expect(getAssetVerificationBadge(assets[3]!).tone).toBe('danger');
  });

  it('resolves shared Task Pack live/batch contracts and clamps bounded video sampling cleanly', () => {
    const liveCapable = resolveTaskPackExecutionModes(makePack('particle-inspection', true));
    expect(liveCapable.modeBadge).toBe('LIVE + BATCH');
    expect(liveCapable.supportsLive).toBe(true);
    expect(liveCapable.maxLiveFps).toBe(8);
    expect(liveCapable.version).toBe('0.1.0');
    expect(liveCapable.supportsCalibration).toBe(true);

    const batchOnly = resolveTaskPackExecutionModes(makePack('calibration-check', false));
    expect(batchOnly.modeBadge).toBe('BATCH ONLY');
    expect(batchOnly.supportsLive).toBe(false);
    expect(batchOnly.maxLiveFps).toBeNull();

    const clamped = buildVideoSamplingConfig({
      enabled: true,
      sampleFps: 30,
      maxFrames: 250,
      strategy: 'keyframe_hint'
    });
    expect(clamped.sample_fps).toBe(5);
    expect(clamped.max_frames).toBe(60);
    expect(clamped.estimatedWindowSec).toBe(12);

    expect(packDeclaresVideoSampling(makePack('particle-inspection', true, false))).toBe(false);
    expect(packDeclaresVideoSampling(makePack('future-video-pack', true, true))).toBe(true);
  });

  it('maps server LiveSession DTO cleanly into UI LiveSessionRecord without stale placeholders', () => {
    const dto: LiveSession = {
      id: 'lsn_server_1',
      workspace_id: 'ws_1',
      project_id: 'prj_1',
      device_id: 'dev_mob_1',
      created_by_user_id: 'usr_1',
      task_pack_id: 'particle-inspection',
      task_pack_version: '0.1.0',
      task_pack_manifest_hash: 'c'.repeat(64),
      model_deployment_id: null,
      calibration_profile_id: 'cal_1',
      processing_location: 'local_worker_python',
      status: 'running',
      source_label: 'Paired Device: Pixel 9',
      config: { target_fps: 4, counting_semantics: 'flow_counting' },
      summary: { unique_session_count: 19, coordinate_space: 'planar_mm' },
      last_event_seq: 5,
      started_at: '2026-12-16T02:00:00.000Z',
      ended_at: null,
      last_heartbeat_at: '2026-12-16T02:01:00.000Z',
      created_at: '2026-12-16T02:00:00.000Z',
      updated_at: '2026-12-16T02:01:00.000Z'
    };

    const rec = liveSessionDtoToRecord(dto, 'Grain Benchmark');
    expect(rec.serverBacked).toBe(true);
    expect(rec.deviceId).toBe('dev_mob_1');
    expect(rec.taskPackVersion).toBe('0.1.0');
    expect(rec.countingPolicy).toBe('flow_counting');
    expect(rec.metrics.uniqueSessionCount).toBe(19);
    expect(rec.metrics.coordinateSpace).toBe('planar_mm');
    expect(rec.metrics.sourceMode).toBe('live_worker_stream');
  });

  it('renders JobsQueuePanel SSR with P15 readiness strip, shared Task Pack banner, and dual-theme CSS tokens', () => {
    const html = renderToStaticMarkup(
      <JobsQueuePanel
        workspaceId="ws_1"
        projectId="prj_1"
        canSubmitJobs
        taskPacks={[makePack('baseline-inspection', true), makePack('calibration-check', false)]}
        assets={[
          makeAsset({ id: 'ast_img', original_filename: 'sand_01.jpg' }),
          makeAsset({
            id: 'ast_vid',
            asset_kind: 'video',
            mime_type: 'video/mp4',
            original_filename: 'conveyor.mp4',
            verification_status: 'legacy_unverified'
          })
        ]}
      />
    );

    expect(html).toContain('batch-p15-readiness-strip');
    expect(html).toContain('batch-pack-contract-banner');
    expect(html).toContain('LIVE + BATCH');
    expect(html).toContain('Open in Live Analysis');
    expect(html).toContain('P15 VERIFIED');
    expect(html).toContain('LEGACY UNVERIFIED');
    expect(html).toContain('Verify P15');

    const css = fs.readFileSync(path.resolve(import.meta.dirname, '../src/styles.css'), 'utf8');
    expect(css).toContain('.cip-batch-readiness-strip');
    expect(css).toContain('.cip-batch-mode-banner');
    expect(css).toContain('var(--cip-surface-soft)');
    expect(css).toContain('var(--cip-text-primary)');
  });
});
