import type {
  LiveFrameAckContract,
  LiveFrameHeaderV1Contract,
  LiveResultEnvelopeV1Contract,
  LiveSessionEventRecord,
  LiveSessionStateContract
} from '@camera-intel/api-contracts';
import type {
  CountingPolicy,
  LiveDetectionBox,
  LiveTelemetryMetrics
} from './liveSessionMachine.js';

export type LiveWsLike = {
  readonly readyState: number;
  binaryType: BinaryType;
  send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
};

export type LiveWsConstructor = new (url: string) => LiveWsLike;

export interface LiveConnectionState {
  mediaConnected: boolean;
  eventsConnected: boolean;
  reconnecting: boolean;
  stoppedReason?: string;
}

export interface LiveStreamClientOptions {
  sessionId: string;
  streamToken?: string | null;
  mode?: 'media_and_events' | 'events_only';
  initialAfterSeq?: number;
  refreshTicket?: () => Promise<string | null>;
  baseHref?: string;
  WebSocketImpl?: LiveWsConstructor;
  baseReconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
  onConnectionChange?: (state: LiveConnectionState) => void;
  onFrameAck?: (ack: LiveFrameAckContract) => void;
  onEvent?: (event: LiveSessionEventRecord) => void;
  onFrameResult?: (result: LiveResultEnvelopeV1Contract, e2eLatencyMs: number) => void;
  onSessionState?: (status: LiveSessionStateContract, payload: Record<string, unknown>) => void;
  onDeviceRevoked?: (reason: string) => void;
  onSessionExpired?: (reason: string) => void;
  onError?: (err: Error) => void;
}

export interface MappedLiveOverlay {
  detections: LiveDetectionBox[];
  telemetryPatch: Partial<LiveTelemetryMetrics>;
  evidenceTaxonomy: LiveResultEnvelopeV1Contract['evidence_taxonomy'];
  modelVersion: string;
  abstentionReasons: string[];
}

const WS_OPEN = 1;
const TERMINAL_CLOSE_CODES = new Set([1000, 1008, 4003, 4008]);

