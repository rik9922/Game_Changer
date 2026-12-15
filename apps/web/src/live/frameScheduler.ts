export type FrameMimeType = 'image/jpeg' | 'image/webp' | 'image/png';

export interface DisposableFrame {
  seq: number;
  captureTsMs: number;
  monotonicMs: number;
  width: number;
  height: number;
  mimeType: FrameMimeType;
  bytes?: Uint8Array;
  bitmap?: { close(): void };
  close(): void;
}

export type EnqueueOutcome =
  | 'dispatched_now'
  | 'queued_waiting'
  | 'superseded_waiting'
  | 'rejected_paused'
  | 'rejected_stopped';

export interface BoundedQueueStats {
  receivedFrames: number;
  dispatchedFrames: number;
  completedFrames: number;
  failedFrames: number;
  droppedSuperseded: number;
  droppedIntervalThrottled: number;
  droppedQualityRejected: number;
  droppedTransportBusy: number;
  droppedPaused: number;
  droppedAfterStop: number;
  disposedResources: number;
  inFlight: number;
  queueDepth: number;
  maxObservedInFlight: number;
  maxObservedQueueDepth: number;
  lastCompletedSeq: number | null;
}

function safeClose(frame: { close(): void }): boolean {
  try {
    frame.close();
    return true;
  } catch {
    return false;
  }
}

/**
 * Latest-frame-wins bounded queue enforcing strict `maxInFlight = 1` and `maxQueue = 1`
 * (`O(1)` memory footprint under slow workers or backpressure spikes).
 */
export class BoundedFrameQueue<T extends { seq: number; close(): void }> {
  private readonly consumer: (frame: T) => Promise<void>;
  private readonly onError?: (err: unknown, frame: T) => void;
  private inFlight = 0;
  private waitingSlot: T | null = null;
  private paused = false;
  private stopped = false;

  private receivedFrames = 0;
  private dispatchedFrames = 0;
  private completedFrames = 0;
  private failedFrames = 0;
  private droppedSuperseded = 0;
  private droppedIntervalThrottled = 0;
  private droppedQualityRejected = 0;
  private droppedTransportBusy = 0;
  private droppedPaused = 0;
  private droppedAfterStop = 0;
  private disposedResources = 0;
  private maxObservedInFlight = 0;
  private maxObservedQueueDepth = 0;
  private lastCompletedSeq: number | null = null;

  constructor(opts: {
    consumer: (frame: T) => Promise<void>;
    onError?: (err: unknown, frame: T) => void;
  }) {
    this.consumer = opts.consumer;
    this.onError = opts.onError;
  }

  enqueue(frame: T): EnqueueOutcome {
    this.receivedFrames += 1;

    if (this.stopped) {
      if (safeClose(frame)) this.disposedResources += 1;
      this.droppedAfterStop += 1;
      return 'rejected_stopped';
    }

    if (this.paused) {
      if (safeClose(frame)) this.disposedResources += 1;
      this.droppedPaused += 1;
      return 'rejected_paused';
    }

    if (this.inFlight === 0) {
      this.dispatchFrame(frame);
      return 'dispatched_now';
    }

    if (this.waitingSlot !== null) {
      if (safeClose(this.waitingSlot)) this.disposedResources += 1;
      this.droppedSuperseded += 1;
      this.waitingSlot = frame;
      return 'superseded_waiting';
    }

    this.waitingSlot = frame;
    if (this.maxObservedQueueDepth < 1) {
      this.maxObservedQueueDepth = 1;
    }
    return 'queued_waiting';
  }

  recordIntervalThrottled(): void {
    this.droppedIntervalThrottled += 1;
  }

  recordQualityRejected(): void {
    this.droppedQualityRejected += 1;
  }

  recordTransportBusy(): void {
    this.droppedTransportBusy += 1;
  }

  pause(): void {
    this.paused = true;
    if (this.waitingSlot !== null) {
      if (safeClose(this.waitingSlot)) this.disposedResources += 1;
      this.waitingSlot = null;
      this.droppedPaused += 1;
    }
  }

  resume(): void {
    if (this.stopped) return;
    this.paused = false;
    this.pumpWaiting();
  }

  stop(): void {
    this.stopped = true;
    this.paused = true;
    if (this.waitingSlot !== null) {
      if (safeClose(this.waitingSlot)) this.disposedResources += 1;
      this.waitingSlot = null;
      this.droppedAfterStop += 1;
    }
  }

  isPaused(): boolean {
    return this.paused;
  }

  isStopped(): boolean {
    return this.stopped;
  }

