import type {
  CalibrationProfile,
  Device,
  FrameSuitabilityAdvisoryResponse,
  LiveFrameHeaderV1Contract,
  TaskPackSummary,
  TaskPackVersion
} from '@camera-intel/api-contracts';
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
import {
  ApiClientError,
  adviseLiveFrame,
  createLiveSession,
  getLiveSession,
  getLiveSessionSummary,
  issueLiveStreamTicket,
  listCalibrationProfiles,
  listLiveSessionEvents,
  listProjectLiveSessions,
  listTaskPackVersions,
  listWorkspaceDevices,
  pauseLiveSession,
  promoteLiveSnapshot,
  resumeLiveSession,
  sendLiveHeartbeat,
  startLiveSession,
  stopLiveSession,
  updateLiveSessionConfig,
  uploadProjectFile
} from '../lib/api.js';

const LIVE_CLIP_MAX_SECONDS = 30;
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
  cacheLiveSessionSummary,
  enqueueLiveOfflineOp,
  syncPendingLiveOps
} from './liveOfflineStore.js';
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
  liveSessionDtoToRecord,
  liveSessionEventDtoToTimeline,
  loadLocalLiveSessions,
  saveLocalLiveSession,
  transitionLiveState
} from './liveSessionMachine.js';
import { LiveStreamClient, mapLiveResultToUiOverlay } from './liveStreamClient.js';

const LIVE_CANDIDATE_PACKS = new Set([
  'baseline-inspection',
  'particle-inspection',
  'manufacturing-surface-inspection',
  'microscopy-materials-morphology',
  'sample-color-stats'
]);

