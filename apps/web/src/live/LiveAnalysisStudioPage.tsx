import type { CalibrationProfile, Device, TaskPackSummary } from '@camera-intel/api-contracts';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  checkCameraCapabilities,
  classifyCameraError,
  inspectActiveTrackCapabilities,
  stopMediaStream
} from '../camera/camera-utils.js';
import {
  Button,
  Card,
  EmptyState,
  ErrorAlert,
  Icon,
  InfoBanner,
  PageHeader,
  SectionHeading,
  StatusPill,
  useNotifications
} from '../components/ui/index.js';
import { listCalibrationProfiles, listWorkspaceDevices, uploadProjectFile } from '../lib/api.js';
import { getStudioErrorMessage, useStudio } from '../studio/StudioContext.js';
import { LiveEventDrawer } from './LiveEventDrawer.js';
import { LiveOverlayCanvas } from './LiveOverlayCanvas.js';
import { LiveStatusStrip } from './LiveStatusStrip.js';
import {
  CameraFrameScheduler,
  type SchedulerSnapshot,
  type VideoWithRvfcLike
} from './frameScheduler.js';
import {
  type CountingPolicy,
  INITIAL_LIVE_METRICS,
  type LiveDetectionBox,
  type LiveSessionRecord,
  type LiveSessionState,
  type LiveTelemetryMetrics,
  type LiveTimelineEvent,
  buildLabelledHarnessTick,
  deriveLiveStatusCode,
  getLocalLiveSession,
  loadLocalLiveSessions,
  saveLocalLiveSession,
  transitionLiveState
} from './liveSessionMachine.js';

const LIVE_CANDIDATE_PACKS = new Set([
  'baseline-inspection',
  'particle-inspection',
  'sample-color-stats'
]);

function isTaskPackLiveCapable(pack: TaskPackSummary | undefined, fallbackId?: string): boolean {
  const liveBlock = pack?.latest_version?.manifest?.live as
    | { supports_live_input?: boolean }
    | undefined;
  if (typeof liveBlock?.supports_live_input === 'boolean') {
    return liveBlock.supports_live_input;
  }
  const idToCheck = pack?.id ?? fallbackId ?? '';
  return LIVE_CANDIDATE_PACKS.has(idToCheck);
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function makeSessionId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `lsn_${Date.now().toString(36)}_${rand}`;
}

/**
 * LIVE-01 / LIVE-06 / LIVE-07 / LIVE-08: Primary Live Analysis Launch Hub (`/live`).
 */