  private dispatchFrame(frame: T): void {
    this.inFlight += 1;
    if (this.inFlight > this.maxObservedInFlight) {
      this.maxObservedInFlight = this.inFlight;
    }
    this.dispatchedFrames += 1;

    let runPromise: Promise<void>;
    try {
      runPromise = Promise.resolve(this.consumer(frame));
    } catch (syncErr) {
      runPromise = Promise.reject(syncErr);
    }

    runPromise
      .then(
        () => {
          this.completedFrames += 1;
          this.lastCompletedSeq = frame.seq;
        },
        (err) => {
          this.failedFrames += 1;
          this.onError?.(err, frame);
        }
      )
      .finally(() => {
        if (safeClose(frame)) this.disposedResources += 1;
        this.inFlight = Math.max(0, this.inFlight - 1);
        this.pumpWaiting();
      });
  }

  private pumpWaiting(): void {
    if (this.stopped || this.paused || this.inFlight > 0) return;
    const next = this.waitingSlot;
    if (!next) return;
    this.waitingSlot = null;
    this.dispatchFrame(next);
  }

  getStats(): BoundedQueueStats {
    return {
      receivedFrames: this.receivedFrames,
      dispatchedFrames: this.dispatchedFrames,
      completedFrames: this.completedFrames,
      failedFrames: this.failedFrames,
      droppedSuperseded: this.droppedSuperseded,
      droppedIntervalThrottled: this.droppedIntervalThrottled,
      droppedQualityRejected: this.droppedQualityRejected,
      droppedTransportBusy: this.droppedTransportBusy,
      droppedPaused: this.droppedPaused,
      droppedAfterStop: this.droppedAfterStop,
      disposedResources: this.disposedResources,
      inFlight: this.inFlight,
      queueDepth: this.waitingSlot ? 1 : 0,
      maxObservedInFlight: this.maxObservedInFlight,
      maxObservedQueueDepth: this.maxObservedQueueDepth,
      lastCompletedSeq: this.lastCompletedSeq
    };
  }
}

export class RollingFpsTracker {
  private readonly windowMs: number;
  private readonly maxLatencySamples: number;
  private presentedTimestamps: number[] = [];
  private completedTimestamps: number[] = [];
  private latencySamplesMs: number[] = [];
  private lastResultTsMs: number | null = null;

  constructor(opts?: { windowMs?: number; maxLatencySamples?: number }) {
    this.windowMs = opts?.windowMs ?? 1000;
    this.maxLatencySamples = opts?.maxLatencySamples ?? 40;
  }

  recordPresented(tsMs: number): void {
    this.presentedTimestamps.push(tsMs);
    this.prune(this.presentedTimestamps, tsMs);
  }

  recordInferenceComplete(tsMs: number, latencyMs: number): void {
    this.completedTimestamps.push(tsMs);
    this.prune(this.completedTimestamps, tsMs);
    this.latencySamplesMs.push(Math.max(0, latencyMs));
    if (this.latencySamplesMs.length > this.maxLatencySamples) {
      this.latencySamplesMs.shift();
    }
    this.lastResultTsMs = tsMs;
  }

  getPreviewFps(nowMs: number): number {
    this.prune(this.presentedTimestamps, nowMs);
    return Number(((this.presentedTimestamps.length * 1000) / this.windowMs).toFixed(1));
  }

  getInferenceFps(nowMs: number): number {
    this.prune(this.completedTimestamps, nowMs);
    return Number(((this.completedTimestamps.length * 1000) / this.windowMs).toFixed(1));
  }

  getLatencyPercentileMs(percentile: 50 | 95): number | null {
    if (this.latencySamplesMs.length === 0) return null;
    const sorted = [...this.latencySamplesMs].sort((a, b) => a - b);
    const rank = Math.ceil((percentile / 100) * sorted.length) - 1;
    const idx = Math.max(0, Math.min(sorted.length - 1, rank));
    return Math.round(sorted[idx]!);
  }

  getResultAgeMs(nowMs: number): number | null {
    if (this.lastResultTsMs === null) return null;
    return Math.max(0, Math.round(nowMs - this.lastResultTsMs));
  }

  private prune(arr: number[], nowMs: number): void {
    const cutoff = nowMs - this.windowMs;
    while (arr.length > 0 && arr[0]! < cutoff) {
      arr.shift();
    }
  }
}

export interface VideoFrameCallbackMetaLike {
  presentationTime: number;
  expectedDisplayTime: number;
  width: number;
  height: number;
  mediaTime: number;
  presentedFrames: number;
}

export interface VideoWithRvfcLike {
  videoWidth: number;
  videoHeight: number;
  currentTime: number;
  readyState: number;
  requestVideoFrameCallback?: (
    cb: (now: number, metadata: VideoFrameCallbackMetaLike) => void
  ) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
}

export type SchedulerMode = 'rvfc' | 'raf_fallback';

export interface SchedulerSnapshot {
  mode: SchedulerMode;
  visibilityPaused: boolean;
  previewFps: number;
  inferenceFps: number;
  latencyP50Ms: number | null;
  resultAgeMs: number | null;
  queue: BoundedQueueStats;
}

