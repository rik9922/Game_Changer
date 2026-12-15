import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BoundedFrameQueue,
  CameraFrameScheduler,
  type DisposableFrame,
  RollingFpsTracker,
  type VideoFrameCallbackMetaLike,
  type VideoWithRvfcLike,
  fitDimensionsWithinBounds
} from '../src/live/frameScheduler.js';
import {
  LIVE_FRAME_SCHEMA_VERSION,
  type LiveFrameHeaderV1,
  MAX_LIVE_FRAME_HEADER_BYTES,
  MAX_LIVE_FRAME_PACKET_BYTES,
  decodeLiveFramePacket,
  encodeLiveFramePacket
} from '../src/live/liveFrameCodec.js';

function makeTestFrame(seq: number, closeLog: number[]): DisposableFrame {
  let closed = false;
  return {
    seq,
    captureTsMs: 1765809600000 + seq * 50,
    monotonicMs: seq * 50,
    width: 640,
    height: 480,
    mimeType: 'image/jpeg',
    bytes: new Uint8Array([0xff, 0xd8, seq & 0xff, 0xff, 0xd9]),
    close() {
      if (!closed) {
        closed = true;
        closeLog.push(seq);
      }
    }
  };
}

const flushMicrotasks = async () => {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
};

describe('Phase 7 Bounded Frame Scheduler & Live Codec (P48)', () => {
  it('enforces maxQueue=1 latest-frame-wins under slow consumer pressure with zero bitmap leaks', async () => {
    const closeLog: number[] = [];
    const processedSeqs: number[] = [];
    const pendingResolvers: Array<() => void> = [];

    const queue = new BoundedFrameQueue<DisposableFrame>({
      consumer: (frame) => {
        processedSeqs.push(frame.seq);
        return new Promise<void>((resolve) => {
          pendingResolvers.push(resolve);
        });
      }
    });

    // Simulate 60 rapid camera frames arriving while the slow worker completes only every few ticks
    for (let seq = 1; seq <= 60; seq += 1) {
      queue.enqueue(makeTestFrame(seq, closeLog));
      if (seq % 10 === 0 && pendingResolvers.length > 0) {
        const resolve = pendingResolvers.shift()!;
        resolve();
        await flushMicrotasks();
      }
    }

    // Drain any active in-flight + latest waiting frame
    while (
      pendingResolvers.length > 0 ||
      queue.getStats().inFlight > 0 ||
      queue.getStats().queueDepth > 0
    ) {
      const resolve = pendingResolvers.shift();
      if (resolve) resolve();
      await flushMicrotasks();
    }

    const stats = queue.getStats();
    expect(stats.receivedFrames).toBe(60);
    expect(stats.maxObservedInFlight).toBe(1);
    expect(stats.maxObservedQueueDepth).toBe(1);
    expect(stats.completedFrames + stats.droppedSuperseded).toBe(60);
    expect(stats.droppedSuperseded).toBeGreaterThan(40);
    expect(stats.lastCompletedSeq).toBe(60);
    expect(processedSeqs[processedSeqs.length - 1]).toBe(60);
    expect(stats.disposedResources).toBe(60);
    expect(closeLog.length).toBe(60);
  });

  it('closes frames on consumer errors, pause(), and rejects frames after stop()', async () => {
    const closeLog: number[] = [];
    const errs: unknown[] = [];
    let holdFirst!: () => void;

    const queue = new BoundedFrameQueue<DisposableFrame>({
      consumer: (frame) => {
        if (frame.seq === 1) {
          return new Promise<void>((resolve) => {
            holdFirst = resolve;
          });
        }
        if (frame.seq === 6) {
          return Promise.reject(new Error('worker decode fault'));
        }
        return Promise.resolve();
      },
      onError: (err) => errs.push(err)
    });

    expect(queue.enqueue(makeTestFrame(1, closeLog))).toBe('dispatched_now');
    expect(queue.enqueue(makeTestFrame(2, closeLog))).toBe('queued_waiting');
    expect(queue.enqueue(makeTestFrame(3, closeLog))).toBe('superseded_waiting'); // #2 closed now

    // Pause clears waiting #3 immediately
    queue.pause();
    expect(closeLog).toContain(2);
    expect(closeLog).toContain(3);

    expect(queue.enqueue(makeTestFrame(4, closeLog))).toBe('rejected_paused');
    expect(closeLog).toContain(4);

    holdFirst();
    await flushMicrotasks();

    queue.resume();
    expect(queue.enqueue(makeTestFrame(6, closeLog))).toBe('dispatched_now');
    await flushMicrotasks();
    expect(errs.length).toBe(1);

    queue.stop();
    expect(queue.enqueue(makeTestFrame(5, closeLog))).toBe('rejected_stopped');
    expect(queue.getStats().disposedResources).toBe(6);
    expect(closeLog.length).toBe(6);
  });

  it('supports rVFC scheduling, FPS interval throttling, visibility pause, and pagehide cleanup', async () => {
    const closeLog: number[] = [];
    const callbacks: Array<(now: number, meta: VideoFrameCallbackMetaLike) => void> = [];
    const cancelledHandles: number[] = [];
    let nextHandle = 1;
    let fakeNowMs = 1000;

    const listeners = new Map<string, Set<() => void>>();
    const mockDoc = {
      visibilityState: 'visible' as DocumentVisibilityState,
      addEventListener(type: string, cb: EventListenerOrEventListenerObject) {
        const set = listeners.get(type) ?? new Set();
        set.add(cb as () => void);
        listeners.set(type, set);
      },
      removeEventListener(type: string, cb: EventListenerOrEventListenerObject) {
        listeners.get(type)?.delete(cb as () => void);
      }
    };
    const mockWin = {
      addEventListener(type: string, cb: EventListenerOrEventListenerObject) {
        const set = listeners.get(type) ?? new Set();
        set.add(cb as () => void);
        listeners.set(type, set);
      },
      removeEventListener(type: string, cb: EventListenerOrEventListenerObject) {
        listeners.get(type)?.delete(cb as () => void);
      }
    };

    const mockVideo: VideoWithRvfcLike = {
      videoWidth: 1280,
      videoHeight: 720,
      currentTime: 0,
      readyState: 4,
      requestVideoFrameCallback(cb) {
        callbacks.push(cb);
        return nextHandle++;
      },
      cancelVideoFrameCallback(handle) {
        cancelledHandles.push(handle);
      }
    };

    const scheduler = new CameraFrameScheduler({
      video: mockVideo,
      targetFps: 5, // 200ms minimum interval
      nowFn: () => fakeNowMs,
      documentRef: mockDoc,
      windowRef: mockWin,
      captureFrame: async (ctx) => makeTestFrame(ctx.seq, closeLog),
      consumer: async () => undefined
    });

    expect(scheduler.getMode()).toBe('rvfc');
    scheduler.start();

    const triggerRvfc = async (deltaMs: number) => {
      fakeNowMs += deltaMs;
      const cb = callbacks.shift()!;
      cb(fakeNowMs, {
        presentationTime: fakeNowMs,
        expectedDisplayTime: fakeNowMs + 16,
        width: 1280,
        height: 720,
        mediaTime: fakeNowMs / 1000,
        presentedFrames: 1
      });
      await flushMicrotasks();
    };

    await triggerRvfc(0); // dispatched
    await triggerRvfc(50); // throttled (<200ms)
    await triggerRvfc(200); // dispatched (>=250ms)

    expect(scheduler.getSnapshot().queue.dispatchedFrames).toBe(2);
    expect(scheduler.getSnapshot().queue.droppedIntervalThrottled).toBe(1);

    // Background tab hides -> scheduler pauses
    mockDoc.visibilityState = 'hidden';
    for (const cb of listeners.get('visibilitychange') ?? []) cb();
    expect(scheduler.getSnapshot().visibilityPaused).toBe(true);

    // Pagehide tears down everything & cancels pending callback handle
    for (const cb of listeners.get('pagehide') ?? []) cb();
    expect(cancelledHandles.length).toBe(1);
    expect(closeLog.length).toBe(2);
  });

  it('deduplicates unchanged video.currentTime frames in rAF fallback mode', async () => {
    const closeLog: number[] = [];
    const rafQueue: Array<(t: number) => void> = [];
    let rafId = 1;
    let fakeNow = 500;

    const origRaf = globalThis.requestAnimationFrame;
    const origCancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafId++;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = (() => undefined) as typeof cancelAnimationFrame;

    try {
      const videoNoRvfc: VideoWithRvfcLike = {
        videoWidth: 640,
        videoHeight: 480,
        currentTime: 0.1,
        readyState: 4
      };

      const scheduler = new CameraFrameScheduler({
        video: videoNoRvfc,
        targetFps: 30,
        nowFn: () => fakeNow,
        captureFrame: async (ctx) => makeTestFrame(ctx.seq, closeLog),
        consumer: async () => undefined
      });
      expect(scheduler.getMode()).toBe('raf_fallback');
      scheduler.start();

      // Tick 1: currentTime 0.1 -> captured
      rafQueue.shift()!(fakeNow);
      await flushMicrotasks();
      // Tick 2: unchanged currentTime 0.1 -> skipped
      fakeNow += 40;
      rafQueue.shift()!(fakeNow);
      await flushMicrotasks();
      // Tick 3: advanced currentTime 0.2 -> captured
      fakeNow += 40;
      videoNoRvfc.currentTime = 0.2;
      rafQueue.shift()!(fakeNow);
      await flushMicrotasks();

      expect(scheduler.getSnapshot().queue.receivedFrames).toBe(2);
      scheduler.stop();
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancel;
    }
  });

  it('encodes & decodes binary live.frame.v1 packets and enforces 8 KiB header / 2 MiB size caps', () => {
    const header: LiveFrameHeaderV1 = {
      schema_version: LIVE_FRAME_SCHEMA_VERSION,
      session_id: 'lsn_01',
      stream_id: 'str_01',
      seq: 7,
      capture_ts_ms: 1765809600123,
      monotonic_ms: 48210,
      device_id: null,
      camera_label: 'FaceTime HD Camera',
      width: 640,
      height: 480,
      rotation_deg: 0,
      mime_type: 'image/jpeg',
      task_pack_id: 'particle-inspection',
      task_pack_version: '0.1.0',
      calibration_profile_id: null,
      client_quality_hint: { mean_luminance: 140, sharpness_var: 92 }
    };
    const payload = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const packet = encodeLiveFramePacket(header, payload);
    const decoded = decodeLiveFramePacket(packet);

    expect(decoded.header).toEqual(header);
    expect(Array.from(decoded.frameBytes)).toEqual([1, 2, 3, 4, 5, 6]);

    // Reject oversized header
    expect(() =>
      encodeLiveFramePacket(
        { ...header, camera_label: 'x'.repeat(MAX_LIVE_FRAME_HEADER_BYTES + 100) },
        payload
      )
    ).toThrow(/header size/i);

    // Reject oversized packet
    expect(() =>
      encodeLiveFramePacket(header, new Uint8Array(MAX_LIVE_FRAME_PACKET_BYTES + 1))
    ).toThrow(/Binary packet size/i);

    // Reject truncated buffer
    expect(() => decodeLiveFramePacket(new Uint8Array([0, 0]))).toThrow(/Truncated/);

    // Reject empty frame payloads on both encode and decode
    expect(() => encodeLiveFramePacket(header, new Uint8Array(0))).toThrow(/non-empty/i);
    const headerOnly = new TextEncoder().encode(JSON.stringify(header));
    const malformedEmptyPayload = new Uint8Array(4 + headerOnly.byteLength);
    new DataView(malformedEmptyPayload.buffer).setUint32(0, headerOnly.byteLength, false);
    malformedEmptyPayload.set(headerOnly, 4);
    expect(() => decodeLiveFramePacket(malformedEmptyPayload)).toThrow(/no frame payload/i);
  });

  it('computes bounded FPS, p50 latency, dimension scaling, and batch-only pack guard', () => {
    const tracker = new RollingFpsTracker({ windowMs: 1000 });
    tracker.recordPresented(100);
    tracker.recordPresented(200);
    tracker.recordInferenceComplete(250, 45);
    tracker.recordInferenceComplete(450, 65);
    expect(tracker.getPreviewFps(500)).toBe(2);
    expect(tracker.getLatencyPercentileMs(50)).toBe(45);
    expect(tracker.getResultAgeMs(600)).toBe(150);

    expect(fitDimensionsWithinBounds(1920, 1080, 640, 480)).toEqual({ width: 640, height: 360 });
    expect(fitDimensionsWithinBounds(320, 240, 640, 480)).toEqual({ width: 320, height: 240 });

    const studioSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../src/live/LiveAnalysisStudioPage.tsx'),
      'utf8'
    );
    expect(studioSrc).toContain('Batch-Only Task Pack Selected');
    expect(studioSrc).toContain('disabled={!packCandidate}');
  });
});
