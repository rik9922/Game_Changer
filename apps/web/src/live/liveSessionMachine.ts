import type { LiveSession, LiveSessionEventRecord } from '@camera-intel/api-contracts';
import type { StatusTone } from '../components/ui/index.js';

export type LiveSessionState =
  | 'created'
  | 'camera_permission_required'
  | 'camera_initialising'
  | 'ready'
  | 'starting'
  | 'running'
  | 'paused'
  | 'reconnecting'
  | 'degraded'
  | 'stopping'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'expired';

export const LIVE_SESSION_STATES: readonly LiveSessionState[] = [
  'created',
  'camera_permission_required',
  'camera_initialising',
  'ready',
  'starting',
  'running',
  'paused',
  'reconnecting',
  'degraded',
  'stopping',
  'completed',
  'failed',
  'cancelled',
  'expired'
];

export type LiveSessionEvent =
  | { type: 'REQUIRE_PERMISSION' }
  | { type: 'REQUEST_CAMERA' }
  | { type: 'CAMERA_READY' }
  | { type: 'CAMERA_FAILED' }
  | { type: 'START_SESSION' }
  | { type: 'WORKER_READY' }
  | { type: 'WORKER_FAILED' }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'DEGRADE' }
  | { type: 'RECOVER' }
  | { type: 'DISCONNECT' }
  | { type: 'RECONNECT_OK' }
  | { type: 'EXPIRE' }
  | { type: 'STOP' }
  | { type: 'STOP_COMPLETE' }
  | { type: 'CANCEL' };

const ALLOWED_TRANSITIONS: Record<
  LiveSessionState,
  Partial<Record<LiveSessionEvent['type'], LiveSessionState>>
> = {
  created: {
    REQUIRE_PERMISSION: 'camera_permission_required',
    REQUEST_CAMERA: 'camera_initialising',
    CANCEL: 'cancelled'
  },
  camera_permission_required: {
    REQUEST_CAMERA: 'camera_initialising',
    CAMERA_FAILED: 'failed',
    CANCEL: 'cancelled'
  },
  camera_initialising: {
    CAMERA_READY: 'ready',
    CAMERA_FAILED: 'failed',
    CANCEL: 'cancelled'
  },
  ready: {
    START_SESSION: 'starting',
    CAMERA_FAILED: 'failed',
    STOP: 'stopping',
    CANCEL: 'cancelled'
  },
  starting: {
    WORKER_READY: 'running',
    WORKER_FAILED: 'failed',
    CANCEL: 'cancelled'
  },
  running: {
    PAUSE: 'paused',
    DEGRADE: 'degraded',
    DISCONNECT: 'reconnecting',
    STOP: 'stopping',
    CANCEL: 'cancelled'
  },
  paused: {
    RESUME: 'running',
    STOP: 'stopping',
    CANCEL: 'cancelled'
  },
  reconnecting: {
    RECONNECT_OK: 'running',
    EXPIRE: 'expired',
    STOP: 'stopping',
    CANCEL: 'cancelled'
  },
  degraded: {
    RECOVER: 'running',
    PAUSE: 'paused',
    STOP: 'stopping',
    CANCEL: 'cancelled'
  },
  stopping: {
    STOP_COMPLETE: 'completed'
  },
  completed: {},
  failed: {
    REQUEST_CAMERA: 'camera_initialising',
    REQUIRE_PERMISSION: 'camera_permission_required'
  },
  cancelled: {},
  expired: {}
};

export function transitionLiveState(
  current: LiveSessionState,
  event: LiveSessionEvent
): LiveSessionState {
  const next = ALLOWED_TRANSITIONS[current]?.[event.type];
  return next ?? current;
}

export type LiveStatusCode =
  | 'camera_ready'
  | 'camera_permission_required'
  | 'camera_initialising'
  | 'preview_active'
  | 'inference_loading'
  | 'inference_active'
  | 'processing_delayed'
  | 'frame_queue_full'
  | 'frames_dropped'
  | 'model_unavailable'
  | 'worker_unavailable'
  | 'session_paused'
  | 'session_reconnecting'
  | 'session_degraded'
  | 'session_completed'
  | 'session_failed';

export interface LiveStatusDescriptor {
  code: LiveStatusCode;
  label: string;
  glyph: string;
  tone: StatusTone;
  meaning: string;
}