export function buildLiveWsUrl(pathWithQuery: string, baseHref?: string): string {
  const fallbackBase =
    baseHref ??
    (typeof window !== 'undefined' && window.location?.href
      ? window.location.href
      : 'http://localhost');
  const url = new URL(pathWithQuery, fallbackBase);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

export function encodeLiveFramePacket(
  header: LiveFrameHeaderV1Contract,
  imageBytes: Uint8Array
): Uint8Array {
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const packet = new Uint8Array(4 + headerBytes.byteLength + imageBytes.byteLength);
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  view.setUint32(0, headerBytes.byteLength, false);
  packet.set(headerBytes, 4);
  packet.set(imageBytes, 4 + headerBytes.byteLength);
  return packet;
}

function classifyDetectionCategory(
  label: string,
  trackState: string,
  abstained: boolean
): LiveDetectionBox['category'] {
  if (abstained || trackState === 'lost') {
    return 'warning';
  }
  const lower = label.toLowerCase();
  if (
    lower.includes('foreign') ||
    lower.includes('defect') ||
    lower.includes('contaminant') ||
    lower.includes('crack')
  ) {
    return 'foreign';
  }
  return 'primary';
}

export function mapLiveResultToUiOverlay(
  result: LiveResultEnvelopeV1Contract,
  options?: {
    countingPolicy?: CountingPolicy;
    e2eLatencyMs?: number | null;
    resultAgeMs?: number | null;
  }
): MappedLiveOverlay {
  let firstUncertaintyMm: number | null = null;
  const detections: LiveDetectionBox[] = result.current_frame.detections.map((item, idx) => {
    if (
      firstUncertaintyMm === null &&
      result.coordinate_space === 'planar_mm' &&
      typeof item.measurements.uncertainty === 'number' &&
      Number.isFinite(item.measurements.uncertainty)
    ) {
      firstUncertaintyMm = item.measurements.uncertainty;
    }
    return {
      trackId: item.track_id !== null ? String(item.track_id) : `det_${idx}`,
      label: item.class_label,
      confidence: item.confidence,
      confidenceKind: item.confidence_basis === 'calibrated_score' ? 'calibrated' : 'heuristic',
      bboxNorm: item.bbox_norm,
      areaPx: item.measurements.area_px,
      diameterMm: item.measurements.diameter_mm ?? null,
      diameterUm:
        typeof (item.measurements as Record<string, unknown>).diameter_um === 'number'
          ? ((item.measurements as Record<string, unknown>).diameter_um as number)
          : null,
      areaUm2:
        typeof (item.measurements as Record<string, unknown>).area_um2 === 'number'
          ? ((item.measurements as Record<string, unknown>).area_um2 as number)
          : null,
      category: classifyDetectionCategory(item.class_label, item.track_state, result.abstained)
    };
  });

  const countingPolicy: CountingPolicy =
    result.session_aggregate.counting_semantics === 'flow_counting'
      ? 'flow_counting'
      : (options?.countingPolicy ?? 'stationary_bench');

  const e2eLatency =
    options?.e2eLatencyMs ??
    result.session_aggregate.latency_p50_ms ??
    result.timings_ms.worker_total;

  const currentRec = result.current_frame as Record<string, unknown>;
  const anomalyScore =
    typeof currentRec.anomaly_score === 'number' && Number.isFinite(currentRec.anomaly_score)
      ? currentRec.anomaly_score
      : null;
  const glareSuppressedFraction =
    typeof currentRec.glare_suppressed_fraction === 'number' &&
    Number.isFinite(currentRec.glare_suppressed_fraction)
      ? currentRec.glare_suppressed_fraction
      : null;
  const scoringMode = typeof currentRec.scoring_mode === 'string' ? currentRec.scoring_mode : null;
  const captureQualityVerdict =
    typeof currentRec.capture_quality_verdict === 'string'
      ? currentRec.capture_quality_verdict
      : null;
  const humanReviewRequired =
    typeof currentRec.human_review_required === 'boolean'
      ? currentRec.human_review_required
      : undefined;
  const benchmarkStatus =
    typeof currentRec.benchmark_status === 'string' ? currentRec.benchmark_status : null;
  const morphRec =
    currentRec.morphology_summary && typeof currentRec.morphology_summary === 'object'
      ? (currentRec.morphology_summary as Record<string, unknown>)
      : null;
  const morphologyFeatureCount =
    typeof currentRec.feature_count === 'number'
      ? currentRec.feature_count
      : typeof morphRec?.feature_count === 'number'
        ? morphRec.feature_count
        : null;
  const morphologyD50Px = typeof morphRec?.d50_px === 'number' ? morphRec.d50_px : null;
  const morphologyD50Um = typeof morphRec?.d50_um === 'number' ? morphRec.d50_um : null;
  const morphologyMeanCircularity =
    typeof morphRec?.mean_circularity === 'number' ? morphRec.mean_circularity : null;
  const segmentationMode =
    typeof currentRec.segmentation_mode === 'string' ? currentRec.segmentation_mode : null;
  const polarityUsed =
    typeof currentRec.polarity_used === 'string' ? currentRec.polarity_used : null;
  const calibrationVerified =
    typeof currentRec.calibration_verified === 'boolean'
      ? currentRec.calibration_verified
      : undefined;

  return {
    detections,
    telemetryPatch: {
      inferenceFps: result.session_aggregate.rolling_inference_fps ?? null,
      e2eLatencyP50Ms: Number.isFinite(e2eLatency) ? Math.round(e2eLatency * 10) / 10 : null,
      resultAgeMs: options?.resultAgeMs ?? 0,
      currentFrameDetections: result.current_frame.detection_count,
      activeTracks: result.session_aggregate.active_tracks,
      tentativeTracks: result.session_aggregate.tentative_tracks,
      lostTracks: result.session_aggregate.lost_tracks,
      uniqueSessionCount: result.session_aggregate.unique_session_count,
      countingPolicy,
      coordinateSpace: result.coordinate_space,
      uncertaintyMm: result.coordinate_space === 'planar_mm' ? firstUncertaintyMm : null,
      abstained: result.abstained,
      qualityWarnings: result.quality_flags,
      trackingDegraded: result.session_aggregate.tracking_degraded,
      degradationReasons: result.session_aggregate.degradation_reasons,
      anomalyScore,
      glareSuppressedFraction,
      scoringMode,
      captureQualityVerdict,
      humanReviewRequired,
      benchmarkStatus,
      morphologyFeatureCount,
      morphologyD50Px,
      morphologyD50Um,
      morphologyMeanCircularity,
      segmentationMode,
      polarityUsed,
      calibrationVerified,
      sourceMode: 'live_worker_stream'
    },
    evidenceTaxonomy: result.evidence_taxonomy,
    modelVersion: result.model_version,
    abstentionReasons: result.abstention_reasons
  };
}

export class LiveStreamClient {
  private readonly options: LiveStreamClientOptions;
  private readonly mode: 'media_and_events' | 'events_only';
  private streamToken: string | null;
  private lastPersistedEventSeq: number;
  private mediaSocket: LiveWsLike | null = null;
  private eventsSocket: LiveWsLike | null = null;
  private mediaConnected = false;
  private eventsConnected = false;
  private reconnecting = false;
  private disposed = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly sentFrameTimesMs = new Map<number, number>();
  private stoppedReason: string | undefined;

  constructor(options: LiveStreamClientOptions) {
    this.options = options;
    this.mode = options.mode ?? 'media_and_events';
    this.streamToken = options.streamToken ?? null;
    this.lastPersistedEventSeq = Math.max(0, options.initialAfterSeq ?? 0);
  }

  get afterSeq(): number {
    return this.lastPersistedEventSeq;
  }

  get state(): LiveConnectionState {
    return {
      mediaConnected: this.mediaConnected,
      eventsConnected: this.eventsConnected,
      reconnecting: this.reconnecting,
      stoppedReason: this.stoppedReason
    };
  }

  connect(): void {
    if (this.disposed) {
      return;
    }
    this.clearReconnectTimer();
    this.openEventsSocket();
    if (this.mode === 'media_and_events') {
      this.openMediaSocket();
    }
    this.emitConnectionState();
  }

  reconnectMedia(nextTicket?: string | null): void {
    if (this.disposed || this.mode !== 'media_and_events') {
      return;
    }
    if (nextTicket !== undefined) {
      this.streamToken = nextTicket;
    }
    this.closeSocket(this.mediaSocket, 1000, 'Media reconnect');
    this.mediaSocket = null;
    this.mediaConnected = false;
    this.openMediaSocket();
    this.emitConnectionState();
  }

  sendFrame(header: LiveFrameHeaderV1Contract, imageBytes: Uint8Array): boolean {
    if (this.disposed || !this.mediaSocket || this.mediaSocket.readyState !== WS_OPEN) {
      return false;
    }
    this.sentFrameTimesMs.set(header.seq, Date.now());
    if (this.sentFrameTimesMs.size > 32) {
      const oldest = this.sentFrameTimesMs.keys().next().value;
      if (oldest !== undefined) {
        this.sentFrameTimesMs.delete(oldest);
      }
    }
    const packet = encodeLiveFramePacket(header, imageBytes);
    this.mediaSocket.send(packet);
    return true;
  }

  disconnect(reason = 'Client closed stream'): void {
    this.disposed = true;
    this.reconnecting = false;
    this.stoppedReason = reason;
    this.clearReconnectTimer();
    this.closeSocket(this.mediaSocket, 1000, reason);
    this.closeSocket(this.eventsSocket, 1000, reason);
    this.mediaSocket = null;
    this.eventsSocket = null;
    this.mediaConnected = false;
    this.eventsConnected = false;
    this.sentFrameTimesMs.clear();
    this.emitConnectionState();
  }

  private getWsConstructor(): LiveWsConstructor {
    if (this.options.WebSocketImpl) {
      return this.options.WebSocketImpl;
    }
    if (typeof WebSocket !== 'undefined') {
      return WebSocket as unknown as LiveWsConstructor;
    }
    throw new Error('WebSocket implementation is not available in this environment.');
  }

  private buildSocketUrl(endpoint: 'media/ws' | 'events/ws'): string {
    const params = new URLSearchParams();
    if (endpoint === 'events/ws') {
      params.set('after_seq', String(this.lastPersistedEventSeq));
    }
    if (this.streamToken) {
      params.set('ticket', this.streamToken);
    }
    const qs = params.toString();
    const path = `/api/v1/live-sessions/${encodeURIComponent(this.options.sessionId)}/${endpoint}${qs ? `?${qs}` : ''}`;
    return buildLiveWsUrl(path, this.options.baseHref);
  }

  private openMediaSocket(): void {
    if (this.disposed || this.mediaSocket) {
      return;
    }
    const WsCtor = this.getWsConstructor();
    const ws = new WsCtor(this.buildSocketUrl('media/ws'));
    ws.binaryType = 'arraybuffer';
    this.mediaSocket = ws;

    const onOpen = () => {
      if (this.disposed || this.mediaSocket !== ws) return;
      this.mediaConnected = true;
      this.reconnecting = false;
      this.reconnectAttempts = 0;
      this.emitConnectionState();
    };

    const onMessage = (rawEvent: unknown) => {
      if (this.disposed || this.mediaSocket !== ws) return;
      const data = (rawEvent as { data?: unknown })?.data;
      if (typeof data !== 'string') return;
      try {
        const parsed = JSON.parse(data) as Partial<LiveFrameAckContract>;
        if (parsed.type === 'frame_ack' && typeof parsed.seq === 'number') {
          this.options.onFrameAck?.(parsed as LiveFrameAckContract);
        }
      } catch (err) {
        this.options.onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    };

    const onError = () => {
      if (this.disposed || this.mediaSocket !== ws) return;
      this.options.onError?.(new Error('Live media WebSocket transport error'));
    };

    const onClose = (rawClose: unknown) => {
      ws.removeEventListener('open', onOpen);
      ws.removeEventListener('message', onMessage);
      ws.removeEventListener('error', onError);
      ws.removeEventListener('close', onClose);
      if (this.mediaSocket === ws) {
        this.mediaSocket = null;
      }
      this.mediaConnected = false;
      const closeEvt = rawClose as { code?: number; reason?: string } | undefined;
      const code = closeEvt?.code ?? 1006;
      const reason = closeEvt?.reason ?? '';
      if (this.disposed) {
        this.emitConnectionState();
        return;
      }
      if (code === 4003) {
        this.handleTerminalTermination('DEVICE_REVOKED', reason || 'DEVICE_REVOKED');
        return;
      }
      if (code === 4008) {
        this.handleTerminalTermination('SESSION_EXPIRED', reason || 'SESSION_EXPIRED');
        return;
      }
      if (code === 4009) {
        // Session paused or stopped cleanly; keep events socket active without retry storm.
        this.emitConnectionState();
        return;
      }
      if (TERMINAL_CLOSE_CODES.has(code)) {
        this.reconnecting = false;
        this.stoppedReason = reason || `WS_${code}`;
        this.emitConnectionState();
        return;
      }
      this.scheduleReconnect();
    };

    ws.addEventListener('open', onOpen);
    ws.addEventListener('message', onMessage);
    ws.addEventListener('error', onError);
    ws.addEventListener('close', onClose);
  }

  private openEventsSocket(): void {
    if (this.disposed || this.eventsSocket) {
      return;
    }
    const WsCtor = this.getWsConstructor();
    const ws = new WsCtor(this.buildSocketUrl('events/ws'));
    this.eventsSocket = ws;

    const onOpen = () => {
      if (this.disposed || this.eventsSocket !== ws) return;
      this.eventsConnected = true;
      this.reconnecting = false;
      this.reconnectAttempts = 0;
      this.emitConnectionState();
    };

    const onMessage = (rawEvent: unknown) => {
      if (this.disposed || this.eventsSocket !== ws) return;
      const data = (rawEvent as { data?: unknown })?.data;
      if (typeof data !== 'string') return;
      try {
        const event = JSON.parse(data) as LiveSessionEventRecord;
        if (
          event &&
          event.event_type !== 'live.frame_result' &&
          !event.id.startsWith('lrt_') &&
          typeof event.event_seq === 'number' &&
          event.event_seq > this.lastPersistedEventSeq
        ) {
          this.lastPersistedEventSeq = event.event_seq;
        }
        this.options.onEvent?.(event);

        if (event.event_type === 'live.frame_result') {
          const result = event.payload as unknown as LiveResultEnvelopeV1Contract;
          const sentAt = this.sentFrameTimesMs.get(result.frame_seq);
          const e2eMs =
            typeof sentAt === 'number'
              ? Math.max(0, Date.now() - sentAt)
              : (result.timings_ms?.worker_total ?? 0);
          this.options.onFrameResult?.(result, e2eMs);
        } else if (event.event_type === 'session.state') {
          const status = event.payload?.status as LiveSessionStateContract | undefined;
          if (status) {
            this.options.onSessionState?.(status, event.payload ?? {});
          }
        }
      } catch (err) {
        this.options.onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    };

    const onError = () => {
      if (this.disposed || this.eventsSocket !== ws) return;
      this.options.onError?.(new Error('Live events WebSocket transport error'));
    };

    const onClose = (rawClose: unknown) => {
      ws.removeEventListener('open', onOpen);
      ws.removeEventListener('message', onMessage);
      ws.removeEventListener('error', onError);
      ws.removeEventListener('close', onClose);
      if (this.eventsSocket === ws) {
        this.eventsSocket = null;
      }
      this.eventsConnected = false;
      const closeEvt = rawClose as { code?: number; reason?: string } | undefined;
      const code = closeEvt?.code ?? 1006;
      const reason = closeEvt?.reason ?? '';
      if (this.disposed) {
        this.emitConnectionState();
        return;
      }
      if (code === 4003) {
        this.handleTerminalTermination('DEVICE_REVOKED', reason || 'DEVICE_REVOKED');
        return;
      }
      if (code === 4008) {
        this.handleTerminalTermination('SESSION_EXPIRED', reason || 'SESSION_EXPIRED');
        return;
      }
      if (TERMINAL_CLOSE_CODES.has(code)) {
        this.reconnecting = false;
        this.stoppedReason = reason || `WS_${code}`;
        this.emitConnectionState();
        return;
      }
      this.scheduleReconnect();
    };

    ws.addEventListener('open', onOpen);
    ws.addEventListener('message', onMessage);
    ws.addEventListener('error', onError);
    ws.addEventListener('close', onClose);
  }

  private handleTerminalTermination(
    kind: 'DEVICE_REVOKED' | 'SESSION_EXPIRED',
    reason: string
  ): void {
    this.disconnect(reason);
    if (kind === 'DEVICE_REVOKED') {
      this.options.onDeviceRevoked?.(reason);
    } else {
      this.options.onSessionExpired?.(reason);
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer !== null) {
      return;
    }
    this.reconnecting = true;
    this.reconnectAttempts += 1;
    const baseDelay = this.options.baseReconnectDelayMs ?? 500;
    const maxDelay = this.options.maxReconnectDelayMs ?? 8000;
    const delay = Math.min(maxDelay, baseDelay * 2 ** (this.reconnectAttempts - 1));
    this.emitConnectionState();

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.disposed) {
        return;
      }
      void (async () => {
        try {
          if (this.options.refreshTicket) {
            const refreshed = await this.options.refreshTicket();
            if (refreshed) {
              this.streamToken = refreshed;
            }
          }
        } catch (err) {
          this.options.onError?.(err instanceof Error ? err : new Error(String(err)));
        }
        if (this.disposed) {
          return;
        }
        if (!this.eventsSocket) {
          this.openEventsSocket();
        }
        if (this.mode === 'media_and_events' && !this.mediaSocket) {
          this.openMediaSocket();
        }
        this.emitConnectionState();
      })();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private closeSocket(ws: LiveWsLike | null, code: number, reason: string): void {
    if (!ws) return;
    try {
      ws.close(code, reason);
    } catch {
      // Socket may already be closed
    }
  }

  private emitConnectionState(): void {
    this.options.onConnectionChange?.(this.state);
  }
}