export interface CameraFrameSchedulerOptions {
  video: VideoWithRvfcLike;
  targetFps: number;
  maxWidth?: number;
  maxHeight?: number;
  maxPayloadBytes?: number;
  captureFrame?: (ctx: {
    seq: number;
    captureTsMs: number;
    monotonicMs: number;
    width: number;
    height: number;
  }) => Promise<DisposableFrame | null>;
  consumer: (frame: DisposableFrame) => Promise<void>;
  onSnapshot?: (snapshot: SchedulerSnapshot) => void;
  onVisibilityChange?: (hidden: boolean) => void;
  documentRef?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
  windowRef?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  nowFn?: () => number;
  epochNowFn?: () => number;
}

export function fitDimensionsWithinBounds(
  srcW: number,
  srcH: number,
  maxW: number,
  maxH: number
): { width: number; height: number } {
  if (srcW <= 0 || srcH <= 0) return { width: maxW, height: maxH };
  const scale = Math.min(1, maxW / srcW, maxH / srcH);
  return {
    width: Math.max(1, Math.round(srcW * scale)),
    height: Math.max(1, Math.round(srcH * scale))
  };
}

/**
 * Coordinates browser `<video>` presentation timing (`rVFC` with deduplicated `rAF` fallback),
 * `targetFps` interval gating, `maxQueue=1` backpressure, and tab visibility / `pagehide` lifecycle.
 */
export class CameraFrameScheduler {
  private readonly video: VideoWithRvfcLike;
  private targetFps: number;
  private readonly maxWidth: number;
  private readonly maxHeight: number;
  private readonly maxPayloadBytes: number;
  private readonly customCapture?: CameraFrameSchedulerOptions['captureFrame'];
  private readonly onSnapshot?: (snapshot: SchedulerSnapshot) => void;
  private readonly onVisibilityChange?: (hidden: boolean) => void;
  private readonly docRef?: CameraFrameSchedulerOptions['documentRef'];
  private readonly winRef?: CameraFrameSchedulerOptions['windowRef'];
  private readonly nowFn: () => number;
  private readonly epochNowFn: () => number;

  private readonly mode: SchedulerMode;
  private readonly fpsTracker = new RollingFpsTracker();
  private readonly queue: BoundedFrameQueue<DisposableFrame>;

  private seqCounter = 0;
  private lastDispatchMonotonicMs = Number.NEGATIVE_INFINITY;
  private lastRafMediaTime = -1;
  private handleId: number | null = null;
  private stopped = false;
  private canvas: HTMLCanvasElement | null = null;

  private readonly handleVisibility = () => {
    const hidden = this.docRef?.visibilityState === 'hidden';
    if (hidden) {
      this.queue.pause();
    } else {
      this.queue.resume();
    }
    this.onVisibilityChange?.(Boolean(hidden));
    this.emitSnapshot();
  };

  private readonly handlePageHide = () => {
    this.stop();
  };

  constructor(opts: CameraFrameSchedulerOptions) {
    this.video = opts.video;
    this.targetFps = Math.max(1, Math.min(60, opts.targetFps));
    this.maxWidth = opts.maxWidth ?? 640;
    this.maxHeight = opts.maxHeight ?? 480;
    this.maxPayloadBytes = opts.maxPayloadBytes ?? 2 * 1024 * 1024;
    this.customCapture = opts.captureFrame;
    this.onSnapshot = opts.onSnapshot;
    this.onVisibilityChange = opts.onVisibilityChange;
    this.docRef = opts.documentRef ?? (typeof document !== 'undefined' ? document : undefined);
    this.winRef = opts.windowRef ?? (typeof window !== 'undefined' ? window : undefined);
    this.nowFn =
      opts.nowFn ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.epochNowFn = opts.epochNowFn ?? (() => Date.now());

    this.mode =
      typeof this.video.requestVideoFrameCallback === 'function' ? 'rvfc' : 'raf_fallback';

    this.queue = new BoundedFrameQueue<DisposableFrame>({
      consumer: async (frame) => {
        await opts.consumer(frame);
        const doneAt = this.nowFn();
        this.fpsTracker.recordInferenceComplete(doneAt, doneAt - frame.monotonicMs);
        this.emitSnapshot();
      }
    });
  }