export const LIVE_STATUS_CATALOG: Record<LiveStatusCode, LiveStatusDescriptor> = {
  camera_ready: {
    code: 'camera_ready',
    label: 'Camera Ready',
    glyph: '◎',
    tone: 'success',
    meaning: 'Stream active and capabilities inspected; ready to start analysis.'
  },
  camera_permission_required: {
    code: 'camera_permission_required',
    label: 'Camera Permission Required',
    glyph: '○',
    tone: 'neutral',
    meaning: 'Awaiting explicit operator click before requesting hardware camera access.'
  },
  camera_initialising: {
    code: 'camera_initialising',
    label: 'Initialising Camera...',
    glyph: '◌',
    tone: 'info',
    meaning: 'Browser getUserMedia stream handshake in progress.'
  },
  preview_active: {
    code: 'preview_active',
    label: 'Preview Active',
    glyph: '▶',
    tone: 'info',
    meaning: 'Local video preview is live; worker stream inference not running.'
  },
  inference_loading: {
    code: 'inference_loading',
    label: 'Loading Model & Runtime...',
    glyph: '⏳',
    tone: 'info',
    meaning: 'Warming Task Pack runtime before reporting active inference.'
  },
  inference_active: {
    code: 'inference_active',
    label: 'Live Analysis Active',
    glyph: '●',
    tone: 'success',
    meaning: 'Camera preview and fresh worker or UI harness frames active inside window.'
  },
  processing_delayed: {
    code: 'processing_delayed',
    label: 'Processing Delayed',
    glyph: '⏱',
    tone: 'warning',
    meaning: 'Latest inference result exceeded freshness window; overlay marked Stale.'
  },
  frame_queue_full: {
    code: 'frame_queue_full',
    label: 'Queue Saturated (Latest Only)',
    glyph: '▤',
    tone: 'warning',
    meaning: 'Queue limit reached (1 in flight); newer frames overwrite older waiting frames.'
  },
  frames_dropped: {
    code: 'frames_dropped',
    label: 'Frames Skipped',
    glyph: '↷',
    tone: 'warning',
    meaning: 'Displays exact superseded frame skips caused by bounded queue backpressure.'
  },
  model_unavailable: {
    code: 'model_unavailable',
    label: 'Model Unavailable',
    glyph: '✕',
    tone: 'danger',
    meaning: 'Selected Task Pack requires an unready or incompatible model artifact.'
  },
  worker_unavailable: {
    code: 'worker_unavailable',
    label: 'Local Worker Offline',
    glyph: '⚠',
    tone: 'danger',
    meaning:
      'Preview can run locally while Python worker inference remains halted until the local worker stream connects.'
  },
  session_paused: {
    code: 'session_paused',
    label: 'Session Paused',
    glyph: '⏸',
    tone: 'neutral',
    meaning: 'Frame scheduler paused cleanly with elapsed timer frozen.'
  },
  session_reconnecting: {
    code: 'session_reconnecting',
    label: 'Reconnecting...',
    glyph: '↻',
    tone: 'warning',
    meaning: 'Control stream reconnecting; overlays visibly dimmed as STALE.'
  },
  session_degraded: {
    code: 'session_degraded',
    label: 'Degraded Mode',
    glyph: '△',
    tone: 'warning',
    meaning: 'Quality gate abstention, camera unplug, or elevated frame drop rate detected.'
  },
  session_completed: {
    code: 'session_completed',
    label: 'Session Completed',
    glyph: '✓',
    tone: 'success',
    meaning: 'Hardware tracks released cleanly and session summary recorded.'
  },
  session_failed: {
    code: 'session_failed',
    label: 'Session Failed',
    glyph: '!',
    tone: 'danger',
    meaning: 'Unrecoverable camera or startup failure; inspect diagnostics or switch source.'
  }
};

export function isOverlayStale(resultAgeMs: number | null, staleAfterMs = 1500): boolean {
  if (resultAgeMs === null) return false;
  return resultAgeMs > staleAfterMs;
}