export function buildMicroscopyLiveParameters(input: {
  backgroundPolarity: 'auto' | 'bright_on_dark' | 'dark_on_bright';
  stageMicrometerUmPerPx: string;
  stageMicrometerVerified: boolean;
  stageMicrometerUncertaintyPct: string;
}): Record<string, unknown> {
  const params: Record<string, unknown> = {
    background_polarity: input.backgroundPolarity
  };
  const scale = Number.parseFloat(input.stageMicrometerUmPerPx);
  if (Number.isFinite(scale) && scale > 0) {
    params.stage_micrometer_um_per_px = scale;
    params.stage_micrometer_verified = input.stageMicrometerVerified;
    const unc = Number.parseFloat(input.stageMicrometerUncertaintyPct);
    if (Number.isFinite(unc) && unc >= 2.0) {
      params.stage_micrometer_uncertainty_pct = unc;
    }
  }
  return params;
}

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
    let active = true;
    const local = loadLocalLiveSessions();
    setRecentSessions(local);

    if (selectedWorkspaceId) {
      const flush = () => {
        void syncPendingLiveOps(selectedWorkspaceId, async (op) => {
          if (op.op_type === 'session.stop') {
            await stopLiveSession(op.session_id);
          }
        });
      };
      flush();
      window.addEventListener('online', flush);

      if (selectedProjectId) {
        void listProjectLiveSessions(selectedProjectId)
          .then((remoteList) => {
            if (!active) return;
            const merged = new Map<string, LiveSessionRecord>();
            for (const loc of local) {
              merged.set(loc.id, loc);
            }
            for (const dto of remoteList) {
              const existing = merged.get(dto.id);
              const rec = liveSessionDtoToRecord(
                dto,
                selectedProject?.name,
                existing?.timeline ?? []
              );
              merged.set(dto.id, {
                ...rec,
                snapshotAssetIds: existing?.snapshotAssetIds ?? []
              });
            }
            setRecentSessions(
              Array.from(merged.values()).sort((a, b) =>
                b.createdAtIso.localeCompare(a.createdAtIso)
              )
            );
          })
          .catch(() => undefined);
      }
      return () => {
        active = false;
        window.removeEventListener('online', flush);
      };
    }

    return () => {
      active = false;
    };
  }, [selectedProject?.name, selectedProjectId, selectedWorkspaceId]);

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
      taskPackVersion: defaultPack?.latest_version?.version ?? '0.1.0',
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
              Live WebSocket &amp; Offline Sync Active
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
        <InfoBanner tone="info" title="Python Worker Idle">
          Local camera preview, P15 snapshot capture, and explicitly labelled UI Harness simulations
          work immediately. Start the Python vision worker for continuous live inference.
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
                      {candidate ? 'Live Supported' : 'Batch Only'}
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
                    LAN Live Stream Ready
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
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        {(ses.state === 'running' ||
                          ses.state === 'paused' ||
                          ses.state === 'degraded' ||
                          ses.state === 'reconnecting') && (
                          <Link
                            to="/live/session/$sessionId"
                            params={{ sessionId: ses.id }}
                            className="cip-btn cip-btn-primary cip-btn-sm"
                          >
                            Monitor Live Stream →
                          </Link>
                        )}
                        <Link
                          to="/live/sessions/$sessionId"
                          params={{ sessionId: ses.id }}
                          className="cip-btn cip-btn-secondary cip-btn-sm"
                        >
                          Inspect
                        </Link>
                      </div>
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
  const [packVersions, setPackVersions] = useState<TaskPackVersion[]>([]);
  const [selectedPackVersion, setSelectedPackVersion] = useState('');
  const [microPolarity, setMicroPolarity] = useState<'auto' | 'bright_on_dark' | 'dark_on_bright'>(
    'auto'
  );
  const [microUmPerPx, setMicroUmPerPx] = useState('');
  const [microVerified, setMicroVerified] = useState(false);
  const [microUncertaintyPct, setMicroUncertaintyPct] = useState('2.5');
  const [sourceLabel, setSourceLabel] = useState('Workstation Browser Camera');
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [calibrationId, setCalibrationId] = useState('');
  const [countingPolicy, setCountingPolicy] = useState<CountingPolicy>('stationary_bench');
  const [profiles, setProfiles] = useState<CalibrationProfile[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [launching, setLaunching] = useState(false);

  const camCaps = useMemo(() => checkCameraCapabilities(), []);
  const workerReady = Boolean(nodeInfo?.capabilities.vision_worker_connected);
  const selectedPack = useMemo(() => taskPacks.find((p) => p.id === packId), [packId, taskPacks]);
  const packCandidate = isTaskPackLiveCapable(selectedPack, packId);
  const effectiveLivePackVersion =
    selectedPackVersion || selectedPack?.latest_version?.version || '0.1.0';

  useEffect(() => {
    let active = true;
    const fallbackVer = selectedPack?.latest_version?.version ?? '';
    setSelectedPackVersion(fallbackVer);
    if (!packId) {
      setPackVersions([]);
      return;
    }
    void listTaskPackVersions(packId)
      .then((list) => {
        if (!active) return;
        setPackVersions(list);
        if (list.length > 0 && !list.some((v) => v.version === fallbackVer)) {
          setSelectedPackVersion(list[0]?.version ?? fallbackVer);
        }
      })
      .catch(() => {
        if (!active) return;
        setPackVersions([]);
      });
    return () => {
      active = false;
    };
  }, [packId, selectedPack?.latest_version?.version]);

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

  async function handleLaunchSession() {
    if (launching || !packCandidate) return;
    setLaunching(true);
    try {
      const project = projects.find((p) => p.id === projectId);
      const pack = taskPacks.find((p) => p.id === packId);
      const calProfile = profiles.find((p) => p.id === calibrationId) ?? null;

      let id = makeSessionId();
      let serverBacked = false;
      const targetProjectId = project?.id ?? (projectId || null);

      if (targetProjectId) {
        try {
          const packParams =
            packId === 'microscopy-materials-morphology'
              ? buildMicroscopyLiveParameters({
                  backgroundPolarity: microPolarity,
                  stageMicrometerUmPerPx: microUmPerPx,
                  stageMicrometerVerified: microVerified,
                  stageMicrometerUncertaintyPct: microUncertaintyPct
                })
              : undefined;
          const created = await createLiveSession(targetProjectId, {
            task_pack_id: packId,
            task_pack_version: effectiveLivePackVersion,
            calibration_profile_id: calProfile?.id ?? null,
            source_label: sourceLabel,
            device_id: selectedDeviceId,
            processing_location: 'local_worker_python',
            config: {
              counting_semantics:
                countingPolicy === 'flow_counting' ? 'flow_counting' : 'stationary_bench',
              ...(packParams ? { parameters: packParams } : {})
            }
          });
          id = created.id;
          serverBacked = true;
          await cacheLiveSessionSummary({
            session_id: created.id,
            workspace_id: created.workspace_id,
            project_id: created.project_id,
            session: created,
            cached_at: new Date().toISOString()
          });
        } catch {
          // Offline or unauthenticated fallback uses local UI cache ID
        }
      }

      const record: LiveSessionRecord = {
        id,
        projectId: targetProjectId,
        projectName: project?.name ?? 'Unassigned Workspace Project',
        taskPackId: packId,
        taskPackVersion: effectiveLivePackVersion,
        taskPackName: pack?.display_name ?? packId,
        sourceLabel,
        deviceId: selectedDeviceId,
        serverBacked,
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
    } finally {
      setLaunching(false);
    }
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
                    <option value="manufacturing-surface-inspection">
                      Manufacturing Surface Inspection (VisA Benchmark)
                    </option>
                    <option value="microscopy-materials-morphology">
                      Microscopy &amp; Materials Lab Morphology (Zenodo Benchmark)
                    </option>
                    <option value="baseline-inspection">Baseline Classical Inspection</option>
                    <option value="sample-color-stats">Sample Color Statistics</option>
                  </>
                )}
              </select>
            </label>

            {packVersions.length > 0 && (
              <label className="cip-field">
                <span className="cip-field-label">Task Pack Version</span>
                <select
                  className="cip-select"
                  data-testid="live-pack-version-select"
                  value={effectiveLivePackVersion}
                  onChange={(e) => setSelectedPackVersion(e.target.value)}
                >
                  {packVersions.map((ver) => {
                    const isLatest = ver.version === selectedPack?.latest_version?.version;
                    return (
                      <option key={ver.id} value={ver.version}>
                        v{ver.version}
                        {isLatest ? ' (latest)' : ' (rollback)'}
                      </option>
                    );
                  })}
                </select>
              </label>
            )}

            <label className="cip-field">
              <span className="cip-field-label">Camera Source</span>
              <select
                className="cip-select"
                value={selectedDeviceId ?? 'workstation'}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'workstation') {
                    setSelectedDeviceId(null);
                    setSourceLabel('Workstation Browser Camera');
                  } else {
                    const matched = devices.find((d) => d.id === val);
                    setSelectedDeviceId(val);
                    setSourceLabel(
                      matched ? `Paired Device: ${matched.label}` : 'Paired Mobile Device'
                    );
                  }
                }}
              >
                <option value="workstation">Workstation Browser Camera</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    Paired Device: {d.label} (LAN Live Stream)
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
                {workerReady ? 'CONNECTED' : 'IDLE (UI HARNESS AVAILABLE)'}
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
                <code className="cip-inline-code">manufacturing-surface-inspection</code>,{' '}
                <code className="cip-inline-code">microscopy-materials-morphology</code>,{' '}
                <code className="cip-inline-code">baseline-inspection</code>, or{' '}
                <code className="cip-inline-code">sample-color-stats</code>, or use Batch Analysis.
              </InfoBanner>
            )}
            {packId === 'manufacturing-surface-inspection' && (
              <InfoBanner
                tone="info"
                title="Benchmark-Stage Manufacturing Surface Pack (Not Factory Qualified)"
              >
                <code className="cip-inline-code">manufacturing-surface-inspection</code> is
                benchmarked on Amazon VisA (<code className="cip-inline-code">CC BY 4.0</code>{' '}
                capsules &amp; candle). Capture-quality failures abstain separately as{' '}
                <code className="cip-inline-code">CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT</code> so
                flagged candidates require human review before acceptance.
              </InfoBanner>
            )}
            {packId === 'microscopy-materials-morphology' && (
              <>
                <InfoBanner
                  tone="info"
                  title="Benchmark-Stage Non-Clinical Microscopy Morphology (Not Lab Qualified)"
                >
                  <code className="cip-inline-code">microscopy-materials-morphology</code> is
                  benchmarked on Zenodo SEM (<code className="cip-inline-code">CC BY 4.0</code>) and
                  Optical MAHLI micrographs. Strictly non-clinical materials morphology; metric{' '}
                  <code className="cip-inline-code">calibrated_um</code> output requires{' '}
                  <code className="cip-inline-code">stage_micrometer_verified: true</code>.
                </InfoBanner>
                <div
                  className="cip-grid-2"
                  style={{ gap: 12 }}
                  data-testid="live-microscopy-controls"
                >
                  <label className="cip-field">
                    <span className="cip-field-label">Background Polarity</span>
                    <select
                      className="cip-select"
                      data-testid="live-microscopy-polarity"
                      value={microPolarity}
                      onChange={(e) =>
                        setMicroPolarity(
                          e.target.value as 'auto' | 'bright_on_dark' | 'dark_on_bright'
                        )
                      }
                    >
                      <option value="auto">Auto (border-luminance heuristic)</option>
                      <option value="bright_on_dark">Bright on Dark (SEM / Darkfield)</option>
                      <option value="dark_on_bright">Dark on Bright (Brightfield)</option>
                    </select>
                  </label>
                  <label className="cip-field">
                    <span className="cip-field-label">Stage Micrometer Scale (um/px)</span>
                    <input
                      className="cip-input"
                      data-testid="live-microscopy-scale"
                      type="number"
                      min="0.0001"
                      max="1000"
                      step="any"
                      placeholder="Optional (pixel-only if blank)"
                      value={microUmPerPx}
                      onChange={(e) => setMicroUmPerPx(e.target.value)}
                    />
                  </label>
                  <label className="cip-field">
                    <span className="cip-field-label">Uncertainty Floor (%)</span>
                    <input
                      className="cip-input"
                      data-testid="live-microscopy-uncertainty"
                      type="number"
                      min="2"
                      max="50"
                      step="0.5"
                      value={microUncertaintyPct}
                      onChange={(e) => setMicroUncertaintyPct(e.target.value)}
                    />
                  </label>
                  <label
                    className="cip-field"
                    style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 22 }}
                  >
                    <input
                      type="checkbox"
                      data-testid="live-microscopy-verified"
                      checked={microVerified}
                      onChange={(e) => setMicroVerified(e.target.checked)}
                    />
                    <span className="small">
                      Stage micrometer verified in exact focal plane (unlocks{' '}
                      <code className="cip-inline-code">calibrated_um</code>)
                    </span>
                  </label>
                </div>
              </>
            )}
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <Button
                variant="primary"
                size="lg"
                onClick={() => void handleLaunchSession()}
                disabled={!packCandidate}
                data-testid="live-setup-launch-btn"
              >
                {launching ? 'Creating Live Session...' : 'Create & Enter Live Studio'}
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
  const { nodeInfo, selectedWorkspaceId, selectedProjectId } = useStudio();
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
  const [liveAdvisory, setLiveAdvisory] = useState<FrameSuitabilityAdvisoryResponse | null>(null);
  const [advisingLiveFrame, setAdvisingLiveFrame] = useState(false);
  const [recordingClip, setRecordingClip] = useState(false);
  const [savingClip, setSavingClip] = useState(false);
  const [clipElapsedSec, setClipElapsedSec] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(sessionRecord.elapsedSec);
  const [localCameras, setLocalCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [targetFps, setTargetFps] = useState(5);
  const [simulatedLagMs, setSimulatedLagMs] = useState<0 | 150 | 350>(0);
  const [schedulerSnap, setSchedulerSnap] = useState<SchedulerSnapshot | null>(null);
  const [liveAnalysisRunning, setLiveAnalysisRunning] = useState(false);
  const [eventsConnected, setEventsConnected] = useState(false);
  const [mediaWsConnected, setMediaWsConnected] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const schedulerRef = useRef<CameraFrameScheduler | null>(null);
  const streamClientRef = useRef<LiveStreamClient | null>(null);
  const heartbeatRef = useRef<number | null>(null);
  const ageTimerRef = useRef<number | null>(null);
  const lastResultEpochRef = useRef<number | null>(null);
  const liveAnalysisActiveRef = useRef(false);
  const latestFrameSeqRef = useRef(0);
  const clipRecorderRef = useRef<MediaRecorder | null>(null);
  const clipChunksRef = useRef<Blob[]>([]);
  const clipTimerRef = useRef<number | null>(null);
  const clipUploadEnabledRef = useRef(false);
  const sessionRecordRef = useRef(sessionRecord);
  sessionRecordRef.current = sessionRecord;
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

  const stopLiveStreamTransport = useCallback(() => {
    liveAnalysisActiveRef.current = false;
    setLiveAnalysisRunning(false);
    if (heartbeatRef.current !== null) {
      window.clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
    }
    if (ageTimerRef.current !== null) {
      window.clearInterval(ageTimerRef.current);
      ageTimerRef.current = null;
    }
    if (streamClientRef.current) {
      streamClientRef.current.disconnect();
      streamClientRef.current = null;
    }
    setEventsConnected(false);
    setMediaWsConnected(false);
  }, []);

  const stopClipRecorder = useCallback((uploadClip: boolean) => {
    clipUploadEnabledRef.current = uploadClip;
    if (clipTimerRef.current !== null) {
      window.clearInterval(clipTimerRef.current);
      clipTimerRef.current = null;
    }
    const recorder = clipRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Ignore already-stopped recorder state during teardown
      }
    }
    if (!uploadClip) {
      clipChunksRef.current = [];
    }
    setRecordingClip(false);
    setClipElapsedSec(0);
  }, []);

  // Stop recorder + scheduler + WS + camera hardware reliably on unmount or pagehide
  const releaseCamera = useCallback(() => {
    stopClipRecorder(false);
    stopLiveStreamTransport();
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
  }, [stopClipRecorder, stopLiveStreamTransport]);

  // Flush offline outbox when connectivity returns & hydrate direct-URL server sessions
  useEffect(() => {
    if (!selectedWorkspaceId) return;
    const flush = () => {
      void syncPendingLiveOps(selectedWorkspaceId, async (op) => {
        if (op.op_type === 'session.stop') {
          await stopLiveSession(op.session_id);
        }
      });
    };
    flush();
    window.addEventListener('online', flush);
    return () => {
      window.removeEventListener('online', flush);
    };
  }, [selectedWorkspaceId]);

  useEffect(() => {
    if (getLocalLiveSession(sessionId)) return;
    let active = true;
    void getLiveSession(sessionId)
      .then((remote) => {
        if (!active) return;
        const hydrated = liveSessionDtoToRecord(remote);
        setSessionRecord(hydrated);
        setSessionState(hydrated.state);
        setMetrics(hydrated.metrics);
        saveLocalLiveSession(hydrated);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [sessionId]);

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
          maxWidth: 640,
          maxHeight: 480,
          consumer: async (frame) => {
            try {
              const lag = simulatedLagRef.current;
              if (lag > 0) {
                await new Promise((r) => window.setTimeout(r, lag));
              }
              if (liveAnalysisActiveRef.current && streamClientRef.current && frame.bytes) {
                const rec = sessionRecordRef.current;
                const header: LiveFrameHeaderV1Contract = {
                  schema_version: 'live.frame.v1',
                  session_id: rec.id,
                  stream_id: `wks_${rec.id}`,
                  seq: frame.seq,
                  capture_ts_ms: frame.captureTsMs,
                  monotonic_ms: frame.monotonicMs,
                  device_id: null,
                  camera_label: rec.sourceLabel || 'Workstation Browser Camera',
                  width: frame.width,
                  height: frame.height,
                  rotation_deg: 0,
                  mime_type: 'image/jpeg',
                  task_pack_id: rec.taskPackId,
                  task_pack_version: rec.taskPackVersion ?? '0.1.0',
                  calibration_profile_id: rec.calibrationProfileId
                };
                if (streamClientRef.current.sendFrame(header, frame.bytes)) {
                  latestFrameSeqRef.current = frame.seq;
                }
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

  const connectLiveClient = useCallback(
    async (targetId: string, mode: 'media_and_events' | 'events_only') => {
      stopLiveStreamTransport();
      const ticket = await issueLiveStreamTicket(targetId);
      const client = new LiveStreamClient({
        sessionId: targetId,
        streamToken: ticket.stream_token,
        mode,
        refreshTicket: async () => {
          const next = await issueLiveStreamTicket(targetId);
          return next.stream_token;
        },
        onConnectionChange: (conn) => {
          setEventsConnected(conn.eventsConnected);
          setMediaWsConnected(conn.mediaConnected);
          if (conn.reconnecting) {
            setSessionState('reconnecting');
          }
        },
        onFrameResult: (result, e2eLatencyMs) => {
          lastResultEpochRef.current = Date.now();
          const mapped = mapLiveResultToUiOverlay(result, {
            countingPolicy: sessionRecordRef.current.countingPolicy,
            e2eLatencyMs,
            resultAgeMs: 0
          });
          setDetections(mapped.detections);
          setMetrics((prev) => ({
            ...prev,
            ...mapped.telemetryPatch,
            previewFps: prev.previewFps
          }));
        },
        onSessionState: (nextStatus, payload) => {
          setSessionState(nextStatus as LiveSessionState);
          const reason = typeof payload.reason === 'string' ? payload.reason : nextStatus;
          appendTimelineEvent({
            timestampIso: new Date().toISOString(),
            elapsedSec: elapsedSecRef.current,
            kind: nextStatus === 'cancelled' || nextStatus === 'failed' ? 'alert' : 'lifecycle',
            title: `Session state: ${nextStatus}`,
            detail: `Live control plane transitioned to ${nextStatus} (${reason}).`,
            severity:
              nextStatus === 'cancelled' || nextStatus === 'failed'
                ? 'danger'
                : nextStatus === 'running'
                  ? 'success'
                  : 'info'
          });
        },
        onDeviceRevoked: (reason) => {
          stopLiveStreamTransport();
          setSessionState('cancelled');
          appendTimelineEvent({
            timestampIso: new Date().toISOString(),
            elapsedSec: elapsedSecRef.current,
            kind: 'alert',
            title: 'Paired device revoked — stream terminated',
            detail: `Remote camera access revoked (${reason}).`,
            severity: 'danger'
          });
          notify({
            title: 'Paired device revoked',
            message: `Live stream stopped cleanly (${reason}).`,
            severity: 'warning'
          });
        },
        onSessionExpired: (reason) => {
          stopLiveStreamTransport();
          setSessionState('expired');
          notify({
            title: 'Live session expired',
            message: `Lease expired (${reason}). Start a new session to resume.`,
            severity: 'warning'
          });
        },
        onError: (err) => {
          notify({
            title: 'Live stream transport warning',
            message: err.message,
            severity: 'warning'
          });
        }
      });

      streamClientRef.current = client;
      client.connect();

      ageTimerRef.current = window.setInterval(() => {
        if (lastResultEpochRef.current === null) return;
        const ageMs = Math.max(0, Date.now() - lastResultEpochRef.current);
        setMetrics((prev) => ({ ...prev, resultAgeMs: ageMs }));
      }, 500);

      if (mode === 'media_and_events') {
        liveAnalysisActiveRef.current = true;
        setLiveAnalysisRunning(true);
        heartbeatRef.current = window.setInterval(() => {
          void sendLiveHeartbeat(targetId).catch(() => undefined);
        }, 15_000);
      }
    },
    [appendTimelineEvent, notify, stopLiveStreamTransport]
  );

  async function handleStartLiveAnalysis() {
    const rec = sessionRecordRef.current;
    const targetProjectId = rec.projectId ?? selectedProjectId;
    if (!targetProjectId) {
      notify({
        title: 'Project required for server live streaming',
        message: 'Select a workspace project in Setup before starting worker inference.',
        severity: 'warning'
      });
      return;
    }

    setHarnessLoopRunning(false);
    try {
      let activeSessionId = rec.id;
      if (!rec.serverBacked) {
        const created = await createLiveSession(targetProjectId, {
          task_pack_id: rec.taskPackId,
          task_pack_version: rec.taskPackVersion ?? '0.1.0',
          calibration_profile_id: rec.calibrationProfileId,
          source_label: rec.sourceLabel,
          device_id: rec.deviceId ?? null,
          processing_location: 'local_worker_python',
          config: {
            target_fps: targetFps,
            counting_semantics:
              rec.countingPolicy === 'flow_counting' ? 'flow_counting' : 'stationary_bench'
          }
        });
        activeSessionId = created.id;
        const upgraded: LiveSessionRecord = {
          ...rec,
          id: activeSessionId,
          projectId: targetProjectId,
          serverBacked: true
        };
        setSessionRecord(upgraded);
        saveLocalLiveSession(upgraded);
      }

      await startLiveSession(activeSessionId);
      setSessionState('running');
      lastResultEpochRef.current = null;
      await connectLiveClient(activeSessionId, 'media_and_events');
      appendTimelineEvent({
        timestampIso: new Date().toISOString(),
        elapsedSec: elapsedSecRef.current,
        kind: 'lifecycle',
        title: 'Live worker analysis started',
        detail: `Streaming bounded ${targetFps} FPS frames to local Python vision worker.`,
        severity: 'success'
      });
    } catch (err) {
      stopLiveStreamTransport();
      notify({
        title: 'Unable to start live worker analysis',
        message: getStudioErrorMessage(err),
        severity: 'danger'
      });
    }
  }

  async function handleConnectRemoteMonitor() {
    try {
      setSessionState((prev) => (prev === 'camera_permission_required' ? 'running' : prev));
      lastResultEpochRef.current = null;
      await connectLiveClient(sessionRecord.id, 'events_only');
      appendTimelineEvent({
        timestampIso: new Date().toISOString(),
        elapsedSec: elapsedSecRef.current,
        kind: 'lifecycle',
        title: 'Connected to remote mobile live stream',
        detail: `Subscribed to /events/ws for ${sessionRecord.sourceLabel}.`,
        severity: 'success'
      });
    } catch (err) {
      notify({
        title: 'Unable to connect remote event stream',
        message: getStudioErrorMessage(err),
        severity: 'danger'
      });
    }
  }

  function handleTogglePause() {
    setHarnessLoopRunning(false);
    if (sessionState === 'paused') {
      schedulerRef.current?.resume();
      setSessionState((prev) => transitionLiveState(prev, { type: 'RESUME' }));
      if (sessionRecord.serverBacked) {
        void resumeLiveSession(sessionRecord.id)
          .then(() =>
            liveAnalysisRunning ? issueLiveStreamTicket(sessionRecord.id) : Promise.resolve(null)
          )
          .then((ticket) => {
            if (ticket && streamClientRef.current) {
              streamClientRef.current.reconnectMedia(ticket.stream_token);
              liveAnalysisActiveRef.current = true;
            }
          })
          .catch(() => undefined);
      }
      appendTimelineEvent({
        timestampIso: new Date().toISOString(),
        elapsedSec,
        kind: 'lifecycle',
        title: 'Session resumed',
        detail: 'Scheduler resumed cleanly after pause.',
        severity: 'info'
      });
    } else if (sessionState === 'running' || sessionState === 'degraded') {
      schedulerRef.current?.pause();
      liveAnalysisActiveRef.current = false;
      setSessionState((prev) => transitionLiveState(prev, { type: 'PAUSE' }));
      if (sessionRecord.serverBacked) {
        void pauseLiveSession(sessionRecord.id).catch(() => undefined);
      }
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

      let assetId: string;
      if (sessionRecord.serverBacked) {
        const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
        const commaIdx = dataUrl.indexOf(',');
        const imageBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
        const snapRes = await promoteLiveSnapshot(sessionRecord.id, {
          mime_type: 'image/jpeg',
          image_base64: imageBase64,
          frame_seq: latestFrameSeqRef.current,
          capture_ts_ms: Date.now(),
          result_snapshot: {
            unique_session_count: metrics.uniqueSessionCount,
            active_tracks: metrics.activeTracks,
            detections_count: detections.length
          }
        });
        assetId = snapRes.asset.id;
      } else {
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
        assetId = finalized.asset.id;
      }

      const snapshotEvt: LiveTimelineEvent = {
        id: `evt_snap_${Date.now()}`,
        seq: seqRef.current++,
        timestampIso: new Date().toISOString(),
        elapsedSec,
        kind: 'snapshot',
        title: `P15 Snapshot quarantined & promoted (${assetId})`,
        detail: `Captured ${canvas.width}x${canvas.height} frame into project ${targetProjectId}.`,
        severity: 'success',
        snapshotAssetId: assetId
      };
      setTimeline((prev) => [snapshotEvt, ...prev].slice(0, 60));
      setSessionRecord((prev) => {
        const next: LiveSessionRecord = {
          ...prev,
          snapshotAssetIds: [assetId, ...prev.snapshotAssetIds]
        };
        saveLocalLiveSession(next);
        return next;
      });
      notify({
        title: 'Snapshot promoted to P15 Media Asset',
        message: `Asset ID ${assetId} stored securely.`,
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

  function handleToggleRecordClip() {
    if (recordingClip) {
      stopClipRecorder(true);
      return;
    }
    const targetProjectId = sessionRecord.projectId ?? selectedProjectId;
    if (!targetProjectId) {
      notify({
        title: 'Project required for live clip upload',
        message: 'Select a workspace project in Setup before recording a bounded video clip.',
        severity: 'warning'
      });
      return;
    }
    if (!streamRef.current || !cameraActive) {
      notify({
        title: 'Start camera preview first',
        message: 'Activate the local camera preview before recording a live clip.',
        severity: 'warning'
      });
      return;
    }
    const caps = checkCameraCapabilities();
    if (!caps.hasMediaRecorder || !caps.preferredVideoMimeType) {
      notify({
        title: 'MediaRecorder unavailable',
        message: 'This browser does not expose supported WebM or MP4 clip recording.',
        severity: 'warning'
      });
      return;
    }

    const mimeChoice = caps.preferredVideoMimeType;
    clipChunksRef.current = [];
    clipUploadEnabledRef.current = true;

    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(streamRef.current, { mimeType: mimeChoice.recorderMimeType });
    } catch {
      try {
        recorder = new MediaRecorder(streamRef.current);
      } catch (err) {
        notify({
          title: 'Failed to start clip recorder',
          message: getStudioErrorMessage(err),
          severity: 'danger'
        });
        return;
      }
    }

    clipRecorderRef.current = recorder;
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        clipChunksRef.current.push(ev.data);
      }
    };
    recorder.onerror = () => {
      stopClipRecorder(false);
      notify({
        title: 'Clip recording error',
        message: 'MediaRecorder encountered an error while capturing live video.',
        severity: 'danger'
      });
    };
    recorder.onstop = () => {
      const shouldUpload = clipUploadEnabledRef.current;
      const chunks = [...clipChunksRef.current];
      clipChunksRef.current = [];
      clipRecorderRef.current = null;
      if (!shouldUpload || chunks.length === 0) {
        return;
      }
      const blob = new Blob(chunks, { type: mimeChoice.normalizedMimeType });
      if (blob.size === 0) return;
      const ext = mimeChoice.normalizedMimeType === 'video/mp4' ? 'mp4' : 'webm';
      const clipFile = new File([blob], `live_clip_${sessionId}_${Date.now()}.${ext}`, {
        type: mimeChoice.normalizedMimeType
      });

      setSavingClip(true);
      void uploadProjectFile(targetProjectId, clipFile, { retentionMode: 'standard' })
        .then((finalized) => {
          const assetId = finalized.asset.id;
          const clipEvt: LiveTimelineEvent = {
            id: `evt_clip_${Date.now()}`,
            seq: seqRef.current++,
            timestampIso: new Date().toISOString(),
            elapsedSec: elapsedSecRef.current,
            kind: 'snapshot',
            title: `P15 Live Clip quarantined & saved (${assetId})`,
            detail: `Recorded ${ext.toUpperCase()} clip (${Math.max(1, Math.round(blob.size / 1024))} KiB) into project ${targetProjectId}.`,
            severity: 'success',
            snapshotAssetId: assetId
          };
          setTimeline((prev) => [clipEvt, ...prev].slice(0, 60));
          setSessionRecord((prev) => {
            const next: LiveSessionRecord = {
              ...prev,
              snapshotAssetIds: [assetId, ...prev.snapshotAssetIds]
            };
            saveLocalLiveSession(next);
            return next;
          });
          notify({
            title: 'Live clip uploaded to P15 Media Library',
            message: `Asset ID ${assetId} stored for post-hoc batch review.`,
            severity: 'success'
          });
        })
        .catch((err) => {
          notify({
            title: 'Live clip upload failed',
            message: getStudioErrorMessage(err),
            severity: 'danger'
          });
        })
        .finally(() => {
          setSavingClip(false);
        });
    };

    setClipElapsedSec(0);
    setRecordingClip(true);
    let elapsedTicks = 0;
    clipTimerRef.current = window.setInterval(() => {
      elapsedTicks += 1;
      setClipElapsedSec(elapsedTicks);
      if (elapsedTicks >= LIVE_CLIP_MAX_SECONDS) {
        stopClipRecorder(true);
      }
    }, 1000);
    recorder.start(500);
    appendTimelineEvent({
      timestampIso: new Date().toISOString(),
      elapsedSec: elapsedSecRef.current,
      kind: 'lifecycle',
      title: `Recording optional bounded live clip (max ${LIVE_CLIP_MAX_SECONDS}s)`,
      detail: 'Raw frames remain ephemeral unless saved as an explicit clip or P15 snapshot.',
      severity: 'info'
    });
  }

  async function handleCheckLiveFrameSuitability() {
    const video = videoRef.current;
    const projectId = sessionRecord.projectId ?? selectedProjectId;
    if (!video || !cameraActive || !projectId || typeof document === 'undefined') {
      notify({
        title: 'Live camera frame unavailable',
        message: 'Start the camera and select a project before checking frame suitability.',
        severity: 'warning'
      });
      return;
    }
    const srcW = video.videoWidth || 640;
    const srcH = video.videoHeight || 480;
    const scale = Math.min(1, 640 / Math.max(1, srcW));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(16, Math.round(srcW * scale));
    canvas.height = Math.max(16, Math.round(srcH * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    const commaIdx = dataUrl.indexOf(',');
    const imageBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

    setAdvisingLiveFrame(true);
    try {
      const res = await adviseLiveFrame(projectId, {
        image_base64: imageBase64,
        task_pack_id: sessionRecord.taskPackId
      });
      setLiveAdvisory(res);
    } catch (err) {
      notify({
        title: 'Frame suitability check failed',
        message: getStudioErrorMessage(err),
        severity: 'warning'
      });
    } finally {
      setAdvisingLiveFrame(false);
    }
  }

  function handleStopSession() {
    setHarnessLoopRunning(false);
    releaseCamera();
    if (sessionRecord.serverBacked) {
      void stopLiveSession(sessionRecord.id).catch((err) => {
        if (err instanceof ApiClientError && err.code === 'NETWORK_UNREACHABLE') {
          void enqueueLiveOfflineOp({
            id: `lop_stop_${sessionRecord.id}_${Date.now()}`,
            workspace_id: selectedWorkspaceId ?? 'local_workspace',
            session_id: sessionRecord.id,
            op_type: 'session.stop',
            payload: {}
          });
        }
      });
    }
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
      detail: 'Camera tracks stopped and session summary saved.',
      severity: 'success'
    };
    const nextTimeline = [doneEvent, ...timeline];
    setSessionState(doneState);
    setTimeline(nextTimeline);
    persistSnapshotState(doneState, metrics, nextTimeline);
    void navigate({
      to: '/live/session/$sessionId/summary',
      params: { sessionId: sessionRecord.id }
    });
  }

  const derivedStatus = deriveLiveStatusCode({
    sessionState,
    cameraActive: cameraActive || Boolean(sessionRecord.deviceId && eventsConnected),
    workerConnected: workerConnected || mediaWsConnected || eventsConnected,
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
                  {sessionRecord.taskPackId}@{sessionRecord.taskPackVersion ?? '0.1.0'}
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
              <div className="stack" style={{ gap: 6 }}>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!cameraActive || advisingLiveFrame}
                  onClick={() => void handleCheckLiveFrameSuitability()}
                  data-testid="live-advise-frame-btn"
                >
                  {advisingLiveFrame ? 'Checking Frame...' : 'Check Frame Suitability'}
                </Button>
                {liveAdvisory && (
                  <div
                    className="stack"
                    style={{
                      gap: 4,
                      padding: 8,
                      borderRadius: 'var(--cip-radius-8)',
                      background: 'var(--cip-surface-soft)',
                      border: '1px solid var(--cip-border-default)',
                      fontSize: 11
                    }}
                    data-testid="live-advisor-result"
                  >
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <StatusPill
                        tone={
                          liveAdvisory.capture_quality_verdict === 'pass'
                            ? 'success'
                            : liveAdvisory.capture_quality_verdict === 'warning'
                              ? 'warning'
                              : 'danger'
                        }
                      >
                        {liveAdvisory.capture_quality_verdict.toUpperCase()}
                      </StatusPill>
                      <StatusPill tone="info">Heuristic</StatusPill>
                    </div>
                    <div className="mono muted">
                      Sharp {liveAdvisory.metrics.sharpness_laplacian_var.toFixed(0)} · Lum{' '}
                      {liveAdvisory.metrics.mean_luminance.toFixed(0)} · Vig Δ{' '}
                      {liveAdvisory.metrics.radial_vignette_delta.toFixed(0)} · Glare{' '}
                      {(liveAdvisory.metrics.specular_glare_fraction * 100).toFixed(1)}%
                    </div>
                    {liveAdvisory.recommendations[0] && (
                      <div>
                        Suggest{' '}
                        <strong className="mono">
                          v{liveAdvisory.recommendations[0].recommended_version}
                        </strong>{' '}
                        ({liveAdvisory.recommendations[0].advisory_confidence} conf)
                      </div>
                    )}
                  </div>
                )}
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
                    if (sessionRecord.serverBacked) {
                      void updateLiveSessionConfig(sessionRecord.id, { target_fps: nextFps }).catch(
                        (err) => {
                          notify({
                            title: 'Target FPS rejected by server contract',
                            message: getStudioErrorMessage(err),
                            severity: 'warning'
                          });
                        }
                      );
                    }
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
              Deterministic overlay, delay, and abstention test controls for offline UI
              verification. Events carry explicit{' '}
              <code className="cip-inline-code">UI HARNESS TEST</code> badges.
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
                {sessionRecord.deviceId ? (
                  <>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>
                      {eventsConnected
                        ? `Monitoring Remote Mobile Stream · ${sessionRecord.sourceLabel}`
                        : `Paired Mobile Source Ready · ${sessionRecord.sourceLabel}`}
                    </div>
                    <p className="small muted" style={{ maxWidth: 420, margin: 0 }}>
                      Frames arrive over local LAN WebSocket from the paired mobile companion and
                      render live detections and measurements on this canvas.
                    </p>
                    {!eventsConnected && (
                      <Button
                        variant="primary"
                        size="md"
                        onClick={() => void handleConnectRemoteMonitor()}
                      >
                        Connect Remote Mobile Stream
                      </Button>
                    )}
                  </>
                ) : (
                  <>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>
                      Camera Preview Idle — Click Start Camera
                    </div>
                    <p className="small muted" style={{ maxWidth: 420, margin: 0 }}>
                      Hardware camera never activates automatically. Grant permission cleanly or use
                      the labelled UI Harness buttons to test overlays.
                    </p>
                    <Button variant="primary" size="md" onClick={() => void handleStartCamera()}>
                      Start Camera Preview
                    </Button>
                  </>
                )}
              </div>
            )}

            <LiveOverlayCanvas detections={detections} metrics={metrics} />
          </div>

          <div className="cip-live-action-bar">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {!cameraActive && !sessionRecord.deviceId ? (
                <Button variant="primary" size="md" onClick={() => void handleStartCamera()}>
                  Start Camera
                </Button>
              ) : cameraActive ? (
                <Button variant="secondary" size="md" onClick={releaseCamera}>
                  Release Camera
                </Button>
              ) : null}
              {cameraActive && !liveAnalysisRunning && (
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => void handleStartLiveAnalysis()}
                  data-testid="start-live-analysis-btn"
                >
                  Start Live Analysis
                </Button>
              )}
              {sessionRecord.deviceId && !eventsConnected && (
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => void handleConnectRemoteMonitor()}
                  data-testid="connect-remote-stream-btn"
                >
                  Connect Remote Mobile Stream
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
              <Button
                variant={recordingClip ? 'danger' : 'secondary'}
                size="md"
                onClick={handleToggleRecordClip}
                disabled={!cameraActive || savingClip}
                data-testid="live-record-clip-btn"
              >
                {savingClip
                  ? 'Saving Clip...'
                  : recordingClip
                    ? `Stop Clip (${clipElapsedSec}s / ${LIVE_CLIP_MAX_SECONDS}s)`
                    : 'Record Clip'}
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

            {(typeof metrics.anomalyScore === 'number' ||
              typeof metrics.glareSuppressedFraction === 'number' ||
              typeof metrics.scoringMode === 'string' ||
              typeof metrics.morphologyFeatureCount === 'number' ||
              typeof metrics.segmentationMode === 'string' ||
              metrics.captureQualityVerdict) && (
              <>
                <div className="cip-hairline" style={{ margin: '12px 0' }} />
                <div className="stack" style={{ gap: 6, fontSize: 12 }}>
                  {typeof metrics.anomalyScore === 'number' && (
                    <div className="cip-pack-readiness-row">
                      <span>Surface Anomaly Score</span>
                      <strong className="mono">{metrics.anomalyScore.toFixed(3)}</strong>
                    </div>
                  )}
                  {typeof metrics.glareSuppressedFraction === 'number' && (
                    <div className="cip-pack-readiness-row">
                      <span>Glare Suppressed</span>
                      <strong className="mono">
                        {(metrics.glareSuppressedFraction * 100).toFixed(1)}%
                      </strong>
                    </div>
                  )}
                  {typeof metrics.scoringMode === 'string' && (
                    <div className="cip-pack-readiness-row">
                      <span>Scoring Mode</span>
                      <strong className="mono">{metrics.scoringMode}</strong>
                    </div>
                  )}
                  {typeof metrics.morphologyFeatureCount === 'number' && (
                    <div className="cip-pack-readiness-row">
                      <span>Morphology Features</span>
                      <strong className="mono">{metrics.morphologyFeatureCount}</strong>
                    </div>
                  )}
                  {typeof metrics.morphologyD50Px === 'number' && (
                    <div className="cip-pack-readiness-row">
                      <span>Median Eq. Diameter (D50)</span>
                      <strong className="mono">
                        {typeof metrics.morphologyD50Um === 'number'
                          ? `${metrics.morphologyD50Um.toFixed(2)} um`
                          : `${metrics.morphologyD50Px.toFixed(1)} px`}
                      </strong>
                    </div>
                  )}
                  {typeof metrics.morphologyMeanCircularity === 'number' && (
                    <div className="cip-pack-readiness-row">
                      <span>Mean Circularity</span>
                      <strong className="mono">
                        {metrics.morphologyMeanCircularity.toFixed(3)}
                      </strong>
                    </div>
                  )}
                  {typeof metrics.segmentationMode === 'string' && (
                    <div className="cip-pack-readiness-row">
                      <span>Segmentation Mode</span>
                      <strong className="mono">{metrics.segmentationMode}</strong>
                    </div>
                  )}
                  {typeof metrics.polarityUsed === 'string' && (
                    <div className="cip-pack-readiness-row">
                      <span>Polarity Used</span>
                      <strong className="mono">{metrics.polarityUsed}</strong>
                    </div>
                  )}
                  {typeof metrics.calibrationVerified === 'boolean' && (
                    <div className="cip-pack-readiness-row">
                      <span>Calibration Verified</span>
                      <StatusPill tone={metrics.calibrationVerified ? 'success' : 'neutral'}>
                        {metrics.calibrationVerified ? 'Verified (µm)' : 'Uncalibrated (px)'}
                      </StatusPill>
                    </div>
                  )}
                  {metrics.captureQualityVerdict && (
                    <div className="cip-pack-readiness-row">
                      <span>Capture Quality Verdict</span>
                      <StatusPill
                        tone={metrics.captureQualityVerdict === 'pass' ? 'success' : 'warning'}
                      >
                        {metrics.captureQualityVerdict}
                      </StatusPill>
                    </div>
                  )}
                  {metrics.benchmarkStatus ===
                    'tier1_public_visa_benchmark_not_factory_qualified' && (
                    <div className="cip-pack-readiness-row">
                      <span>Benchmark Scope</span>
                      <StatusPill tone="warning">
                        VisA benchmark ·{' '}
                        {metrics.humanReviewRequired ? 'Human review required' : 'Not qualified'}
                      </StatusPill>
                    </div>
                  )}
                  {metrics.benchmarkStatus ===
                    'tier1_public_zenodo_benchmark_not_lab_qualified' && (
                    <div className="cip-pack-readiness-row">
                      <span>Benchmark Scope</span>
                      <StatusPill tone="info">
                        Zenodo non-clinical benchmark · Not lab qualified
                      </StatusPill>
                    </div>
                  )}
                </div>
              </>
            )}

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
  const [record, setRecord] = useState<LiveSessionRecord | null>(() =>
    getLocalLiveSession(sessionId)
  );
  const [serverSummary, setServerSummary] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.allSettled([getLiveSession(sessionId), getLiveSessionSummary(sessionId)]).then(
      ([sesRes, sumRes]) => {
        if (!active) return;
        const summaryData = sumRes.status === 'fulfilled' ? sumRes.value : null;
        if (summaryData) {
          setServerSummary(summaryData);
        }
        if (sesRes.status === 'fulfilled') {
          setRecord((prev) => {
            const base = liveSessionDtoToRecord(
              sesRes.value,
              prev?.projectName,
              prev?.timeline ?? []
            );
            const mergedCount =
              typeof summaryData?.unique_session_count === 'number'
                ? summaryData.unique_session_count
                : base.metrics.uniqueSessionCount;
            return {
              ...base,
              snapshotAssetIds: prev?.snapshotAssetIds ?? [],
              metrics: {
                ...base.metrics,
                uniqueSessionCount: mergedCount
              }
            };
          });
        }
      }
    );
    return () => {
      active = false;
    };
  }, [sessionId]);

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
          title="Session record not found"
          description="This session ID was not found in the local browser cache or active PostgreSQL live sessions."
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
                <strong className="mono">
                  {record.taskPackId}@{record.taskPackVersion ?? '0.1.0'}
                </strong>
              </div>
              <div className="cip-pack-readiness-row">
                <span>Unique Count ({record.countingPolicy})</span>
                <strong className="mono">
                  {typeof serverSummary?.unique_session_count === 'number'
                    ? serverSummary.unique_session_count
                    : record.metrics.uniqueSessionCount}
                </strong>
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
              {record.snapshotAssetIds.length}) enter P15 verified media custody alongside durable
              PostgreSQL <code className="cip-inline-code">live_sessions</code> summary provenance.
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
  const { selectedProjectId, selectedProject } = useStudio();
  const [search, setSearch] = useState('');
  const [serverSessions, setServerSessions] = useState<LiveSessionRecord[]>([]);

  useEffect(() => {
    if (!selectedProjectId) {
      setServerSessions([]);
      return;
    }
    let active = true;
    void listProjectLiveSessions(selectedProjectId)
      .then((list) => {
        if (!active) return;
        setServerSessions(list.map((dto) => liveSessionDtoToRecord(dto, selectedProject?.name)));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [selectedProject?.name, selectedProjectId]);

  const sessions = useMemo(() => {
    const merged = new Map<string, LiveSessionRecord>();
    for (const loc of loadLocalLiveSessions()) {
      merged.set(loc.id, loc);
    }
    for (const srv of serverSessions) {
      const existing = merged.get(srv.id);
      merged.set(srv.id, {
        ...srv,
        timeline: existing?.timeline ?? srv.timeline,
        snapshotAssetIds: existing?.snapshotAssetIds ?? srv.snapshotAssetIds
      });
    }
    const all = Array.from(merged.values()).sort((a, b) =>
      b.createdAtIso.localeCompare(a.createdAtIso)
    );
    const q = search.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (s) =>
        s.id.toLowerCase().includes(q) ||
        s.taskPackId.toLowerCase().includes(q) ||
        s.projectName.toLowerCase().includes(q)
    );
  }, [search, serverSessions]);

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
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        {(ses.state === 'running' ||
                          ses.state === 'paused' ||
                          ses.state === 'degraded' ||
                          ses.state === 'reconnecting') && (
                          <Link
                            to="/live/session/$sessionId"
                            params={{ sessionId: ses.id }}
                            className="cip-btn cip-btn-primary cip-btn-sm"
                          >
                            Monitor / Resume
                          </Link>
                        )}
                        <Link
                          to="/live/sessions/$sessionId"
                          params={{ sessionId: ses.id }}
                          className="cip-btn cip-btn-secondary cip-btn-sm"
                        >
                          Replay / Audit
                        </Link>
                      </div>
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
  const [record, setRecord] = useState<LiveSessionRecord | null>(() =>
    getLocalLiveSession(sessionId)
  );
  const [selectedEvent, setSelectedEvent] = useState<LiveTimelineEvent | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.allSettled([
      getLiveSession(sessionId),
      listLiveSessionEvents(sessionId, 0, 200)
    ]).then(([sesRes, evtsRes]) => {
      if (!active) return;
      if (sesRes.status !== 'fulfilled') return;
      const dto = sesRes.value;
      const serverTimeline =
        evtsRes.status === 'fulfilled'
          ? evtsRes.value.events
              .map((e) => liveSessionEventDtoToTimeline(e, dto.started_at))
              .reverse()
          : [];
      setRecord((prev) => {
        const mapped = liveSessionDtoToRecord(
          dto,
          prev?.projectName,
          serverTimeline.length > 0 ? serverTimeline : (prev?.timeline ?? [])
        );
        return {
          ...mapped,
          snapshotAssetIds: prev?.snapshotAssetIds ?? []
        };
      });
    });
    return () => {
      active = false;
    };
  }, [sessionId]);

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
