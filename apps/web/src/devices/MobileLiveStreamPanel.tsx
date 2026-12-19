import type {
  FrameSuitabilityAdvisoryResponse,
  LiveFrameHeaderV1Contract
} from '@camera-intel/api-contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { stopMediaStream } from '../camera/camera-utils.js';
import { Button, Card, StatusPill } from '../components/ui/index.js';
import {
  ApiClientError,
  adviseLiveFrame,
  createLiveSession,
  issueLiveStreamTicket,
  pauseLiveSession,
  promoteLiveSnapshot,
  resumeLiveSession,
  sendLiveHeartbeat,
  startLiveSession,
  stopLiveSession
} from '../lib/api.js';
import { LiveOverlayCanvas } from '../live/LiveOverlayCanvas.js';
import { CameraFrameScheduler, type SchedulerSnapshot } from '../live/frameScheduler.js';
import { enqueueLiveOfflineOp, syncPendingLiveOps } from '../live/liveOfflineStore.js';
import {
  INITIAL_LIVE_METRICS,
  type LiveDetectionBox,
  type LiveSessionState,
  type LiveTelemetryMetrics
} from '../live/liveSessionMachine.js';
import {
  type LiveConnectionState,
  LiveStreamClient,
  mapLiveResultToUiOverlay
} from '../live/liveStreamClient.js';

export const MOBILE_LIVE_PACK_OPTIONS = [
  { id: 'particle-inspection', version: '0.1.0', label: 'Particle Inspection (v0.1.0)' },
  {
    id: 'manufacturing-surface-inspection',
    version: '0.1.0',
    label: 'Manufacturing Surface Inspection (VisA Bench)'
  },
  {
    id: 'microscopy-materials-morphology',
    version: '0.1.0',
    label: 'Microscopy Morphology (Zenodo Bench)'
  },
  { id: 'baseline-inspection', version: '0.1.0', label: 'Baseline Inspection (v0.1.0)' },
  { id: 'sample-color-stats', version: '0.1.0', label: 'Sample Color Stats (v0.1.0)' }
] as const;

export const MOBILE_LIVE_PACK_VERSIONS: Record<
  string,
  ReadonlyArray<{ version: string; label: string }>
> = {
  'manufacturing-surface-inspection': [
    { version: '0.2.0', label: '0.2.0 (coreset + glare suppression · latest)' },
    { version: '0.1.0', label: '0.1.0 (baseline rollback)' }
  ],
  'microscopy-materials-morphology': [
    { version: '0.2.0', label: '0.2.0 (shading-resistant · latest)' },
    { version: '0.1.0', label: '0.1.0 (dense-sphere rollback)' }
  ]
};

export interface MobileLiveStreamPanelProps {
  workspaceId?: string;
  projectId: string;
  deviceId: string;
  deviceLabel: string;
  deviceToken: string;
  onDeviceRevoked?: (reason: string) => void;
  onSnapshotSaved?: (assetId: string) => void;
}

function captureVideoJpegBase64(video: HTMLVideoElement): {
  base64: string;
  width: number;
  height: number;
} | null {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height || typeof document === 'undefined') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, width, height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  return {
    base64: dataUrl.slice(commaIdx + 1),
    width,
    height
  };
}