export function deriveLiveStatusCode(input: {
  sessionState: LiveSessionState;
  cameraActive: boolean;
  workerConnected: boolean;
  modelReady?: boolean;
  harnessRunning?: boolean;
  resultAgeMs?: number | null;
  staleAfterMs?: number;
  inFlightFrames?: number;
  queueCapacity?: number;
  droppedSuperseded?: number;
}): LiveStatusCode {
  if (input.sessionState === 'failed') return 'session_failed';
  if (input.sessionState === 'completed' || input.sessionState === 'cancelled') {
    return 'session_completed';
  }
  if (input.sessionState === 'paused') return 'session_paused';
  if (input.sessionState === 'reconnecting' || input.sessionState === 'expired') {
    return 'session_reconnecting';
  }
  if (input.sessionState === 'degraded') return 'session_degraded';
  if (input.sessionState === 'camera_permission_required' || input.sessionState === 'created') {
    return 'camera_permission_required';
  }
  if (input.sessionState === 'camera_initialising') return 'camera_initialising';
  if (input.sessionState === 'starting') return 'inference_loading';
  if (input.modelReady === false) return 'model_unavailable';

  if (input.sessionState === 'running') {
    if (!input.workerConnected && !input.harnessRunning) {
      return 'worker_unavailable';
    }
    if (isOverlayStale(input.resultAgeMs ?? null, input.staleAfterMs ?? 1500)) {
      return 'processing_delayed';
    }
    if (
      (input.inFlightFrames ?? 0) >= (input.queueCapacity ?? 1) &&
      (input.droppedSuperseded ?? 0) > 0
    ) {
      return 'frame_queue_full';
    }
    return 'inference_active';
  }

  if (input.cameraActive) {
    return input.sessionState === 'ready' ? 'camera_ready' : 'preview_active';
  }
  return 'camera_permission_required';
}

export type CountingPolicy = 'stationary_bench' | 'flow_counting';

export interface LiveDetectionBox {
  trackId: string;
  label: string;
  confidence: number;
  confidenceKind: 'heuristic' | 'calibrated';
  bboxNorm: [number, number, number, number];
  areaPx: number;
  diameterMm: number | null;
  diameterUm?: number | null;
  areaUm2?: number | null;
  category: 'primary' | 'foreign' | 'warning';
}

export interface LiveTelemetryMetrics {
  previewFps: number | null;
  inferenceFps: number | null;
  e2eLatencyP50Ms: number | null;
  resultAgeMs: number | null;
  staleAfterMs: number;
  inFlightFrames: number;
  queueCapacity: 1;
  droppedSuperseded: number;
  currentFrameDetections: number;
  activeTracks: number;
  tentativeTracks?: number;
  lostTracks?: number;
  uniqueSessionCount: number;
  countingPolicy: CountingPolicy;
  coordinateSpace: 'pixel' | 'planar_mm' | 'calibrated_um';
  uncertaintyMm: number | null;
  abstained: boolean;
  qualityWarnings: string[];
  trackingDegraded?: boolean;
  degradationReasons?: string[];
  anomalyScore?: number | null;
  glareSuppressedFraction?: number | null;
  scoringMode?: string | null;
  captureQualityVerdict?: string | null;
  humanReviewRequired?: boolean;
  benchmarkStatus?: string | null;
  morphologyFeatureCount?: number | null;
  morphologyD50Px?: number | null;
  morphologyD50Um?: number | null;
  morphologyMeanCircularity?: number | null;
  segmentationMode?: string | null;
  polarityUsed?: string | null;
  calibrationVerified?: boolean;
  sourceMode: 'awaiting_stream' | 'labelled_ui_harness' | 'live_worker_stream';
}

export interface LiveTimelineEvent {
  id: string;
  seq: number;
  timestampIso: string;
  elapsedSec: number;
  kind: 'lifecycle' | 'alert' | 'snapshot' | 'quality' | 'harness_test';
  title: string;
  detail: string;
  severity: 'info' | 'warning' | 'danger' | 'success';
  isHarnessTest?: boolean;
  detections?: LiveDetectionBox[];
  coordinateSpace?: 'pixel' | 'planar_mm' | 'calibrated_um';
  snapshotAssetId?: string;
}

export interface LiveSessionRecord {
  id: string;
  projectId: string | null;
  projectName: string;
  taskPackId: string;
  taskPackVersion?: string;
  taskPackName: string;
  sourceLabel: string;
  calibrationProfileId: string | null;
  calibrationProfileName: string | null;
  countingPolicy: CountingPolicy;
  state: LiveSessionState;
  createdAtIso: string;
  endedAtIso: string | null;
  elapsedSec: number;
  storageBasis: 'local_ui_cache_p47';
  deviceId?: string | null;
  serverBacked?: boolean;
  metrics: LiveTelemetryMetrics;
  timeline: LiveTimelineEvent[];
  snapshotAssetIds: string[];
}