  start(): void {
    if (this.stopped) return;
    if (this.docRef) {
      this.docRef.addEventListener('visibilitychange', this.handleVisibility);
      if (this.docRef.visibilityState === 'hidden') {
        this.queue.pause();
      }
    }
    if (this.winRef) {
      this.winRef.addEventListener('pagehide', this.handlePageHide);
    }
    this.scheduleNextTick();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.handleId !== null) {
      if (this.mode === 'rvfc' && typeof this.video.cancelVideoFrameCallback === 'function') {
        this.video.cancelVideoFrameCallback(this.handleId);
      } else if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.handleId);
      }
      this.handleId = null;
    }
    if (this.docRef) {
      this.docRef.removeEventListener('visibilitychange', this.handleVisibility);
    }
    if (this.winRef) {
      this.winRef.removeEventListener('pagehide', this.handlePageHide);
    }
    this.queue.stop();
    this.emitSnapshot();
  }

  pause(): void {
    this.queue.pause();
    this.emitSnapshot();
  }

  resume(): void {
    this.queue.resume();
    this.emitSnapshot();
  }

  updateTargetFps(fps: number): void {
    this.targetFps = Math.max(1, Math.min(60, fps));
  }

  getMode(): SchedulerMode {
    return this.mode;
  }

  getSnapshot(): SchedulerSnapshot {
    const now = this.nowFn();
    return {
      mode: this.mode,
      visibilityPaused: this.queue.isPaused(),
      previewFps: this.fpsTracker.getPreviewFps(now),
      inferenceFps: this.fpsTracker.getInferenceFps(now),
      latencyP50Ms: this.fpsTracker.getLatencyPercentileMs(50),
      resultAgeMs: this.fpsTracker.getResultAgeMs(now),
      queue: this.queue.getStats()
    };
  }

  private emitSnapshot(): void {
    this.onSnapshot?.(this.getSnapshot());
  }

  private scheduleNextTick(): void {
    if (this.stopped) return;
    if (this.mode === 'rvfc' && typeof this.video.requestVideoFrameCallback === 'function') {
      this.handleId = this.video.requestVideoFrameCallback((now) => {
        this.handleId = null;
        void this.onPresentedFrame(now, true);
      });
    } else if (typeof requestAnimationFrame === 'function') {
      this.handleId = requestAnimationFrame((now) => {
        this.handleId = null;
        const currentMediaTime = this.video.currentTime;
        const isNewFrame = currentMediaTime !== this.lastRafMediaTime;
        if (isNewFrame) {
          this.lastRafMediaTime = currentMediaTime;
        }
        void this.onPresentedFrame(now, isNewFrame);
      });
    }
  }

  private async onPresentedFrame(nowMs: number, isNewFrame: boolean): Promise<void> {
    if (this.stopped) return;

    try {
      if (isNewFrame) {
        this.fpsTracker.recordPresented(nowMs);
        const minIntervalMs = 1000 / Math.max(1, this.targetFps);
        if (nowMs - this.lastDispatchMonotonicMs < minIntervalMs) {
          this.queue.recordIntervalThrottled();
          this.emitSnapshot();
          return;
        }
        if (this.queue.isPaused()) {
          return;
        }

        const seq = ++this.seqCounter;
        const captureTsMs = this.epochNowFn();
        const { width, height } = fitDimensionsWithinBounds(
          this.video.videoWidth,
          this.video.videoHeight,
          this.maxWidth,
          this.maxHeight
        );

        const frame = this.customCapture
          ? await this.customCapture({ seq, captureTsMs, monotonicMs: nowMs, width, height })
          : await this.captureFromVideoElement(seq, captureTsMs, nowMs, width, height);

        if (!frame) return;
        if (frame.bytes && frame.bytes.byteLength > this.maxPayloadBytes) {
          frame.close();
          this.queue.recordQualityRejected();
          this.emitSnapshot();
          return;
        }

        this.lastDispatchMonotonicMs = nowMs;
        this.queue.enqueue(frame);
        this.emitSnapshot();
      }
    } finally {
      if (!this.stopped) {
        this.scheduleNextTick();
      }
    }
  }

  private async captureFromVideoElement(
    seq: number,
    captureTsMs: number,
    monotonicMs: number,
    width: number,
    height: number
  ): Promise<DisposableFrame | null> {
    if (
      typeof document === 'undefined' ||
      this.video.readyState < 2 ||
      this.video.videoWidth <= 0 ||
      this.video.videoHeight <= 0
    ) {
      return null;
    }

    const canvas = this.canvas ?? document.createElement('canvas');
    this.canvas = canvas;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(this.video as unknown as CanvasImageSource, 0, 0, width, height);

    const bitmap =
      typeof createImageBitmap === 'function'
        ? await createImageBitmap(canvas).catch(() => undefined)
        : undefined;

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.82);
    });
    const bytes = blob ? new Uint8Array(await blob.arrayBuffer()) : undefined;

    let closed = false;
    return {
      seq,
      captureTsMs,
      monotonicMs,
      width,
      height,
      mimeType: 'image/jpeg',
      bytes,
      bitmap,
      close() {
        if (closed) return;
        closed = true;
        if (bitmap) {
          try {
            bitmap.close();
          } catch {
            // ignore closed bitmap errors
          }
        }
      }
    };
  }
}