export function MobileLiveStreamPanel({
  workspaceId,
  projectId,
  deviceId,
  deviceLabel,
  deviceToken,
  onDeviceRevoked,
  onSnapshotSaved
}: MobileLiveStreamPanelProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const clientRef = useRef<LiveStreamClient | null>(null);
  const schedulerRef = useRef<CameraFrameScheduler | null>(null);
  const heartbeatRef = useRef<number | null>(null);
  const ageTimerRef = useRef<number | null>(null);
  const lastResultEpochRef = useRef<number | null>(null);
  const latestFrameSeqRef = useRef<number>(0);

  const [selectedPackId, setSelectedPackId] = useState<string>(MOBILE_LIVE_PACK_OPTIONS[0].id);
  const [selectedPackVersion, setSelectedPackVersion] = useState<string>('');
  const [microPolarity, setMicroPolarity] = useState<'auto' | 'bright_on_dark' | 'dark_on_bright'>(
    'auto'
  );
  const [microUmPerPx, setMicroUmPerPx] = useState<string>('');
  const [microVerified, setMicroVerified] = useState<boolean>(false);
  const [targetFps, setTargetFps] = useState<number>(2);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionState, setSessionState] = useState<LiveSessionState>('camera_permission_required');
  const [connState, setConnState] = useState<LiveConnectionState>({
    mediaConnected: false,
    eventsConnected: false,
    reconnecting: false
  });
  const [detections, setDetections] = useState<LiveDetectionBox[]>([]);
  const [metrics, setMetrics] = useState<LiveTelemetryMetrics>({
    ...INITIAL_LIVE_METRICS(false, 'stationary_bench'),
    sourceMode: 'live_worker_stream'
  });
  const [schedulerSnap, setSchedulerSnap] = useState<SchedulerSnapshot | null>(null);
  const [sentFrames, setSentFrames] = useState(0);
  const [ackedFrames, setAckedFrames] = useState(0);
  const [snapshotBusy, setSnapshotBusy] = useState(false);
  const [advisorBusy, setAdvisorBusy] = useState(false);
  const [liveAdvisory, setLiveAdvisory] = useState<FrameSuitabilityAdvisoryResponse | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stopTransportAndCamera = useCallback((stopCamera = true) => {
    if (heartbeatRef.current !== null) {
      window.clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
    }
    if (ageTimerRef.current !== null) {
      window.clearInterval(ageTimerRef.current);
      ageTimerRef.current = null;
    }
    if (schedulerRef.current) {
      schedulerRef.current.stop();
      schedulerRef.current = null;
    }
    if (clientRef.current) {
      clientRef.current.disconnect();
      clientRef.current = null;
    }
    if (stopCamera) {
      stopMediaStream(streamRef.current);
      streamRef.current = null;
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      setCameraActive(false);
    }
  }, []);

  useEffect(() => {
    const flushPending = () => {
      if (!workspaceId) return;
      void syncPendingLiveOps(workspaceId, async (op) => {
        if (op.op_type === 'session.stop') {
          await stopLiveSession(op.session_id, deviceToken);
        }
      });
    };
    flushPending();
    if (typeof window !== 'undefined') {
      window.addEventListener('online', flushPending);
    }
    const onPageHide = () => {
      stopTransportAndCamera(true);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', onPageHide);
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', flushPending);
        window.removeEventListener('pagehide', onPageHide);
      }
      stopTransportAndCamera(true);
    };
  }, [deviceToken, stopTransportAndCamera, workspaceId]);

  async function handleStartCamera() {
    setCameraBusy(true);
    setError(null);
    setNotice(null);
    setSessionState('camera_initialising');
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Browser camera API (getUserMedia) is unavailable in this context.');
      }
      stopMediaStream(streamRef.current);
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraActive(true);
      setSessionState('ready');
      setNotice('Mobile camera active. Press Start Live Stream to begin LAN analysis.');
    } catch (err) {
      setCameraActive(false);
      setSessionState('camera_permission_required');
      setError(err instanceof Error ? err.message : 'Unable to start mobile camera.');
    } finally {
      setCameraBusy(false);
    }
  }

  async function handleStartStream() {
    const videoEl = videoRef.current;
    if (!cameraActive || !videoEl) {
      setError('Start the mobile camera before starting a live stream.');
      return;
    }
    setError(null);
    setNotice(null);
    setSessionState('starting');

    try {
      const packMeta =
        MOBILE_LIVE_PACK_OPTIONS.find((opt) => opt.id === selectedPackId) ??
        MOBILE_LIVE_PACK_OPTIONS[0];
      const versionChoices = MOBILE_LIVE_PACK_VERSIONS[packMeta.id];
      const resolvedPackVersion = versionChoices?.some((v) => v.version === selectedPackVersion)
        ? selectedPackVersion
        : (versionChoices?.[0]?.version ?? packMeta.version);
      const microParams: Record<string, unknown> | undefined =
        packMeta.id === 'microscopy-materials-morphology'
          ? (() => {
              const p: Record<string, unknown> = { background_polarity: microPolarity };
              const scale = Number.parseFloat(microUmPerPx);
              if (Number.isFinite(scale) && scale > 0) {
                p.stage_micrometer_um_per_px = scale;
                p.stage_micrometer_verified = microVerified;
              }
              return p;
            })()
          : undefined;

      const created = await createLiveSession(
        projectId,
        {
          task_pack_id: packMeta.id,
          task_pack_version: resolvedPackVersion,
          source_label: deviceLabel,
          device_id: deviceId,
          processing_location: 'local_worker_python',
          config: {
            target_fps: targetFps,
            counting_semantics: 'stationary_bench',
            ...(microParams ? { parameters: microParams } : {})
          }
        },
        undefined,
        deviceToken
      );

      await startLiveSession(created.id, deviceToken);
      const ticket = await issueLiveStreamTicket(created.id, deviceToken);

      setSessionId(created.id);
      setSessionState('running');
      setSentFrames(0);
      setAckedFrames(0);
      latestFrameSeqRef.current = 0;
      lastResultEpochRef.current = null;

      const streamClient = new LiveStreamClient({
        sessionId: created.id,
        streamToken: ticket.stream_token,
        mode: 'media_and_events',
        refreshTicket: async () => {
          const next = await issueLiveStreamTicket(created.id, deviceToken);
          return next.stream_token;
        },
        onConnectionChange: (next) => {
          setConnState(next);
          if (next.reconnecting) {
            setSessionState('reconnecting');
          }
        },
        onFrameAck: () => {
          setAckedFrames((prev) => prev + 1);
        },
        onFrameResult: (result, e2eLatencyMs) => {
          lastResultEpochRef.current = Date.now();
          const mapped = mapLiveResultToUiOverlay(result, {
            countingPolicy: 'stationary_bench',
            e2eLatencyMs,
            resultAgeMs: 0
          });
          setDetections(mapped.detections);
          setMetrics((prev) => ({
            ...prev,
            ...mapped.telemetryPatch
          }));
        },
        onSessionState: (nextStatus) => {
          setSessionState(nextStatus as LiveSessionState);
        },
        onDeviceRevoked: (reason) => {
          stopTransportAndCamera(true);
          setSessionId(null);
          setSessionState('cancelled');
          setError(`Paired device access revoked (${reason}). Camera stream terminated.`);
          onDeviceRevoked?.(reason);
        },
        onSessionExpired: (reason) => {
          stopTransportAndCamera(false);
          setSessionState('expired');
          setError(`Live session expired (${reason}). Start a new stream when ready.`);
        },
        onError: (err) => {
          setError(err.message);
        }
      });

      clientRef.current = streamClient;
      streamClient.connect();

      const scheduler = new CameraFrameScheduler({
        video: videoEl,
        targetFps,
        maxWidth: 640,
        maxHeight: 480,
        consumer: async (frame) => {
          try {
            if (!frame.bytes || !clientRef.current) return;
            const header: LiveFrameHeaderV1Contract = {
              schema_version: 'live.frame.v1',
              session_id: created.id,
              stream_id: `mob_${deviceId}`,
              seq: frame.seq,
              capture_ts_ms: frame.captureTsMs,
              monotonic_ms: frame.monotonicMs,
              device_id: deviceId,
              camera_label: deviceLabel,
              width: frame.width,
              height: frame.height,
              rotation_deg: 0,
              mime_type: 'image/jpeg',
              task_pack_id: packMeta.id,
              task_pack_version: resolvedPackVersion,
              calibration_profile_id: null
            };
            if (clientRef.current.sendFrame(header, frame.bytes)) {
              latestFrameSeqRef.current = frame.seq;
              setSentFrames((prev) => prev + 1);
            }
          } finally {
            frame.close();
          }
        },
        onSnapshot: (snap) => {
          setSchedulerSnap(snap);
          setMetrics((prev) => ({
            ...prev,
            previewFps: snap.previewFps,
            inFlightFrames: snap.queue.inFlight,
            droppedSuperseded: snap.queue.droppedSuperseded
          }));
        }
      });

      schedulerRef.current = scheduler;
      scheduler.start();

      heartbeatRef.current = window.setInterval(() => {
        void sendLiveHeartbeat(created.id, deviceToken).catch((err) => {
          if (err instanceof ApiClientError && err.status === 401) {
            stopTransportAndCamera(true);
            setSessionId(null);
            onDeviceRevoked?.('DEVICE_UNAUTHORIZED');
          }
        });
      }, 15_000);

      ageTimerRef.current = window.setInterval(() => {
        if (lastResultEpochRef.current === null) return;
        const ageMs = Math.max(0, Date.now() - lastResultEpochRef.current);
        setMetrics((prev) => ({ ...prev, resultAgeMs: ageMs }));
      }, 500);

      setNotice('Streaming live frames over LAN to workstation.');
    } catch (err) {
      stopTransportAndCamera(false);
      setSessionState('ready');
      setError(err instanceof Error ? err.message : 'Unable to start mobile live stream.');
    }
  }

  async function handleTogglePause() {
    if (!sessionId) return;
    setError(null);
    try {
      if (sessionState === 'paused') {
        await resumeLiveSession(sessionId, deviceToken);
        const ticket = await issueLiveStreamTicket(sessionId, deviceToken);
        clientRef.current?.reconnectMedia(ticket.stream_token);
        schedulerRef.current?.resume();
        setSessionState('running');
        setNotice('Mobile live stream resumed.');
      } else {
        await pauseLiveSession(sessionId, deviceToken);
        schedulerRef.current?.pause();
        setSessionState('paused');
        setNotice('Mobile live stream paused.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle pause state.');
    }
  }

  async function handleSaveSnapshot() {
    if (!sessionId || !videoRef.current) return;
    const captured = captureVideoJpegBase64(videoRef.current);
    if (!captured) {
      setError('Camera frame unavailable for snapshot.');
      return;
    }
    setSnapshotBusy(true);
    setError(null);
    try {
      const res = await promoteLiveSnapshot(
        sessionId,
        {
          mime_type: 'image/jpeg',
          image_base64: captured.base64,
          frame_seq: latestFrameSeqRef.current,
          capture_ts_ms: Date.now(),
          result_snapshot: {
            unique_session_count: metrics.uniqueSessionCount,
            active_tracks: metrics.activeTracks,
            detections_count: detections.length
          }
        },
        deviceToken
      );
      setNotice(`Snapshot promoted as Media Asset ${res.asset.id.slice(0, 10)}.`);
      onSnapshotSaved?.(res.asset.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Snapshot promotion failed.');
    } finally {
      setSnapshotBusy(false);
    }
  }

  async function handleCheckMobileSuitability() {
    if (!videoRef.current) return;
    const captured = captureVideoJpegBase64(videoRef.current);
    if (!captured) {
      setError('Camera frame unavailable for suitability check.');
      return;
    }
    setAdvisorBusy(true);
    setError(null);
    try {
      const res = await adviseLiveFrame(
        projectId,
        {
          image_base64: captured.base64,
          task_pack_id: selectedPackId
        },
        deviceToken
      );
      setLiveAdvisory(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Frame suitability check failed.');
    } finally {
      setAdvisorBusy(false);
    }
  }

  async function handleStopStream() {
    const activeId = sessionId;
    stopTransportAndCamera(false);
    setSessionState('stopping');
    if (activeId) {
      try {
        await stopLiveSession(activeId, deviceToken);
      } catch (err) {
        if (err instanceof ApiClientError && err.code === 'NETWORK_UNREACHABLE') {
          await enqueueLiveOfflineOp({
            id: `lop_mob_stop_${activeId}_${Date.now()}`,
            workspace_id: workspaceId ?? 'local_workspace',
            session_id: activeId,
            op_type: 'session.stop',
            payload: {}
          });
          setNotice('Network offline — session stop queued for automatic sync.');
        } else {
          setError(err instanceof Error ? err.message : 'Stop request failed cleanly.');
        }
      }
    }
    setSessionId(null);
    setSessionState(cameraActive ? 'ready' : 'camera_permission_required');
  }

  const isStreaming =
    sessionState === 'running' ||
    sessionState === 'paused' ||
    sessionState === 'reconnecting' ||
    sessionState === 'degraded';

  return (
    <div className="cip-page-stack" data-testid="mobile-live-stream-panel">
      <Card padding="compact">
        <div className="row-between" style={{ marginBottom: 8 }}>
          <StatusPill tone={connState.mediaConnected ? 'success' : 'info'} dot>
            {connState.mediaConnected ? 'LAN STREAM LIVE' : `STATE: ${sessionState.toUpperCase()}`}
          </StatusPill>
          <span className="small muted mono">{targetFps} FPS target</span>
        </div>

        <output className="small muted" style={{ display: 'block', marginBottom: 10 }}>
          Privacy notice: frames travel directly to your paired local workstation over LAN only
          while Live Stream is active. Revoking this device immediately stops camera access.
        </output>

        <fieldset
          style={{ border: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}
          disabled={isStreaming}
        >
          <label className="small" style={{ display: 'grid', gap: 4 }}>
            <span style={{ fontWeight: 600 }}>Task Pack</span>
            <select
              className="cip-input"
              aria-label="Mobile live task pack"
              value={selectedPackId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedPackId(nextId);
                setSelectedPackVersion(MOBILE_LIVE_PACK_VERSIONS[nextId]?.[0]?.version ?? '');
              }}
            >
              {MOBILE_LIVE_PACK_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          {MOBILE_LIVE_PACK_VERSIONS[selectedPackId] && (
            <label className="small" style={{ display: 'grid', gap: 4 }}>
              <span style={{ fontWeight: 600 }}>Pack Version</span>
              <select
                className="cip-input"
                aria-label="Mobile live task pack version"
                data-testid="mobile-live-pack-version-select"
                value={
                  selectedPackVersion &&
                  MOBILE_LIVE_PACK_VERSIONS[selectedPackId].some(
                    (v) => v.version === selectedPackVersion
                  )
                    ? selectedPackVersion
                    : MOBILE_LIVE_PACK_VERSIONS[selectedPackId][0]!.version
                }
                onChange={(e) => setSelectedPackVersion(e.target.value)}
              >
                {MOBILE_LIVE_PACK_VERSIONS[selectedPackId].map((v) => (
                  <option key={v.version} value={v.version}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          {selectedPackId === 'microscopy-materials-morphology' && (
            <div
              style={{ display: 'grid', gap: 8, paddingTop: 2 }}
              data-testid="mobile-microscopy-controls"
            >
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <label className="small" style={{ display: 'grid', gap: 4 }}>
                  <span style={{ fontWeight: 600 }}>Polarity</span>
                  <select
                    className="cip-input"
                    aria-label="Mobile microscopy polarity"
                    value={microPolarity}
                    onChange={(e) =>
                      setMicroPolarity(
                        e.target.value as 'auto' | 'bright_on_dark' | 'dark_on_bright'
                      )
                    }
                  >
                    <option value="auto">Auto</option>
                    <option value="bright_on_dark">Bright on dark (SEM)</option>
                    <option value="dark_on_bright">Dark on bright (BF)</option>
                  </select>
                </label>
                <label className="small" style={{ display: 'grid', gap: 4 }}>
                  <span style={{ fontWeight: 600 }}>Scale (µm/px)</span>
                  <input
                    className="cip-input"
                    type="number"
                    min="0.0001"
                    step="any"
                    placeholder="Optional"
                    value={microUmPerPx}
                    onChange={(e) => setMicroUmPerPx(e.target.value)}
                  />
                </label>
              </div>
              <label
                className="small"
                style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}
              >
                <input
                  type="checkbox"
                  checked={microVerified}
                  onChange={(e) => setMicroVerified(e.target.checked)}
                />
                <span>Stage micrometer verified (calibrated µm)</span>
              </label>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <label className="small" style={{ display: 'grid', gap: 4 }}>
              <span style={{ fontWeight: 600 }}>Target FPS</span>
              <select
                className="cip-input"
                aria-label="Mobile target FPS"
                value={String(targetFps)}
                onChange={(e) => setTargetFps(Number(e.target.value))}
              >
                <option value="1">1 FPS (low bandwidth)</option>
                <option value="2">2 FPS (balanced LAN)</option>
                <option value="4">4 FPS (smooth inspection)</option>
                <option value="8">8 FPS (fast motion)</option>
              </select>
            </label>

            <label className="small" style={{ display: 'grid', gap: 4 }}>
              <span style={{ fontWeight: 600 }}>Camera Lens</span>
              <select
                className="cip-input"
                aria-label="Mobile camera lens"
                value={facingMode}
                onChange={(e) => setFacingMode(e.target.value as 'environment' | 'user')}
              >
                <option value="environment">Rear camera</option>
                <option value="user">Front camera</option>
              </select>
            </label>
          </div>
        </fieldset>
      </Card>

      {error && (
        <output className="alert error" data-testid="mobile-live-error">
          {error}
        </output>
      )}
      {notice && (
        <output className="alert success" data-testid="mobile-live-notice">
          {notice}
        </output>
      )}

      <div
        className="cip-live-stage"
        style={{ position: 'relative', minHeight: 240, borderRadius: 12, overflow: 'hidden' }}
      >
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          style={{
            width: '100%',
            height: 260,
            objectFit: 'cover',
            display: cameraActive ? 'block' : 'none',
            background: '#0d1522'
          }}
        />
        {!cameraActive && (
          <div
            style={{
              height: 240,
              display: 'grid',
              placeItems: 'center',
              padding: 16,
              textAlign: 'center'
            }}
          >
            <div>
              <strong style={{ display: 'block', marginBottom: 4 }}>Mobile camera standby</strong>
              <span className="small muted">
                Grant camera access to stream live inspection frames to your workstation.
              </span>
            </div>
          </div>
        )}
        {cameraActive && <LiveOverlayCanvas detections={detections} metrics={metrics} />}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {!cameraActive ? (
          <Button
            type="button"
            variant="primary"
            disabled={cameraBusy}
            onClick={() => void handleStartCamera()}
            data-testid="mobile-start-camera-btn"
          >
            {cameraBusy ? 'Starting camera...' : 'Start Mobile Camera'}
          </Button>
        ) : !isStreaming ? (
          <>
            <Button
              type="button"
              variant="primary"
              onClick={() => void handleStartStream()}
              data-testid="mobile-start-stream-btn"
            >
              Start Live Stream
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={advisorBusy}
              onClick={() => void handleCheckMobileSuitability()}
              data-testid="mobile-advise-frame-btn"
            >
              {advisorBusy ? 'Checking...' : 'Check Frame Suitability'}
            </Button>
            <Button type="button" variant="secondary" onClick={() => stopTransportAndCamera(true)}>
              Release Camera
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handleTogglePause()}
              data-testid="mobile-pause-stream-btn"
            >
              {sessionState === 'paused' ? 'Resume Stream' : 'Pause Stream'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={snapshotBusy}
              onClick={() => void handleSaveSnapshot()}
              data-testid="mobile-snapshot-btn"
            >
              {snapshotBusy ? 'Saving...' : 'Save Snapshot'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={advisorBusy}
              onClick={() => void handleCheckMobileSuitability()}
              data-testid="mobile-advise-frame-btn"
            >
              {advisorBusy ? 'Checking...' : 'Check Frame Suitability'}
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={() => void handleStopStream()}
              data-testid="mobile-stop-stream-btn"
            >
              Stop Live Stream
            </Button>
          </>
        )}
      </div>

      <Card padding="compact">
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: 8
          }}
        >
          <div>
            <div className="small muted">Sent / ACK</div>
            <strong className="mono">
              {sentFrames} / {ackedFrames}
            </strong>
          </div>
          <div>
            <div className="small muted">Dropped</div>
            <strong className="mono">{schedulerSnap?.queue.droppedSuperseded ?? 0}</strong>
          </div>
          <div>
            <div className="small muted">Unique Count</div>
            <strong className="mono">{metrics.uniqueSessionCount}</strong>
          </div>
        </div>
        {(typeof metrics.anomalyScore === 'number' ||
          typeof metrics.glareSuppressedFraction === 'number' ||
          typeof metrics.scoringMode === 'string' ||
          typeof metrics.segmentationMode === 'string' ||
          typeof metrics.morphologyFeatureCount === 'number' ||
          metrics.captureQualityVerdict) && (
          <div
            style={{
              marginTop: 10,
              paddingTop: 8,
              borderTop: '1px solid var(--cip-border-default)',
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: 6,
              fontSize: 12
            }}
          >
            {typeof metrics.anomalyScore === 'number' && (
              <div>
                <span className="muted">Anomaly: </span>
                <strong className="mono">{metrics.anomalyScore.toFixed(3)}</strong>
              </div>
            )}
            {typeof metrics.glareSuppressedFraction === 'number' && (
              <div>
                <span className="muted">Glare sup.: </span>
                <strong className="mono">
                  {(metrics.glareSuppressedFraction * 100).toFixed(1)}%
                </strong>
              </div>
            )}
            {typeof metrics.scoringMode === 'string' && (
              <div>
                <span className="muted">Scoring: </span>
                <strong className="mono">{metrics.scoringMode}</strong>
              </div>
            )}
            {typeof metrics.segmentationMode === 'string' && (
              <div>
                <span className="muted">Seg mode: </span>
                <strong className="mono">{metrics.segmentationMode}</strong>
              </div>
            )}
            {typeof metrics.morphologyFeatureCount === 'number' && (
              <div>
                <span className="muted">Features: </span>
                <strong className="mono">{metrics.morphologyFeatureCount}</strong>
              </div>
            )}
            {typeof metrics.morphologyD50Px === 'number' && (
              <div>
                <span className="muted">D50: </span>
                <strong className="mono">
                  {typeof metrics.morphologyD50Um === 'number'
                    ? `${metrics.morphologyD50Um.toFixed(1)} µm`
                    : `${metrics.morphologyD50Px.toFixed(1)} px`}
                </strong>
              </div>
            )}
            {metrics.captureQualityVerdict && (
              <div>
                <span className="muted">Quality: </span>
                <strong className="mono">{metrics.captureQualityVerdict}</strong>
              </div>
            )}
            {typeof metrics.calibrationVerified === 'boolean' && (
              <div>
                <span className="muted">Scale: </span>
                <strong className="mono">
                  {metrics.calibrationVerified ? 'verified µm' : 'pixel'}
                </strong>
              </div>
            )}
          </div>
        )}
      </Card>

      {liveAdvisory && (
        <Card padding="compact" data-testid="mobile-advisor-result">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
            <StatusPill
              tone={
                liveAdvisory.capture_quality_verdict === 'pass'
                  ? 'success'
                  : liveAdvisory.capture_quality_verdict === 'warning'
                    ? 'warning'
                    : 'danger'
              }
            >
              Quality: {liveAdvisory.capture_quality_verdict.toUpperCase()}
            </StatusPill>
            <StatusPill tone="info">Heuristic Advisory</StatusPill>
          </div>
          <div className="small mono muted">
            Sharp {liveAdvisory.metrics.sharpness_laplacian_var.toFixed(0)} · Lum{' '}
            {liveAdvisory.metrics.mean_luminance.toFixed(0)} · Vig Δ{' '}
            {liveAdvisory.metrics.radial_vignette_delta.toFixed(0)} · Glare{' '}
            {(liveAdvisory.metrics.specular_glare_fraction * 100).toFixed(1)}%
          </div>
          {liveAdvisory.recommendations[0] && (
            <div className="small" style={{ marginTop: 4 }}>
              Suggested:{' '}
              <strong className="mono">
                v{liveAdvisory.recommendations[0].recommended_version}
              </strong>{' '}
              ({liveAdvisory.recommendations[0].advisory_confidence} confidence)
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