export const INITIAL_LIVE_METRICS = (
  hasCalibration: boolean,
  countingPolicy: CountingPolicy
): LiveTelemetryMetrics => ({
  previewFps: null,
  inferenceFps: null,
  e2eLatencyP50Ms: null,
  resultAgeMs: null,
  staleAfterMs: 1500,
  inFlightFrames: 0,
  queueCapacity: 1,
  droppedSuperseded: 0,
  currentFrameDetections: 0,
  activeTracks: 0,
  tentativeTracks: 0,
  lostTracks: 0,
  uniqueSessionCount: 0,
  countingPolicy,
  coordinateSpace: hasCalibration ? 'planar_mm' : 'pixel',
  uncertaintyMm: hasCalibration ? 0.08 : null,
  abstained: false,
  qualityWarnings: [],
  trackingDegraded: false,
  degradationReasons: [],
  sourceMode: 'awaiting_stream'
});

export function liveSessionDtoToRecord(
  dto: LiveSession,
  projectName?: string,
  timeline: LiveTimelineEvent[] = []
): LiveSessionRecord {
  const countingPolicy: CountingPolicy =
    dto.config?.counting_semantics === 'flow_counting' ? 'flow_counting' : 'stationary_bench';
  const startMs = dto.started_at ? Date.parse(dto.started_at) : Date.parse(dto.created_at);
  const endMs = dto.ended_at ? Date.parse(dto.ended_at) : Date.now();
  const elapsedSec =
    Number.isFinite(startMs) && Number.isFinite(endMs)
      ? Math.max(0, Math.round((endMs - startMs) / 1000))
      : 0;
  const summaryCount =
    typeof dto.summary?.unique_session_count === 'number' ? dto.summary.unique_session_count : 0;
  const summaryCoord =
    dto.summary?.coordinate_space === 'planar_mm'
      ? 'planar_mm'
      : dto.summary?.coordinate_space === 'calibrated_um'
        ? 'calibrated_um'
        : 'pixel';
  const baseMetrics = INITIAL_LIVE_METRICS(
    Boolean(dto.calibration_profile_id) || summaryCoord === 'planar_mm',
    countingPolicy
  );

  return {
    id: dto.id,
    projectId: dto.project_id,
    projectName: projectName ?? dto.project_id,
    taskPackId: dto.task_pack_id,
    taskPackVersion: dto.task_pack_version,
    taskPackName: dto.task_pack_id,
    sourceLabel: dto.source_label,
    deviceId: dto.device_id,
    serverBacked: true,
    calibrationProfileId: dto.calibration_profile_id,
    calibrationProfileName: dto.calibration_profile_id,
    countingPolicy,
    state: dto.status as LiveSessionState,
    createdAtIso: dto.created_at,
    endedAtIso: dto.ended_at,
    elapsedSec,
    storageBasis: 'local_ui_cache_p47',
    metrics: {
      ...baseMetrics,
      uniqueSessionCount: summaryCount,
      coordinateSpace: summaryCoord,
      sourceMode: dto.status === 'running' ? 'live_worker_stream' : baseMetrics.sourceMode
    },
    timeline,
    snapshotAssetIds: []
  };
}

export function liveSessionEventDtoToTimeline(
  evt: LiveSessionEventRecord,
  startedAtIso?: string | null
): LiveTimelineEvent {
  const evtMs = Date.parse(evt.occurred_at);
  const startMs = startedAtIso ? Date.parse(startedAtIso) : evtMs;
  const elapsedSec =
    Number.isFinite(evtMs) && Number.isFinite(startMs)
      ? Math.max(0, Math.round((evtMs - startMs) / 1000))
      : 0;
  const snapshotAssetId =
    typeof evt.payload?.media_asset_id === 'string' ? evt.payload.media_asset_id : undefined;

  return {
    id: evt.id,
    seq: evt.event_seq,
    timestampIso: evt.occurred_at,
    elapsedSec,
    kind:
      evt.event_type === 'live.snapshot'
        ? 'snapshot'
        : evt.event_type === 'live.alert' || evt.event_type === 'live.error'
          ? 'alert'
          : evt.event_type === 'live.quality_warning'
            ? 'quality'
            : 'lifecycle',
    title: `${evt.event_type}`,
    detail: JSON.stringify(evt.payload),
    severity:
      evt.severity === 'danger' ||
      evt.severity === 'warning' ||
      evt.severity === 'success' ||
      evt.severity === 'info'
        ? evt.severity
        : 'info',
    snapshotAssetId
  };
}

