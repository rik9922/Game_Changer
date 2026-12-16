import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LiveEventDrawer } from '../src/live/LiveEventDrawer.js';
import { LiveOverlayCanvas } from '../src/live/LiveOverlayCanvas.js';
import { LiveStatusStrip } from '../src/live/LiveStatusStrip.js';
import {
  INITIAL_LIVE_METRICS,
  LIVE_SESSION_STATES,
  LIVE_STATUS_CATALOG,
  type LiveStatusCode,
  buildLabelledHarnessTick,
  deriveLiveStatusCode,
  isOverlayStale,
  transitionLiveState
} from '../src/live/liveSessionMachine.js';
import { getRouteSeoMeta } from '../src/public/seo.js';

const ALL_STATUS_CODES: LiveStatusCode[] = [
  'camera_ready',
  'camera_permission_required',
  'camera_initialising',
  'preview_active',
  'inference_loading',
  'inference_active',
  'processing_delayed',
  'frame_queue_full',
  'frames_dropped',
  'model_unavailable',
  'worker_unavailable',
  'session_paused',
  'session_reconnecting',
  'session_degraded',
  'session_completed',
  'session_failed'
];

describe('Phase 6 Live Analysis Frontend & Session UX (P47)', () => {
  it('supports all 14 canonical live states and enforces valid transitions', () => {
    expect(LIVE_SESSION_STATES.length).toBe(14);

    let s = transitionLiveState('created', { type: 'REQUIRE_PERMISSION' });
    expect(s).toBe('camera_permission_required');
    s = transitionLiveState(s, { type: 'REQUEST_CAMERA' });
    expect(s).toBe('camera_initialising');
    s = transitionLiveState(s, { type: 'CAMERA_READY' });
    expect(s).toBe('ready');
    s = transitionLiveState(s, { type: 'START_SESSION' });
    expect(s).toBe('starting');
    s = transitionLiveState(s, { type: 'WORKER_READY' });
    expect(s).toBe('running');
    s = transitionLiveState(s, { type: 'PAUSE' });
    expect(s).toBe('paused');
    s = transitionLiveState(s, { type: 'RESUME' });
    expect(s).toBe('running');
    s = transitionLiveState(s, { type: 'DISCONNECT' });
    expect(s).toBe('reconnecting');
    s = transitionLiveState(s, { type: 'EXPIRE' });
    expect(s).toBe('expired');

    // Terminal states reject stray transitions cleanly
    expect(transitionLiveState('expired', { type: 'RESUME' })).toBe('expired');
    expect(transitionLiveState('completed', { type: 'START_SESSION' })).toBe('completed');
  });

  it('defines all 16 accessible live status descriptors and enforces worker/stale truthfulness', () => {
    for (const code of ALL_STATUS_CODES) {
      const desc = LIVE_STATUS_CATALOG[code];
      expect(desc.label.length).toBeGreaterThan(2);
      expect(desc.glyph.length).toBeGreaterThan(0);
    }

    expect(
      deriveLiveStatusCode({
        sessionState: 'running',
        cameraActive: true,
        workerConnected: false,
        harnessRunning: false
      })
    ).toBe('worker_unavailable');

    expect(
      deriveLiveStatusCode({
        sessionState: 'running',
        cameraActive: true,
        workerConnected: true,
        resultAgeMs: 2200,
        staleAfterMs: 1500
      })
    ).toBe('processing_delayed');

    expect(isOverlayStale(1500, 1500)).toBe(false);
    expect(isOverlayStale(1501, 1500)).toBe(true);
  });

  it('labels harness events explicitly and enforces pixel fallback vs calibrated mm bounds', () => {
    const pixelTick = buildLabelledHarnessTick(1, {
      hasCalibration: false,
      countingPolicy: 'stationary_bench',
      elapsedSec: 5,
      seq: 1
    });
    expect(pixelTick.event.isHarnessTest).toBe(true);
    expect(pixelTick.metrics.coordinateSpace).toBe('pixel');
    expect(pixelTick.metrics.uncertaintyMm).toBeNull();
    expect(pixelTick.detections[0]?.diameterMm).toBeNull();

    const mmTick = buildLabelledHarnessTick(2, {
      hasCalibration: true,
      countingPolicy: 'flow_counting',
      elapsedSec: 12,
      seq: 2
    });
    expect(mmTick.metrics.coordinateSpace).toBe('planar_mm');
    expect(mmTick.metrics.uncertaintyMm).toBe(0.08);
    expect(mmTick.detections[0]?.diameterMm).toBe(3.42);
  });

  it('renders LiveOverlayCanvas, LiveStatusStrip, and LiveEventDrawer with ARIA/truthfulness tags', () => {
    const tick = buildLabelledHarnessTick(1, {
      hasCalibration: true,
      countingPolicy: 'stationary_bench',
      elapsedSec: 9,
      seq: 3
    });
    const staleMetrics = { ...tick.metrics, resultAgeMs: 2100 };

    const overlayHtml = renderToStaticMarkup(
      createElement(LiveOverlayCanvas, { detections: tick.detections, metrics: staleMetrics })
    );
    expect(overlayHtml).toContain('UI HARNESS TEST EVENT');
    expect(overlayHtml).toContain('Stale: 2.1s ago');
    expect(overlayHtml).toContain('#04');
    expect(overlayHtml).toContain('3.42 mm');

    const abstainedHtml = renderToStaticMarkup(
      createElement(LiveOverlayCanvas, {
        detections: [],
        metrics: { ...INITIAL_LIVE_METRICS(false, 'stationary_bench'), abstained: true }
      })
    );
    expect(abstainedHtml).toContain('Insufficient Evidence / Quality Gate');

    const stripHtml = renderToStaticMarkup(
      createElement(LiveStatusStrip, {
        statusCode: 'preview_active',
        cameraActive: true,
        resolutionLabel: '1280x720',
        workerConnected: false,
        focusMode: false,
        onToggleFocus: () => undefined
      })
    );
    expect(stripHtml).toContain('aria-live="polite"');
    expect(stripHtml).toContain('HARDWARE CAM ON');
    expect(stripHtml).toContain('Frames Ephemeral (Not Saved)');

    const drawerHtml = renderToStaticMarkup(
      createElement(LiveEventDrawer, {
        event: tick.event,
        projectId: 'proj_1',
        onClose: () => undefined
      })
    );
    expect(drawerHtml).toContain('live-event-drawer');
    expect(drawerHtml).toContain('#04');
  });

  it('registers all 6 /live* routes in router.tsx with noindex SEO metadata', () => {
    const routerCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '../src/router.tsx'),
      'utf8'
    );
    const liveRoutes = [
      "path: '/live'",
      "path: '/live/setup'",
      "path: '/live/session/$sessionId'",
      "path: '/live/session/$sessionId/summary'",
      "path: '/live/sessions'",
      "path: '/live/sessions/$sessionId'"
    ];
    for (const r of liveRoutes) {
      expect(routerCode).toContain(r);
      expect(getRouteSeoMeta(r.replace("path: '", '').replace("'", ''), true).robots).toBe(
        'noindex, nofollow'
      );
    }
  });

  it('wires optional bounded MediaRecorder live clip recording and teardown in LiveWorkspacePage', () => {
    const livePageCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '../src/live/LiveAnalysisStudioPage.tsx'),
      'utf8'
    );
    expect(livePageCode).toContain('LIVE_CLIP_MAX_SECONDS = 30');
    expect(livePageCode).toContain('new MediaRecorder');
    expect(livePageCode).toContain('stopClipRecorder(false)');
    expect(livePageCode).toContain('data-testid="live-record-clip-btn"');
  });
});