export function LiveLaunchPage() {
  const {
    nodeInfo,
    readyState,
    healthError,
    selectedWorkspaceId,
    selectedProjectId,
    selectedProject,
    taskPacks
  } = useStudio();
  const navigate = useNavigate();

  const [devices, setDevices] = useState<Device[]>([]);
  const [devicesError, setDevicesError] = useState<string | null>(null);
  const [recentSessions, setRecentSessions] = useState<LiveSessionRecord[]>(() =>
    loadLocalLiveSessions()
  );

  const workerReady = Boolean(nodeInfo?.capabilities.vision_worker_connected);
  const camCaps = useMemo(() => checkCameraCapabilities(), []);

  useEffect(() => {
    setRecentSessions(loadLocalLiveSessions());
  }, []);

  useEffect(() => {
    if (!selectedWorkspaceId) {
      setDevices([]);
      return;
    }
    let active = true;
    listWorkspaceDevices(selectedWorkspaceId)
      .then((list) => {
        if (!active) return;
        setDevices(list);
        setDevicesError(null);
      })
      .catch((err) => {
        if (!active) return;
        setDevicesError(getStudioErrorMessage(err));
      });
    return () => {
      active = false;
    };
  }, [selectedWorkspaceId]);

  const activeDevices = useMemo(() => devices.filter((d) => d.status === 'active'), [devices]);

  function handleQuickStart() {
    const id = makeSessionId();
    const defaultPack =
      taskPacks.find((p) => p.id === 'particle-inspection') ??
      taskPacks.find((p) => isTaskPackLiveCapable(p)) ??
      taskPacks[0];

    const record: LiveSessionRecord = {
      id,
      projectId: selectedProjectId,
      projectName: selectedProject?.name ?? 'Default Local Workspace',
      taskPackId: defaultPack?.id ?? 'particle-inspection',
      taskPackName: defaultPack?.display_name ?? 'Particle & Material Inspection',
      sourceLabel: 'Workstation Browser Camera',
      calibrationProfileId: null,
      calibrationProfileName: null,
      countingPolicy: 'stationary_bench',
      state: 'camera_permission_required',
      createdAtIso: new Date().toISOString(),
      endedAtIso: null,
      elapsedSec: 0,
      storageBasis: 'local_ui_cache_p47',
      metrics: INITIAL_LIVE_METRICS(false, 'stationary_bench'),
      timeline: [
        {
          id: `evt_init_${Date.now()}`,
          seq: 1,
          timestampIso: new Date().toISOString(),
          elapsedSec: 0,
          kind: 'lifecycle',
          title: 'Session created — awaiting camera permission',
          detail: 'Browser camera hardware is never opened automatically on mount.',
          severity: 'info'
        }
      ],
      snapshotAssetIds: []
    };
    saveLocalLiveSession(record);
    void navigate({ to: '/live/session/$sessionId', params: { sessionId: id } });
  }

  return (
    <div className="stack" data-testid="live-analysis-shell-page">
      <PageHeader
        context="CORE INTELLIGENCE · PRIMARY WORKFLOW (LIVE-01)"
        title="Live Analysis Studio"
        subtitle="Configure a camera and compatible Task Pack, verify preflight checks, and inspect continuous live overlays locally."
        badges={
          <>
            <StatusPill
              tone={healthError ? 'danger' : readyState?.status === 'ready' ? 'success' : 'warning'}
              dot
            >
              {healthError
                ? 'Local Node Offline'
                : workerReady
                  ? 'Local Node & Worker Connected'
                  : 'Local Node Ready · Worker Idle'}
            </StatusPill>
            <StatusPill tone="info" dot>
              UI Studio Ready (P47) · Worker Streaming Next (P48–P51)
            </StatusPill>
          </>
        }
        actions={
          <>
            <Link to="/live/setup" className="cip-btn cip-btn-primary cip-btn-md">
              <Icon name="live-session" size={16} />
              <span>Configure &amp; Preflight</span>
            </Link>
            <Button variant="secondary" size="md" onClick={handleQuickStart}>
              Quick Open Studio
            </Button>
            <Link to="/live/sessions" className="cip-btn cip-btn-secondary cip-btn-md">
              Session History
            </Link>
          </>
        }
      />

      {!camCaps.isSecureContext && (
        <InfoBanner tone="warning" title="HTTPS / Localhost Context Required for Camera Streams">
          Browser camera streaming requires HTTPS or localhost trust. If camera permission is
          unavailable over LAN, pair over TLS or import stills via{' '}
          <Link to="/capture" className="cip-text-link-bold">
            Camera Capture / Upload
          </Link>
          .
        </InfoBanner>
      )}

      {!workerReady && (
        <InfoBanner tone="info" title="Python Worker Idle / P49 Streaming Pending">
          Local camera preview, P15 snapshot capture, and explicitly labelled P47 UI Harness
          simulations work immediately. Real continuous worker inference connects in Phases P48–P51;
          use Batch Analysis for live worker jobs today.
        </InfoBanner>
      )}

      <div className="cip-live-shell-grid">
        <Card style={{ padding: '20px' }}>
          <SectionHeading
            title="Compatible Task Packs"
            action={<StatusPill tone="neutral">{taskPacks.length} Installed</StatusPill>}
          />
          <div className="stack" style={{ gap: '10px' }}>
            {taskPacks.length === 0 ? (
              <EmptyState
                title="No Task Packs loaded"
                description="Sign in or start the API daemon to inspect installed versioned Task Packs."
              />
            ) : (
              taskPacks.map((pack) => {
                const candidate = isTaskPackLiveCapable(pack);
                const ver = pack.latest_version?.version ?? '0.1.0';
                return (
                  <div key={`${pack.id}@${ver}`} className="cip-pack-readiness-row">
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{pack.display_name}</div>
                      <div className="small muted mono">
                        {pack.id}@{ver} · {pack.domain}
                      </div>
                    </div>
                    <StatusPill tone={candidate ? 'success' : 'neutral'} dot>
                      {candidate ? 'Live Supported (P49)' : 'Batch Only'}
                    </StatusPill>
                  </div>
                );
              })
            )}
          </div>
        </Card>

        <Card style={{ padding: '20px' }}>
          <SectionHeading
            title="Camera & Paired Device Sources"
            action={
              <Link to="/devices" className="cip-btn cip-btn-secondary cip-btn-sm">
                Manage Devices
              </Link>
            }
          />
          <div className="stack" style={{ gap: '10px' }}>
            <div className="cip-pack-readiness-row">
              <div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>Workstation Browser Camera</div>
                <div className="small muted">
                  Explicit user click activates WebRTC{' '}
                  <code className="cip-inline-code">getUserMedia</code>
                </div>
              </div>
              <StatusPill tone={camCaps.hasGetUserMedia ? 'success' : 'warning'} dot>
                {camCaps.hasGetUserMedia ? 'API Supported' : 'Unavailable'}
              </StatusPill>
            </div>

            {devicesError && <ErrorAlert message={devicesError} />}

            {activeDevices.length === 0 ? (
              <div className="cip-pack-readiness-row">
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>Paired Mobile Companion</div>
                  <div className="small muted">No active paired devices in current workspace.</div>
                </div>
                <Link to="/devices" className="cip-btn cip-btn-secondary cip-btn-sm">
                  Pair QR
                </Link>
              </div>
            ) : (
              activeDevices.map((dev) => (
                <div key={dev.id} className="cip-pack-readiness-row">
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{dev.label}</div>
                    <div className="small muted mono">Device {dev.id} · LAN Transfer Ready</div>
                  </div>
                  <StatusPill tone="info" dot>
                    Remote Stream (P52)
                  </StatusPill>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>

      <Card style={{ padding: '20px' }}>
        <SectionHeading
          title="Recent Local Live Sessions (Browser Session Cache)"
          action={
            <Link to="/live/sessions" className="cip-btn cip-btn-secondary cip-btn-sm">
              View All ({recentSessions.length})
            </Link>
          }
        />
        {recentSessions.length === 0 ? (
          <EmptyState
            title="No live sessions in this browser session yet"
            description="Open Configure & Preflight or Quick Open Studio to start inspecting camera feeds."
            action={
              <Link to="/live/setup" className="cip-btn cip-btn-primary cip-btn-md">
                Configure Live Session
              </Link>
            }
          />
        ) : (
          <div className="cip-pub-table-wrap">
            <table className="cip-table">
              <thead>
                <tr>
                  <th>Session ID</th>
                  <th>Task Pack</th>
                  <th>State</th>
                  <th>Coordinate Space</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {recentSessions.slice(0, 5).map((ses) => (
                  <tr key={ses.id}>
                    <td className="mono">{ses.id}</td>
                    <td>{ses.taskPackId}</td>
                    <td>
                      <StatusPill
                        tone={
                          ses.state === 'completed'
                            ? 'success'
                            : ses.state === 'failed'
                              ? 'danger'
                              : 'info'
                        }
                      >
                        {ses.state}
                      </StatusPill>
                    </td>
                    <td className="mono">{ses.metrics.coordinateSpace}</td>
                    <td>
                      <Link
                        to="/live/sessions/$sessionId"
                        params={{ sessionId: ses.id }}
                        className="cip-btn cip-btn-secondary cip-btn-sm"
                      >
                        Inspect
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

/**
 * LIVE-02: Camera & Task Pack Configuration + Preflight Checklist (`/live/setup`).
 */
export function LiveSetupPreflightPage() {
  const {
    nodeInfo,
    readyState,
    healthError,
    selectedWorkspaceId,
    selectedProjectId,
    projects,
    taskPacks
  } = useStudio();
  const navigate = useNavigate();

  const [projectId, setProjectId] = useState(selectedProjectId ?? '');
  const [packId, setPackId] = useState(
    taskPacks.find((p) => p.id === 'particle-inspection')?.id ??
      taskPacks[0]?.id ??
      'particle-inspection'
  );
  const [sourceLabel, setSourceLabel] = useState('Workstation Browser Camera');
  const [calibrationId, setCalibrationId] = useState('');
  const [countingPolicy, setCountingPolicy] = useState<CountingPolicy>('stationary_bench');
  const [profiles, setProfiles] = useState<CalibrationProfile[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);

  const camCaps = useMemo(() => checkCameraCapabilities(), []);
  const workerReady = Boolean(nodeInfo?.capabilities.vision_worker_connected);
  const selectedPack = useMemo(() => taskPacks.find((p) => p.id === packId), [packId, taskPacks]);
  const packCandidate = isTaskPackLiveCapable(selectedPack, packId);

  useEffect(() => {
    if (!projectId && projects[0]) {
      setProjectId(projects[0].id);
    }
  }, [projectId, projects]);

  useEffect(() => {
    if (!selectedWorkspaceId) return;
    let active = true;
    void listCalibrationProfiles(selectedWorkspaceId)
      .then((list) => {
        if (active) setProfiles(list.filter((p) => p.status === 'active'));
      })
      .catch(() => {
        if (active) setProfiles([]);
      });
    void listWorkspaceDevices(selectedWorkspaceId)
      .then((list) => {
        if (active) setDevices(list.filter((d) => d.status === 'active'));
      })
      .catch(() => {
        if (active) setDevices([]);
      });
    return () => {
      active = false;
    };
  }, [selectedWorkspaceId]);

  const preflightPassed = camCaps.hasGetUserMedia && camCaps.isSecureContext;

  function handleLaunchSession() {
    const id = makeSessionId();
    const project = projects.find((p) => p.id === projectId);
    const pack = taskPacks.find((p) => p.id === packId);
    const calProfile = profiles.find((p) => p.id === calibrationId) ?? null;

    const record: LiveSessionRecord = {
      id,
      projectId: project?.id ?? (projectId || null),
      projectName: project?.name ?? 'Unassigned Workspace Project',
      taskPackId: packId,
      taskPackName: pack?.display_name ?? packId,
      sourceLabel,
      calibrationProfileId: calProfile?.id ?? null,
      calibrationProfileName: calProfile?.name ?? null,
      countingPolicy,
      state: 'camera_permission_required',
      createdAtIso: new Date().toISOString(),
      endedAtIso: null,
      elapsedSec: 0,
      storageBasis: 'local_ui_cache_p47',
      metrics: INITIAL_LIVE_METRICS(Boolean(calProfile), countingPolicy),
      timeline: [
        {
          id: `evt_setup_${Date.now()}`,
          seq: 1,
          timestampIso: new Date().toISOString(),
          elapsedSec: 0,
          kind: 'lifecycle',
          title: 'Preflight completed — session created',
          detail: `Pack ${packId} · Policy ${countingPolicy} · ${calProfile ? `Calibrated (${calProfile.name})` : 'Pixel-only (px)'}`,
          severity: 'info'
        }
      ],
      snapshotAssetIds: []
    };
    saveLocalLiveSession(record);
    void navigate({ to: '/live/session/$sessionId', params: { sessionId: id } });
  }

  return (
    <div className="stack" data-testid="live-setup-page">
      <PageHeader
        context="LIVE ANALYSIS · CONFIGURATION (LIVE-02)"
        title="Camera & Task Pack Preflight"
        subtitle="Verify camera capability, counting semantics, and active calibration profile before launching the Live Studio."
        actions={
          <Link to="/live" className="cip-btn cip-btn-secondary cip-btn-md">
            ← Back to Live Launch
          </Link>
        }
      />

      <div className="cip-live-shell-grid">
        <Card style={{ padding: '20px' }}>
          <SectionHeading title="Session Configuration" />
          <div className="stack" style={{ gap: 14 }}>
            <label className="cip-field">
              <span className="cip-field-label">Target Project (for P15 Snapshots)</span>
              <select
                className="cip-select"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              >
                <option value="">-- No Project Assigned --</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="cip-field">
              <span className="cip-field-label">Task Pack</span>
              <select
                className="cip-select"
                value={packId}
                onChange={(e) => setPackId(e.target.value)}
              >
                {taskPacks.length > 0 ? (
                  taskPacks.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.display_name} ({p.id})
                    </option>
                  ))
                ) : (
                  <>
                    <option value="particle-inspection">Particle &amp; Material Inspection</option>
                    <option value="baseline-inspection">Baseline Classical Inspection</option>
                    <option value="sample-color-stats">Sample Color Statistics</option>
                  </>
                )}
              </select>
            </label>

            <label className="cip-field">
              <span className="cip-field-label">Camera Source</span>
              <select
                className="cip-select"
                value={sourceLabel}
                onChange={(e) => setSourceLabel(e.target.value)}
              >
                <option value="Workstation Browser Camera">Workstation Browser Camera</option>
                {devices.map((d) => (
                  <option key={d.id} value={`Paired Device: ${d.label}`}>
                    Paired Device: {d.label} (LAN Streaming P52)
                  </option>
                ))}
              </select>
            </label>

            <label className="cip-field">
              <span className="cip-field-label">Calibration Profile (Physical mm Units)</span>
              <select
                className="cip-select"
                value={calibrationId}
                onChange={(e) => setCalibrationId(e.target.value)}
              >
                <option value="">None (Strict Pixel-Only px Fallback)</option>
                {profiles.map((cal) => (
                  <option key={cal.id} value={cal.id}>
                    {cal.name} ({cal.method})
                  </option>
                ))}
              </select>
            </label>

            <label className="cip-field">
              <span className="cip-field-label">Counting Policy</span>
              <select
                className="cip-select"
                value={countingPolicy}
                onChange={(e) => setCountingPolicy(e.target.value as CountingPolicy)}
              >
                <option value="stationary_bench">
                  Stationary Bench (prevent cumulative count inflation)
                </option>
                <option value="flow_counting">
                  Flow / Conveyor Counting (increment unique entered track IDs)
                </option>
              </select>
            </label>
          </div>
        </Card>

        <Card style={{ padding: '20px' }}>
          <SectionHeading
            title="Live Preflight Checklist"
            action={
              <StatusPill tone={preflightPassed ? 'success' : 'warning'} dot>
                {preflightPassed ? 'Preflight Pass' : 'Preflight Attention'}
              </StatusPill>
            }
          />
          <div className="stack" style={{ gap: 10 }}>
            <div className="cip-pack-readiness-row">
              <span>Browser Camera API &amp; Secure Context</span>
              <StatusPill tone={preflightPassed ? 'success' : 'danger'}>
                {preflightPassed ? 'PASS' : 'UNSUPPORTED / INSECURE'}
              </StatusPill>
            </div>
            <div className="cip-pack-readiness-row">
              <span>Local Control API Node</span>
              <StatusPill
                tone={readyState?.status === 'ready' && !healthError ? 'success' : 'warning'}
              >
                {readyState?.status === 'ready' && !healthError ? 'READY' : 'OFFLINE / STANDALONE'}
              </StatusPill>
            </div>
            <div className="cip-pack-readiness-row">
              <span>Python Vision Worker</span>
              <StatusPill tone={workerReady ? 'success' : 'info'}>
                {workerReady ? 'CONNECTED (P49 TARGET)' : 'IDLE (UI HARNESS AVAILABLE)'}
              </StatusPill>
            </div>
            <div className="cip-pack-readiness-row">
              <span>Task Pack Live Compatibility</span>
              <StatusPill tone={packCandidate ? 'success' : 'warning'}>
                {packCandidate ? 'COMPATIBLE' : 'BATCH ONLY'}
              </StatusPill>
            </div>
            <div className="cip-pack-readiness-row">
              <span>Queue Bound</span>
              <StatusPill tone="info">maxQueue = 1 (Latest-Frame-Wins)</StatusPill>
            </div>
          </div>

          <div style={{ marginTop: 18 }} className="stack">
            {!packCandidate && (
              <InfoBanner tone="warning" title="Batch-Only Task Pack Selected">
                <code className="cip-inline-code">{packId}</code> is a batch-only pack and cannot
                execute continuous live streaming. Select{' '}
                <code className="cip-inline-code">particle-inspection</code>,{' '}
                <code className="cip-inline-code">baseline-inspection</code>, or{' '}
                <code className="cip-inline-code">sample-color-stats</code>, or use Batch Analysis.
              </InfoBanner>
            )}
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <Button
                variant="primary"
                size="lg"
                onClick={handleLaunchSession}
                disabled={!packCandidate}
                data-testid="live-setup-launch-btn"
              >
                Create &amp; Enter Live Studio
              </Button>
              <Link to="/capture" className="cip-btn cip-btn-secondary cip-btn-lg">
                Upload / Still Capture Instead
              </Link>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}

/**
 * LIVE-03..LIVE-12: Continuous Live Analysis Studio Workspace (`/live/session/$sessionId`).
 */
export function LiveWorkspacePage() {
  const { sessionId } = useParams({ from: '/live/session/$sessionId' });
  const navigate = useNavigate();
  const { nodeInfo, selectedProjectId } = useStudio();
  const { notify } = useNotifications();

  const [sessionRecord, setSessionRecord] = useState<LiveSessionRecord>(() => {
    const existing = getLocalLiveSession(sessionId);
    if (existing) return existing;
    return {
      id: sessionId,
      projectId: selectedProjectId,
      projectName: 'Local Workspace',
      taskPackId: 'particle-inspection',
      taskPackName: 'Particle & Material Inspection',
      sourceLabel: 'Workstation Browser Camera',
      calibrationProfileId: null,
      calibrationProfileName: null,
      countingPolicy: 'stationary_bench',
      state: 'camera_permission_required',
      createdAtIso: new Date().toISOString(),
      endedAtIso: null,
      elapsedSec: 0,
      storageBasis: 'local_ui_cache_p47',
      metrics: INITIAL_LIVE_METRICS(false, 'stationary_bench'),
      timeline: [],
      snapshotAssetIds: []
    };
  });

  const [sessionState, setSessionState] = useState<LiveSessionState>(sessionRecord.state);
  const [metrics, setMetrics] = useState<LiveTelemetryMetrics>(sessionRecord.metrics);
  const [detections, setDetections] = useState<LiveDetectionBox[]>([]);
  const [timeline, setTimeline] = useState<LiveTimelineEvent[]>(sessionRecord.timeline);
  const [selectedEvent, setSelectedEvent] = useState<LiveTimelineEvent | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [cameraErrorMsg, setCameraErrorMsg] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [resolutionLabel, setResolutionLabel] = useState<string | null>(null);
  const [harnessLoopRunning, setHarnessLoopRunning] = useState(false);
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(sessionRecord.elapsedSec);
  const [localCameras, setLocalCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [targetFps, setTargetFps] = useState(5);
  const [simulatedLagMs, setSimulatedLagMs] = useState<0 | 150 | 350>(0);
  const [schedulerSnap, setSchedulerSnap] = useState<SchedulerSnapshot | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const schedulerRef = useRef<CameraFrameScheduler | null>(null);
  const elapsedSecRef = useRef(elapsedSec);
  const simulatedLagRef = useRef(simulatedLagMs);
  const stepHarnessRef = useRef<(abstained?: boolean) => void>(() => undefined);
  const harnessStepRef = useRef(0);
  const seqRef = useRef(sessionRecord.timeline.length + 1);

  elapsedSecRef.current = elapsedSec;
  simulatedLagRef.current = simulatedLagMs;

  const workerConnected = Boolean(nodeInfo?.capabilities.vision_worker_connected);

  const appendTimelineEvent = useCallback((evt: Omit<LiveTimelineEvent, 'id' | 'seq'>) => {
    const full: LiveTimelineEvent = {
      ...evt,
      id: `evt_${Date.now()}_${seqRef.current}`,
      seq: seqRef.current++
    };
    setTimeline((prev) => [full, ...prev].slice(0, 60));
  }, []);

  const persistSnapshotState = useCallback(
    (
      nextState: LiveSessionState,
      nextMetrics: LiveTelemetryMetrics,
      nextTimeline: LiveTimelineEvent[]
    ) => {
      const updated: LiveSessionRecord = {
        ...sessionRecord,
        state: nextState,
        elapsedSec,
        endedAtIso:
          nextState === 'completed' || nextState === 'cancelled' ? new Date().toISOString() : null,
        metrics: nextMetrics,
        timeline: nextTimeline
      };
      setSessionRecord(updated);
      saveLocalLiveSession(updated);
    },
    [elapsedSec, sessionRecord]
  );

  // Stop scheduler + camera hardware reliably on unmount or pagehide
  const releaseCamera = useCallback(() => {
    if (schedulerRef.current) {
      schedulerRef.current.stop();
      schedulerRef.current = null;
    }
    if (streamRef.current) {
      stopMediaStream(streamRef.current);
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setResolutionLabel(null);
  }, []);

  useEffect(() => {
    const onPageHide = () => {
      releaseCamera();
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      releaseCamera();
    };
  }, [releaseCamera]);

  // Keyboard shortcuts: F toggles Focus Mode, Escape exits Focus Mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setFocusMode((prev) => !prev);
      } else if (e.key === 'Escape' && focusMode && !selectedEvent) {
        setFocusMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusMode, selectedEvent]);

  // Elapsed timer when session is active
  useEffect(() => {
    if (sessionState !== 'running' && sessionState !== 'degraded') return;
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sessionState]);

  async function handleStartCamera(overrideDeviceId?: string) {
    releaseCamera();
    setCameraErrorMsg(null);
    setSessionState((prev) => transitionLiveState(prev, { type: 'REQUEST_CAMERA' }));

    const caps = checkCameraCapabilities();
    if (!caps.isSecureContext || !caps.hasGetUserMedia) {
      setSessionState((prev) => transitionLiveState(prev, { type: 'CAMERA_FAILED' }));
      setCameraErrorMsg(
        'Browser getUserMedia requires HTTPS or localhost trust. Use file import or batch upload if hardware stream is blocked.'
      );
      return;
    }

    const activeDeviceId = overrideDeviceId ?? selectedDeviceId;
    try {
      const videoConstraint: MediaTrackConstraints = activeDeviceId
        ? { deviceId: { exact: activeDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
        : { width: { ideal: 1280 }, height: { ideal: 720 } };
      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraint,
        audio: false
      });
      streamRef.current = stream;

      if (typeof navigator.mediaDevices.enumerateDevices === 'function') {
        void navigator.mediaDevices
          .enumerateDevices()
          .then((all) => setLocalCameras(all.filter((d) => d.kind === 'videoinput')))
          .catch(() => undefined);
      }

      const track = stream.getVideoTracks()[0];
      if (track) {
        const hw = inspectActiveTrackCapabilities(track);
        const w = hw.settings.width ?? 1280;
        const h = hw.settings.height ?? 720;
        setResolutionLabel(`${w}x${h}`);
        track.onended = () => {
          schedulerRef.current?.stop();
          schedulerRef.current = null;
          setCameraActive(false);
          setSessionState((prev) => transitionLiveState(prev, { type: 'DEGRADE' }));
          setCameraErrorMsg('Camera disconnected or unplugged mid-session.');
          appendTimelineEvent({
            timestampIso: new Date().toISOString(),
            elapsedSec: elapsedSecRef.current,
            kind: 'alert',
            title: 'Camera source disconnected',
            detail: 'Video track ended unexpectedly; reconnect camera or finish session.',
            severity: 'danger'
          });
        };
      }
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        void videoRef.current.play().catch(() => undefined);

        const sched = new CameraFrameScheduler({
          video: videoRef.current as unknown as VideoWithRvfcLike,
          targetFps,
          consumer: async () => {
            const lag = simulatedLagRef.current;
            if (lag > 0) {
              await new Promise((r) => window.setTimeout(r, lag));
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
          },
          onVisibilityChange: (hidden) => {
            appendTimelineEvent({
              timestampIso: new Date().toISOString(),
              elapsedSec: elapsedSecRef.current,
              kind: 'lifecycle',
              title: hidden
                ? 'Tab backgrounded — scheduler paused cleanly'
                : 'Tab foregrounded — scheduler resumed',
              detail: hidden
                ? 'Waiting frame slot disposed on hidden tab to bound memory.'
                : 'Frame scheduling resumed automatically.',
              severity: 'info'
            });
          }
        });
        schedulerRef.current = sched;
        sched.start();
      }
      setCameraActive(true);
      setSessionState((prev) => transitionLiveState(prev, { type: 'CAMERA_READY' }));
      appendTimelineEvent({
        timestampIso: new Date().toISOString(),
        elapsedSec: elapsedSecRef.current,
        kind: 'lifecycle',
        title: 'Hardware camera preview started',
        detail: 'Explicit operator consent granted; bounded rVFC scheduler active.',
        severity: 'success'
      });
    } catch (err) {
      const classified = classifyCameraError(err, caps.isSecureContext);
      setCameraErrorMsg(`${classified.message} — ${classified.guidance}`);
      setSessionState((prev) => transitionLiveState(prev, { type: 'CAMERA_FAILED' }));
      appendTimelineEvent({
        timestampIso: new Date().toISOString(),
        elapsedSec: elapsedSecRef.current,
        kind: 'alert',
        title: `Camera error: ${classified.code}`,
        detail: classified.guidance,
        severity: 'danger'
      });
    }
  }

  function handleStepHarnessTick(abstained = false) {
    harnessStepRef.current += 1;
    const tick = buildLabelledHarnessTick(harnessStepRef.current, {
      hasCalibration: Boolean(sessionRecord.calibrationProfileId),
      countingPolicy: sessionRecord.countingPolicy,
      abstained,
      elapsedSec: elapsedSecRef.current,
      seq: seqRef.current++
    });
    setSessionState((prev) => {
      let next = prev;
      if (next === 'camera_permission_required' || next === 'created') {
        next = transitionLiveState(next, { type: 'REQUEST_CAMERA' });
        next = transitionLiveState(next, { type: 'CAMERA_READY' });
      }
      if (next === 'ready') {
        next = transitionLiveState(next, { type: 'START_SESSION' });
        next = transitionLiveState(next, { type: 'WORKER_READY' });
      }
      if (abstained && next === 'running') {
        return transitionLiveState(next, { type: 'DEGRADE' });
      }
      if (!abstained && next === 'degraded') {
        return transitionLiveState(next, { type: 'RECOVER' });
      }
      if (next === 'reconnecting') {
        return transitionLiveState(next, { type: 'RECONNECT_OK' });
      }
      return next;
    });
    setDetections(tick.detections);
    setMetrics((prev) => ({
      ...tick.metrics,
      previewFps: cameraActive ? (schedulerSnap?.previewFps ?? prev.previewFps) : null,
      inFlightFrames: schedulerSnap ? schedulerSnap.queue.inFlight : tick.metrics.inFlightFrames,
      droppedSuperseded: schedulerSnap
        ? schedulerSnap.queue.droppedSuperseded
        : tick.metrics.droppedSuperseded
    }));
    setTimeline((prev) => [tick.event, ...prev].slice(0, 60));
  }

  stepHarnessRef.current = handleStepHarnessTick;

  useEffect(() => {
    if (!harnessLoopRunning) return;
    const timer = window.setInterval(() => {
      stepHarnessRef.current(false);
    }, 900);
    return () => window.clearInterval(timer);
  }, [harnessLoopRunning]);

  function handleTogglePause() {
    setHarnessLoopRunning(false);
    if (sessionState === 'paused') {
      setSessionState((prev) => transitionLiveState(prev, { type: 'RESUME' }));
      appendTimelineEvent({
        timestampIso: new Date().toISOString(),
        elapsedSec,
        kind: 'lifecycle',
        title: 'Session resumed',
        detail: 'Scheduler resumed cleanly after pause.',
        severity: 'info'
      });
    } else if (sessionState === 'running' || sessionState === 'degraded') {
      setSessionState((prev) => transitionLiveState(prev, { type: 'PAUSE' }));
      appendTimelineEvent({
        timestampIso: new Date().toISOString(),
        elapsedSec,
        kind: 'lifecycle',
        title: 'Session paused',
        detail: 'Scheduler halted and elapsed timer frozen cleanly.',
        severity: 'info'
      });
    }
  }

  async function handleSaveSnapshot() {
    const targetProjectId = sessionRecord.projectId ?? selectedProjectId;
    if (!targetProjectId) {
      notify({
        title: 'Project required for P15 snapshot',
        message: 'Select a workspace project in Setup before promoting still frames.',
        severity: 'warning'
      });
      return;
    }
    if (!videoRef.current || !cameraActive) {
      notify({
        title: 'Start camera preview first',
        message: 'Activate the local camera preview before saving a P15 still snapshot.',
        severity: 'warning'
      });
      return;
    }

    setSavingSnapshot(true);
    try {
      const video = videoRef.current;
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || 1280;
      canvas.height = video.videoHeight || 720;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Unable to acquire 2D canvas context for snapshot');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Canvas snapshot encoding returned null'))),
          'image/png'
        );
      });
      const file = new File([blob], `live_snapshot_${sessionId}_${Date.now()}.png`, {
        type: 'image/png'
      });
      const finalized = await uploadProjectFile(targetProjectId, file, {
        retentionMode: 'standard',
        width: canvas.width,
        height: canvas.height
      });

      const snapshotEvt: LiveTimelineEvent = {
        id: `evt_snap_${Date.now()}`,
        seq: seqRef.current++,
        timestampIso: new Date().toISOString(),
        elapsedSec,
        kind: 'snapshot',
        title: `P15 Snapshot quarantined & promoted (${finalized.asset.id})`,
        detail: `Captured ${canvas.width}x${canvas.height} frame into project ${targetProjectId}.`,
        severity: 'success',
        snapshotAssetId: finalized.asset.id
      };
      setTimeline((prev) => [snapshotEvt, ...prev].slice(0, 60));
      setSessionRecord((prev) => {
        const next: LiveSessionRecord = {
          ...prev,
          snapshotAssetIds: [finalized.asset.id, ...prev.snapshotAssetIds]
        };
        saveLocalLiveSession(next);
        return next;
      });
      notify({
        title: 'Snapshot promoted to P15 Media Asset',
        message: `Asset ID ${finalized.asset.id} stored securely.`,
        severity: 'success'
      });
    } catch (err) {
      notify({
        title: 'Snapshot promotion failed',
        message: getStudioErrorMessage(err),
        severity: 'danger'
      });
    } finally {
      setSavingSnapshot(false);
    }
  }

  function handleStopSession() {
    setHarnessLoopRunning(false);
    releaseCamera();
    const stoppingState = transitionLiveState(sessionState, { type: 'STOP' });
    const doneState =
      stoppingState === 'stopping'
        ? transitionLiveState(stoppingState, { type: 'STOP_COMPLETE' })
        : 'completed';
    const doneEvent: LiveTimelineEvent = {
      id: `evt_stop_${Date.now()}`,
      seq: seqRef.current++,
      timestampIso: new Date().toISOString(),
      elapsedSec,
      kind: 'lifecycle',
      title: 'Session stopped cleanly',
      detail: 'Camera tracks stopped and local UI session summary saved.',
      severity: 'success'
    };
    const nextTimeline = [doneEvent, ...timeline];
    setSessionState(doneState);
    setTimeline(nextTimeline);
    persistSnapshotState(doneState, metrics, nextTimeline);
    void navigate({ to: '/live/session/$sessionId/summary', params: { sessionId } });
  }

  const derivedStatus = deriveLiveStatusCode({
    sessionState,
    cameraActive,
    workerConnected,
    harnessRunning: harnessLoopRunning || metrics.sourceMode === 'labelled_ui_harness',
    resultAgeMs: metrics.resultAgeMs,
    staleAfterMs: metrics.staleAfterMs,
    inFlightFrames: metrics.inFlightFrames,
    queueCapacity: metrics.queueCapacity,
    droppedSuperseded: metrics.droppedSuperseded
  });

  return (
    <div
      className={`stack cip-live-workspace ${focusMode ? 'focus-mode' : ''}`.trim()}
      data-testid="live-workspace-page"
    >
      <LiveStatusStrip
        statusCode={derivedStatus}
        cameraActive={cameraActive}
        resolutionLabel={resolutionLabel}
        workerConnected={workerConnected}
        focusMode={focusMode}
        onToggleFocus={() => setFocusMode((prev) => !prev)}
      />

      {cameraErrorMsg && (
        <ErrorAlert
          title="Camera Recovery Guidance (LIVE-06 / LIVE-07)"
          message={cameraErrorMsg}
          onRetry={() => void handleStartCamera()}
          retryLabel="Retry Camera"
        />
      )}

      <div className="cip-live-3col">
        {!focusMode && (
          <Card className="cip-live-rail" style={{ padding: 16 }}>
            <div className="cip-eyebrow">SOURCE &amp; PACK CONTROLS</div>
            <div className="stack" style={{ gap: 10, marginTop: 12 }}>
              <div>
                <div className="small muted">Active Task Pack</div>
                <div className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
                  {sessionRecord.taskPackId}@0.1.0
                </div>
              </div>
              <div>
                <div className="small muted">Camera Source</div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{sessionRecord.sourceLabel}</div>
              </div>
              <div>
                <div className="small muted">Counting Semantics</div>
                <StatusPill tone="info">{sessionRecord.countingPolicy}</StatusPill>
              </div>
              <div>
                <div className="small muted">Calibration Basis</div>
                <StatusPill tone={sessionRecord.calibrationProfileId ? 'success' : 'neutral'}>
                  {sessionRecord.calibrationProfileName ?? 'Pixel-Only (px)'}
                </StatusPill>
              </div>
              {localCameras.length > 0 && (
                <label className="cip-field">
                  <span className="small muted">Switch Local Camera</span>
                  <select
                    className="cip-select"
                    value={selectedDeviceId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedDeviceId(nextId);
                      if (cameraActive) {
                        void handleStartCamera(nextId);
                      }
                    }}
                  >
                    <option value="">Browser Default Camera</option>
                    {localCameras.map((cam, idx) => (
                      <option key={cam.deviceId || String(idx)} value={cam.deviceId}>
                        {cam.label || `Camera #${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="cip-field">
                <span className="small muted">Scheduler Target FPS Cap</span>
                <select
                  className="cip-select"
                  value={targetFps}
                  onChange={(e) => {
                    const nextFps = Number(e.target.value);
                    setTargetFps(nextFps);
                    schedulerRef.current?.updateTargetFps(nextFps);
                  }}
                >
                  <option value={2}>2 FPS (Ultra-Light)</option>
                  <option value={5}>5 FPS (Balanced M5)</option>
                  <option value={10}>10 FPS (Responsive)</option>
                  <option value={15}>15 FPS (High Rate)</option>
                </select>
              </label>
              <label className="cip-field">
                <span className="small muted">Slow-Worker Lag Harness</span>
                <select
                  className="cip-select"
                  value={simulatedLagMs}
                  onChange={(e) => setSimulatedLagMs(Number(e.target.value) as 0 | 150 | 350)}
                >
                  <option value={0}>0 ms (No Artificial Lag)</option>
                  <option value={150}>150 ms Lag (UI Harness Backpressure)</option>
                  <option value={350}>350 ms Lag (UI Harness Stress)</option>
                </select>
              </label>
            </div>

            <div className="cip-hairline" style={{ margin: '14px 0' }} />

            <div className="cip-eyebrow">UI HARNESS CONTROLS (PHASE 6)</div>
            <p className="small muted" style={{ margin: '6px 0 10px' }}>
              Simulates overlay alignment, delays, and abstentions until P49 worker streaming lands.
              Events carry explicit <code className="cip-inline-code">UI HARNESS TEST</code> badges.
            </p>
            <div className="stack" style={{ gap: 8 }}>
              <Button variant="secondary" size="sm" onClick={() => handleStepHarnessTick(false)}>
                Step Harness Tick
              </Button>
              <Button
                variant={harnessLoopRunning ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setHarnessLoopRunning((prev) => !prev)}
              >
                {harnessLoopRunning ? 'Stop Harness Loop' : 'Run Harness Loop'}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => handleStepHarnessTick(true)}>
                Simulate Blur Abstention (LIVE-09)
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  setMetrics((prev) => ({
                    ...prev,
                    resultAgeMs: 2450
                  }))
                }
              >
                Simulate Stale Overlay (&gt;1.5s)
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setSessionState('reconnecting')}>
                Simulate Reconnecting (LIVE-11)
              </Button>
            </div>
          </Card>
        )}

        <Card className="cip-live-stage-card" style={{ padding: 12 }}>
          <div className="cip-live-video-frame">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="cip-live-video-el"
              aria-label="Live inspection camera preview"
            />
            {!cameraActive && (
              <div className="cip-live-empty-stage">
                <Icon name="camera" size={28} />
                <div style={{ fontWeight: 700, fontSize: 15 }}>
                  Camera Preview Idle — Click Start Camera
                </div>
                <p className="small muted" style={{ maxWidth: 420, margin: 0 }}>
                  Hardware camera never activates automatically. Grant permission cleanly or use the
                  labelled UI Harness buttons to test overlays.
                </p>
                <Button variant="primary" size="md" onClick={() => void handleStartCamera()}>
                  Start Camera Preview
                </Button>
              </div>
            )}

            <LiveOverlayCanvas detections={detections} metrics={metrics} />
          </div>

          <div className="cip-live-action-bar">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {!cameraActive ? (
                <Button variant="primary" size="md" onClick={() => void handleStartCamera()}>
                  Start Camera
                </Button>
              ) : (
                <Button variant="secondary" size="md" onClick={releaseCamera}>
                  Release Camera
                </Button>
              )}
              <Button
                variant="secondary"
                size="md"
                onClick={handleTogglePause}
                disabled={
                  sessionState !== 'running' &&
                  sessionState !== 'paused' &&
                  sessionState !== 'degraded'
                }
              >
                {sessionState === 'paused' ? 'Resume (LIVE-10)' : 'Pause'}
              </Button>
              <Button
                variant="secondary"
                size="md"
                onClick={() => void handleSaveSnapshot()}
                disabled={savingSnapshot || !cameraActive}
              >
                {savingSnapshot ? 'Promoting P15...' : 'Save Snapshot (P15)'}
              </Button>
              <Button variant="danger" size="md" onClick={handleStopSession}>
                Stop Session
              </Button>
            </div>

            <span className="mono small muted">
              Elapsed {formatDuration(elapsedSec)} · Snapshots{' '}
              {sessionRecord.snapshotAssetIds.length}
            </span>
          </div>
        </Card>

        {!focusMode && (
          <Card className="cip-live-rail" style={{ padding: 16 }}>
            <div className="cip-eyebrow">LIVE TELEMETRY (SEPARATE METERS)</div>
            <div className="cip-live-kpi-pair" style={{ marginTop: 10 }}>
              <div className="cip-live-mini-kpi">
                <span className="small muted">Frame Detections</span>
                <strong className="mono">{metrics.currentFrameDetections}</strong>
              </div>
              <div className="cip-live-mini-kpi">
                <span className="small muted">Unique Session Count</span>
                <strong className="mono">{metrics.uniqueSessionCount}</strong>
              </div>
            </div>

            <div className="cip-hairline" style={{ margin: '12px 0' }} />

            <div className="cip-eyebrow">PIPELINE SPEEDS (NEVER CONFLATED)</div>
            <div className="stack" style={{ gap: 8, marginTop: 8, fontSize: 12 }}>
              <div className="cip-pack-readiness-row">
                <span>Camera Preview FPS</span>
                <strong className="mono">
                  {metrics.previewFps !== null ? `${metrics.previewFps.toFixed(1)} FPS` : '—'}
                </strong>
              </div>
              <div className="cip-pack-readiness-row">
                <span>Worker Inference FPS</span>
                <strong className="mono">
                  {metrics.inferenceFps !== null
                    ? `${metrics.inferenceFps.toFixed(1)} FPS`
                    : 'Idle'}
                </strong>
              </div>
              <div className="cip-pack-readiness-row">
                <span>E2E Latency (p50)</span>
                <strong className="mono">
                  {metrics.e2eLatencyP50Ms !== null ? `${metrics.e2eLatencyP50Ms} ms` : '—'}
                </strong>
              </div>
              <div className="cip-pack-readiness-row">
                <span>Queue / Dropped</span>
                <strong className="mono">
                  {metrics.inFlightFrames}/{metrics.queueCapacity} · {metrics.droppedSuperseded}{' '}
                  skipped
                </strong>
              </div>
              {schedulerSnap && (
                <>
                  <div className="cip-pack-readiness-row">
                    <span>Scheduler Mode</span>
                    <StatusPill tone={schedulerSnap.visibilityPaused ? 'warning' : 'info'}>
                      {schedulerSnap.visibilityPaused ? 'PAUSED (HIDDEN)' : schedulerSnap.mode}
                    </StatusPill>
                  </div>
                  <div className="cip-pack-readiness-row">
                    <span>Bitmaps Disposed</span>
                    <strong className="mono">{schedulerSnap.queue.disposedResources}</strong>
                  </div>
                  <div className="cip-pack-readiness-row">
                    <span>Interval Throttled</span>
                    <strong className="mono">{schedulerSnap.queue.droppedIntervalThrottled}</strong>
                  </div>
                </>
              )}
            </div>
          </Card>
        )}
      </div>

      <Card style={{ padding: '14px 16px' }}>
        <SectionHeading
          title="Session Timeline & Events (Click any event to inspect)"
          action={<StatusPill tone="neutral">{timeline.length} Events</StatusPill>}
        />
        {timeline.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            No timeline events yet. Start camera or trigger a UI Harness step above.
          </p>
        ) : (
          <div className="cip-live-timeline-row">
            {timeline.slice(0, 10).map((evt) => (
              <button
                key={evt.id}
                type="button"
                className="cip-live-timeline-chip"
                onClick={() => setSelectedEvent(evt)}
              >
                <span className="mono">{formatDuration(evt.elapsedSec)}</span>
                <span>{evt.title}</span>
              </button>
            ))}
          </div>
        )}
      </Card>

      <LiveEventDrawer
        event={selectedEvent}
        projectId={sessionRecord.projectId ?? selectedProjectId}
        onClose={() => setSelectedEvent(null)}
      />
    </div>
  );
}

/**
 * LIVE-13: Session Completion Summary (`/live/session/$sessionId/summary`).
 */
export function LiveSessionSummaryPage() {
  const { sessionId } = useParams({ from: '/live/session/$sessionId/summary' });
  const record = getLocalLiveSession(sessionId);

  function handleExportJson() {
    if (!record) return;
    const blob = new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `live-session-${record.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="stack" data-testid="live-summary-page">
      <PageHeader
        context="LIVE ANALYSIS · SUMMARY (LIVE-13)"
        title={`Session Summary — ${sessionId}`}
        subtitle="Camera hardware released cleanly. Review provenance, saved P15 snapshots, and export summary JSON."
        actions={
          <>
            {record && (
              <Button variant="primary" size="md" onClick={handleExportJson}>
                Export JSON Summary
              </Button>
            )}
            <Link to="/live" className="cip-btn cip-btn-secondary cip-btn-md">
              Back to Live Studio
            </Link>
          </>
        }
      />

      {!record ? (
        <EmptyState
          title="Session record not found in browser session cache"
          description="Live session records persist in local browser session cache during P47 before P51 PostgreSQL live_sessions migration."
          action={
            <Link to="/live" className="cip-btn cip-btn-primary cip-btn-md">
              Launch New Live Session
            </Link>
          }
        />
      ) : (
        <div className="cip-live-shell-grid">
          <Card style={{ padding: 20 }}>
            <SectionHeading title="Session Metrics & Provenance" />
            <div className="stack" style={{ gap: 10 }}>
              <div className="cip-pack-readiness-row">
                <span>Status</span>
                <StatusPill tone="success">{record.state}</StatusPill>
              </div>
              <div className="cip-pack-readiness-row">
                <span>Elapsed Duration</span>
                <strong className="mono">{formatDuration(record.elapsedSec)}</strong>
              </div>
              <div className="cip-pack-readiness-row">
                <span>Task Pack</span>
                <strong className="mono">{record.taskPackId}@0.1.0</strong>
              </div>
              <div className="cip-pack-readiness-row">
                <span>Unique Count ({record.countingPolicy})</span>
                <strong className="mono">{record.metrics.uniqueSessionCount}</strong>
              </div>
              <div className="cip-pack-readiness-row">
                <span>P15 Promoted Snapshots</span>
                <strong className="mono">{record.snapshotAssetIds.length}</strong>
              </div>
            </div>
          </Card>

          <Card style={{ padding: 20 }}>
            <SectionHeading title="Storage & Evidence Disclosure" />
            <InfoBanner tone="info" title="Ephemeral Stream + Durable Snapshots">
              Continuous stream frames are not silently retained on disk. Only explicit snapshots (
              {record.snapshotAssetIds.length}) enter P15 verified media custody. Full server{' '}
              <code className="cip-inline-code">live_sessions</code> persistence lands in P51.
            </InfoBanner>
            <div style={{ marginTop: 16 }}>
              <Link
                to="/live/sessions/$sessionId"
                params={{ sessionId: record.id }}
                className="cip-btn cip-btn-secondary cip-btn-md"
              >
                Inspect Event Timeline ({record.timeline.length} events)
              </Link>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

/**
 * LIVE-14: Live Session History (`/live/sessions`).
 */
export function LiveSessionsHistoryPage() {
  const [search, setSearch] = useState('');
  const sessions = useMemo(() => {
    const all = loadLocalLiveSessions();
    const q = search.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (s) =>
        s.id.toLowerCase().includes(q) ||
        s.taskPackId.toLowerCase().includes(q) ||
        s.projectName.toLowerCase().includes(q)
    );
  }, [search]);

  return (
    <div className="stack" data-testid="live-history-page">
      <PageHeader
        context="LIVE ANALYSIS · HISTORY (LIVE-14)"
        title="Live Session History"
        subtitle="Inspect completed or in-progress local browser live sessions, timeline events, and P15 snapshots."
        actions={
          <Link to="/live/setup" className="cip-btn cip-btn-primary cip-btn-md">
            New Live Session
          </Link>
        }
      />

      <Card style={{ padding: 20 }}>
        <div style={{ marginBottom: 14, maxWidth: 360 }}>
          <input
            type="search"
            className="cip-input"
            placeholder="Filter sessions by ID, project, or Task Pack..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search live sessions"
          />
        </div>

        {sessions.length === 0 ? (
          <EmptyState
            title="No matching live sessions"
            description="Launch a session in Live Analysis Studio to populate local session history."
          />
        ) : (
          <div className="cip-pub-table-wrap">
            <table className="cip-table">
              <thead>
                <tr>
                  <th>Session ID</th>
                  <th>Project</th>
                  <th>Task Pack</th>
                  <th>Duration</th>
                  <th>Snapshots</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((ses) => (
                  <tr key={ses.id}>
                    <td className="mono">{ses.id}</td>
                    <td>{ses.projectName}</td>
                    <td className="mono">{ses.taskPackId}</td>
                    <td className="mono">{formatDuration(ses.elapsedSec)}</td>
                    <td className="mono">{ses.snapshotAssetIds.length}</td>
                    <td>
                      <Link
                        to="/live/sessions/$sessionId"
                        params={{ sessionId: ses.id }}
                        className="cip-btn cip-btn-secondary cip-btn-sm"
                      >
                        Replay / Audit
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

/**
 * LIVE-15: Session Detail & Timeline Replay (`/live/sessions/$sessionId`).
 */
export function LiveSessionDetailPage() {
  const { sessionId } = useParams({ from: '/live/sessions/$sessionId' });
  const record = getLocalLiveSession(sessionId);
  const [selectedEvent, setSelectedEvent] = useState<LiveTimelineEvent | null>(null);

  return (
    <div className="stack" data-testid="live-session-detail-page">
      <PageHeader
        context="LIVE ANALYSIS · SESSION AUDIT (LIVE-15)"
        title={`Live Session Detail — ${sessionId}`}
        subtitle="Inspect event timeline, coordinate basis, and any P15 snapshots promoted during the session."
        actions={
          <Link to="/live/sessions" className="cip-btn cip-btn-secondary cip-btn-md">
            ← All Sessions
          </Link>
        }
      />

      <InfoBanner tone="info" title="No Retained Video Frames (Privacy & 16 GB Policy)">
        Video stream frames remain ephemeral unless an operator saves an explicit snapshot or clip.
      </InfoBanner>

      {!record ? (
        <EmptyState
          title="Live session not found"
          description="This session ID is not in the current browser session cache."
        />
      ) : (
        <Card style={{ padding: 20 }}>
          <SectionHeading title={`Timeline Events (${record.timeline.length})`} />
          {record.timeline.length === 0 ? (
            <p className="small muted">No events recorded in this session.</p>
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              {record.timeline.map((evt) => (
                <button
                  key={evt.id}
                  type="button"
                  className="cip-pack-readiness-row"
                  style={{ textAlign: 'left', cursor: 'pointer' }}
                  onClick={() => setSelectedEvent(evt)}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{evt.title}</div>
                    <div className="small muted">
                      Elapsed {formatDuration(evt.elapsedSec)} · {evt.detail}
                    </div>
                  </div>
                  <StatusPill tone={evt.isHarnessTest ? 'violet' : 'info'}>
                    {evt.isHarnessTest ? 'UI HARNESS' : evt.kind}
                  </StatusPill>
                </button>
              ))}
            </div>
          )}
        </Card>
      )}

      <LiveEventDrawer
        event={selectedEvent}
        projectId={record?.projectId ?? null}
        onClose={() => setSelectedEvent(null)}
      />
    </div>
  );
}