export function buildLabelledHarnessTick(
  step: number,
  opts: {
    hasCalibration: boolean;
    countingPolicy: CountingPolicy;
    abstained?: boolean;
    elapsedSec: number;
    seq: number;
  }
): {
  detections: LiveDetectionBox[];
  metrics: LiveTelemetryMetrics;
  event: LiveTimelineEvent;
} {
  const calibrated = opts.hasCalibration;
  const abstained = Boolean(opts.abstained);

  const detections: LiveDetectionBox[] = abstained
    ? []
    : [
        {
          trackId: '04',
          label: 'grain',
          confidence: 0.94,
          confidenceKind: 'heuristic',
          bboxNorm: [0.18 + (step % 3) * 0.01, 0.24, 0.16, 0.2],
          areaPx: 1420,
          diameterMm: calibrated ? 3.42 : null,
          category: 'primary'
        },
        {
          trackId: '11',
          label: 'foreign_inclusion',
          confidence: 0.89,
          confidenceKind: 'heuristic',
          bboxNorm: [0.48, 0.45 + (step % 2) * 0.01, 0.15, 0.18],
          areaPx: 1180,
          diameterMm: calibrated ? 2.95 : null,
          category: 'foreign'
        },
        {
          trackId: '15',
          label: 'grain',
          confidence: 0.91,
          confidenceKind: 'heuristic',
          bboxNorm: [0.68, 0.36, 0.14, 0.17],
          areaPx: 1285,
          diameterMm: calibrated ? 3.18 : null,
          category: 'primary'
        }
      ];

  const uniqueCount =
    opts.countingPolicy === 'flow_counting' ? 3 + Math.max(0, step - 1) : detections.length;

  const metrics: LiveTelemetryMetrics = {
    previewFps: 20,
    inferenceFps: 6.4,
    e2eLatencyP50Ms: 142,
    resultAgeMs: 42,
    staleAfterMs: 1500,
    inFlightFrames: 1,
    queueCapacity: 1,
    droppedSuperseded: Math.max(0, step - 1),
    currentFrameDetections: detections.length,
    activeTracks: detections.length,
    uniqueSessionCount: abstained ? 0 : uniqueCount,
    countingPolicy: opts.countingPolicy,
    coordinateSpace: calibrated ? 'planar_mm' : 'pixel',
    uncertaintyMm: calibrated ? 0.08 : null,
    abstained,
    qualityWarnings: abstained ? ['blur_variance_below_threshold', 'low_illuminance'] : [],
    sourceMode: 'labelled_ui_harness'
  };

  const event: LiveTimelineEvent = {
    id: `evt_harness_${opts.seq}_${Date.now()}`,
    seq: opts.seq,
    timestampIso: new Date().toISOString(),
    elapsedSec: opts.elapsedSec,
    kind: abstained ? 'quality' : 'harness_test',
    title: abstained
      ? 'UI HARNESS TEST · Quality Gate Abstention'
      : `UI HARNESS TEST · Sample Tick #${step} (${detections.length} objects)`,
    detail: abstained
      ? 'Simulated blur/low-light gate triggered insufficient-evidence abstention cleanly.'
      : 'Explicitly labelled Phase 6 frontend harness event (not real worker streaming inference).',
    severity: abstained ? 'warning' : 'info',
    isHarnessTest: true,
    detections,
    coordinateSpace: metrics.coordinateSpace
  };

  return { detections, metrics, event };
}

const LIVE_SESSIONS_STORAGE_KEY = 'cip_live_sessions_p47_v1';

export function loadLocalLiveSessions(): LiveSessionRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.sessionStorage.getItem(LIVE_SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LiveSessionRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalLiveSession(record: LiveSessionRecord): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = loadLocalLiveSessions().filter((item) => item.id !== record.id);
    const next = [record, ...existing].slice(0, 25);
    window.sessionStorage.setItem(LIVE_SESSIONS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage limits
  }
}

export function getLocalLiveSession(sessionId: string): LiveSessionRecord | null {
  return loadLocalLiveSessions().find((item) => item.id === sessionId) ?? null;
}
