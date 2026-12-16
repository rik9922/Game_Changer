import type { Device, DeviceProjectSummary } from '@camera-intel/api-contracts';
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import { CameraCapturePanel } from '../camera/CameraCapturePanel.js';
import {
  type PendingUploadRecord,
  listPendingUploads,
  removePendingUpload,
  savePendingUpload
} from '../camera/pending-upload-store.js';
import {
  BrandLockup,
  Button,
  Card,
  DarkHighlightCard,
  EmptyState,
  ErrorAlert,
  LoadingState,
  StatusPill,
  TextField
} from '../components/ui/index.js';
import {
  ApiClientError,
  exchangePairingToken,
  getPairedDeviceMe,
  uploadProjectFile
} from '../lib/api.js';
import { MobileLiveStreamPanel } from './MobileLiveStreamPanel.js';

export const PAIRED_DEVICE_STORAGE_KEY = 'ci_paired_device_v1';

interface StoredPairedSession {
  deviceToken: string;
  workspaceId: string;
  projectId: string | null;
}

export interface MobileCompanionViewProps {
  initialPairingToken: string | null;
  onExitCompanion: () => void;
  onSignInOperator?: () => void;
}

export type CompanionTab = 'home' | 'pair' | 'capture' | 'transfers' | 'settings';

function getErrorText(err: unknown): string {
  if (err instanceof ApiClientError) {
    return `${err.message} (${err.code})`;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Unexpected error';
}

function loadStoredSession(): StoredPairedSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(PAIRED_DEVICE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPairedSession>;
    if (typeof parsed.deviceToken === 'string' && typeof parsed.workspaceId === 'string') {
      return {
        deviceToken: parsed.deviceToken,
        workspaceId: parsed.workspaceId,
        projectId: typeof parsed.projectId === 'string' ? parsed.projectId : null
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function extractPairingTokenInput(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  if (trimmed.includes('pair=')) {
    try {
      const url = new URL(trimmed, 'http://localhost');
      return url.searchParams.get('pair')?.trim() ?? trimmed;
    } catch {
      const match = trimmed.match(/pair=([^&\s]+)/);
      return match?.[1] ? decodeURIComponent(match[1]) : trimmed;
    }
  }
  return trimmed;
}

function formatMb(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 23–26 · Mobile Companion (`18:1173`, `18:1230`, `18:1266`, `18:1339`, 390×844 target).
 * Connects mobile capture, QR/token pairing, IndexedDB pending queue and chunked resumable upload.
 */
export function MobileCompanionView({
  initialPairingToken,
  onExitCompanion,
  onSignInOperator
}: MobileCompanionViewProps) {
  const tokenInputId = useId();
  const labelInputId = useId();
  const projectSelectId = useId();

  const [deviceToken, setDeviceToken] = useState<string | null>(
    () => loadStoredSession()?.deviceToken ?? null
  );
  const [pairingCodeInput, setPairingCodeInput] = useState<string>(initialPairingToken ?? '');
  const [deviceLabel, setDeviceLabel] = useState('Mobile Camera');
  const [pairingSubmitting, setPairingSubmitting] = useState(false);

  const [deviceInfo, setDeviceInfo] = useState<Device | null>(null);
  const [projects, setProjects] = useState<DeviceProjectSummary[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    () => loadStoredSession()?.projectId ?? null
  );
  const [loadingDevice, setLoadingDevice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<CompanionTab>(() =>
    initialPairingToken || !loadStoredSession()?.deviceToken ? 'pair' : 'home'
  );
  const [captureMode, setCaptureMode] = useState<'live_stream' | 'still_upload'>('live_stream');
  const [pendingUploads, setPendingUploads] = useState<PendingUploadRecord[]>([]);
  const [transferBusy, setTransferBusy] = useState(false);
  const [lastCompleted, setLastCompleted] = useState<{
    filename: string;
    byteSize: number;
  } | null>(null);

  const refreshPendingQueue = useCallback(async (projectId: string | null) => {
    if (!projectId) {
      setPendingUploads([]);
      return;
    }
    try {
      const list = await listPendingUploads(projectId, true);
      setPendingUploads(list);
    } catch {
      setPendingUploads([]);
    }
  }, []);

  const loadPairedContext = useCallback(
    async (token: string, preferredProjectId?: string | null) => {
      setLoadingDevice(true);
      setError(null);
      try {
        const me = await getPairedDeviceMe(token);
        setDeviceInfo(me.device);
        setProjects(me.projects);
        setSelectedProjectId((prev) => {
          const target = preferredProjectId ?? prev;
          if (target && me.projects.some((p) => p.id === target)) {
            return target;
          }
          return me.projects[0]?.id ?? null;
        });
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 401) {
          window.sessionStorage.removeItem(PAIRED_DEVICE_STORAGE_KEY);
          setDeviceToken(null);
          setDeviceInfo(null);
          setProjects([]);
          setActiveTab('pair');
          setError('This device session was revoked or expired. Scan a new pairing QR code.');
        } else {
          setError(getErrorText(err));
        }
      } finally {
        setLoadingDevice(false);
      }
    },
    []
  );

  useEffect(() => {
    if (deviceToken && !initialPairingToken) {
      void loadPairedContext(deviceToken);
    }
  }, [deviceToken, initialPairingToken, loadPairedContext]);

  useEffect(() => {
    void refreshPendingQueue(selectedProjectId);
  }, [refreshPendingQueue, selectedProjectId]);

  function openTab(tab: CompanionTab) {
    setActiveTab(tab);
    if (tab === 'home' || tab === 'transfers' || tab === 'capture') {
      void refreshPendingQueue(selectedProjectId);
    }
  }

  async function handleApprovePairing(e: FormEvent) {
    e.preventDefault();
    const resolvedToken = extractPairingTokenInput(pairingCodeInput);
    if (!resolvedToken || !deviceLabel.trim()) return;
    setPairingSubmitting(true);
    setError(null);
    setNotice(null);

    try {
      const result = await exchangePairingToken({
        pairing_token: resolvedToken,
        device_label: deviceLabel.trim(),
        platform: navigator.platform || 'browser',
        browser: navigator.userAgent.slice(0, 75) || 'browser',
        capabilities: {
          camera: Boolean(navigator.mediaDevices?.getUserMedia),
          is_secure_context: Boolean(window.isSecureContext)
        }
      });

      const stored: StoredPairedSession = {
        deviceToken: result.device_token,
        workspaceId: result.workspace_id,
        projectId: result.project_id
      };
      window.sessionStorage.setItem(PAIRED_DEVICE_STORAGE_KEY, JSON.stringify(stored));
      window.history.replaceState({}, '', window.location.pathname);

      setPairingCodeInput('');
      setDeviceToken(result.device_token);
      setActiveTab('home');
      setNotice(`Paired "${deviceLabel.trim()}" with local workspace.`);
      await loadPairedContext(result.device_token, result.project_id);
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setPairingSubmitting(false);
    }
  }

  function handleForgetDevice() {
    window.sessionStorage.removeItem(PAIRED_DEVICE_STORAGE_KEY);
    setDeviceToken(null);
    setDeviceInfo(null);
    setProjects([]);
    setSelectedProjectId(null);
    window.history.replaceState({}, '', window.location.pathname);
    onExitCompanion();
  }

  const handleDeviceRevoked = useCallback((reason: string) => {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(PAIRED_DEVICE_STORAGE_KEY);
    }
    setDeviceToken(null);
    setDeviceInfo(null);
    setProjects([]);
    setSelectedProjectId(null);
    setActiveTab('pair');
    setNotice(null);
    setError(
      `This mobile camera session was revoked (${reason}). Pair again with a fresh QR code to continue.`
    );
  }, []);

  async function handleFlushTransfers() {
    if (!selectedProjectId || !deviceToken || pendingUploads.length === 0) return;
    setTransferBusy(true);
    setError(null);
    setNotice(null);
    let completed = 0;

    for (const item of pendingUploads) {
      try {
        await savePendingUpload({
          ...item,
          status: 'uploading',
          updatedAt: new Date().toISOString()
        });
        const file = new File([item.blob], item.filename, { type: item.mimeType });
        await uploadProjectFile(selectedProjectId, file, {
          deviceToken,
          existingUploadId: item.uploadId,
          captureSessionId: item.captureSessionId,
          width: item.width,
          height: item.height,
          durationMs: item.durationMs,
          capturedAt: item.capturedAt,
          retentionMode: item.retentionMode,
          metadata: item.metadata,
          onUploadSessionCreated: async (uploadId) => {
            await savePendingUpload({
              ...item,
              uploadId,
              status: 'uploading',
              updatedAt: new Date().toISOString()
            });
          }
        });
        await removePendingUpload(item.id);
        setLastCompleted({ filename: item.filename, byteSize: item.byteSize });
        completed += 1;
      } catch (err) {
        const msg = getErrorText(err);
        await savePendingUpload({
          ...item,
          status: 'interrupted',
          lastError: msg,
          updatedAt: new Date().toISOString()
        });
        if (err instanceof ApiClientError && err.status === 401) {
          window.sessionStorage.removeItem(PAIRED_DEVICE_STORAGE_KEY);
          setDeviceToken(null);
          setActiveTab('pair');
          setError('Device session revoked during upload. Re-pair device to resume transfers.');
          break;
        }
        setError(msg);
      }
    }

    await refreshPendingQueue(selectedProjectId);
    if (completed > 0) {
      setNotice(`Transferred ${completed} pending file(s) with SHA-256 verification.`);
    }
    setTransferBusy(false);
  }

  const activeProject = projects.find((p) => p.id === selectedProjectId) ?? null;

  return (
    <div className="cip-mobile-backdrop">
      <div className="cip-mobile-shell" data-testid="mobile-companion-shell">
        <header className="cip-mobile-topbar">
          <BrandLockup size={30} />
          <div className="cip-mobile-topbar-sub">
            {activeProject
              ? activeProject.name.toUpperCase()
              : activeTab === 'pair'
                ? 'SECURE DEVICE CONNECTION'
                : 'COMPANION NODE'}
          </div>
        </header>

        <main className="cip-mobile-main">
          {error && (
            <div data-testid="companion-error-alert">
              <ErrorAlert message={error} />
            </div>
          )}
          {notice && <div className="alert success">{notice}</div>}

          {loadingDevice && <LoadingState message="Connecting to paired workspace node..." />}

          {deviceToken && !deviceInfo && !loadingDevice && activeTab !== 'pair' && (
            <Card>
              <div className="stack">
                <strong>Workspace connection unavailable</strong>
                <p className="small muted" style={{ margin: 0 }}>
                  Could not verify this paired device against the local API server.
                </p>
                <div className="inline-actions">
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    onClick={() => void loadPairedContext(deviceToken)}
                  >
                    Retry connection
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={() => openTab('pair')}
                  >
                    Re-pair device
                  </Button>
                </div>
              </div>
            </Card>
          )}

          {/* Screen 24 · Secure pairing (18:1230) */}
          {(activeTab === 'pair' || (!deviceToken && !loadingDevice)) && (
            <div className="cip-page-stack" data-testid="mobile-secure-pairing">
              <div>
                <h1 className="cip-page-title" style={{ fontSize: 22 }}>
                  Pair your workspace
                </h1>
                <p className="small muted" style={{ margin: '6px 0 0 0' }}>
                  Scan the QR code in your desktop workspace or paste the one-time pairing token
                  below.
                </p>
              </div>

              <div className="cip-mobile-qr-frame" aria-label="QR Alignment Frame">
                <div className="cip-mobile-qr-corner tl" />
                <div className="cip-mobile-qr-corner tr" />
                <div className="cip-mobile-qr-line" />
                <div className="cip-mobile-qr-corner bl" />
                <div className="cip-mobile-qr-corner br" />
                <span className="cip-mobile-qr-caption">ALIGN QR CODE WITHIN FRAME</span>
              </div>

              <Card>
                <form className="form" onSubmit={(e) => void handleApprovePairing(e)}>
                  <TextField
                    id={tokenInputId}
                    label="Enter the one-time code"
                    placeholder="7K4P-92LM or paste pairing link"
                    value={pairingCodeInput}
                    onChange={(e) => setPairingCodeInput(e.target.value)}
                    required
                  />
                  <TextField
                    id={labelInputId}
                    label="Device Label"
                    placeholder="e.g. Lab Phone 1"
                    value={deviceLabel}
                    onChange={(e) => setDeviceLabel(e.target.value)}
                    maxLength={120}
                    required
                  />
                  <Button type="submit" variant="primary" size="lg" disabled={pairingSubmitting}>
                    {pairingSubmitting ? 'Connecting device...' : 'Connect device'}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={onSignInOperator ?? onExitCompanion}
                  >
                    Operator Sign-In
                  </Button>
                </form>
              </Card>
            </div>
          )}

          {/* Screen 23 · Companion home (18:1173) */}
          {deviceToken && deviceInfo && activeTab === 'home' && (
            <div className="cip-page-stack" data-testid="mobile-companion-home">
              <div>
                <h1 className="cip-page-title" style={{ fontSize: 22 }}>
                  Your capture companion
                </h1>
                <div style={{ marginTop: 8 }}>
                  <StatusPill tone="success">
                    CONNECTED TO {deviceInfo.label.toUpperCase()}
                  </StatusPill>
                </div>
              </div>

              <DarkHighlightCard>
                <div className="cip-eyebrow" style={{ color: 'var(--cip-brand-300)' }}>
                  ACTIVE PROJECT
                </div>
                <h2 className="cip-h2" style={{ color: '#FFFFFF', margin: '8px 0 4px 0' }}>
                  {activeProject?.name ?? 'No active project'}
                </h2>
                <div
                  className="small mono"
                  style={{ color: 'var(--cip-ink-100)', marginBottom: 10 }}
                >
                  {selectedProjectId ? selectedProjectId.slice(0, 14) : 'Select project'}
                </div>
                <div className="row-between" style={{ gap: 10 }}>
                  <StatusPill tone="forest">READY</StatusPill>
                  {projects.length > 0 && (
                    <select
                      id={projectSelectId}
                      aria-label="Target Project"
                      value={selectedProjectId ?? ''}
                      onChange={(e) => setSelectedProjectId(e.target.value)}
                      style={{ maxWidth: 180 }}
                    >
                      {projects.map((proj) => (
                        <option key={proj.id} value={proj.id}>
                          {proj.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </DarkHighlightCard>

              <div>
                <h2 className="cip-h2" style={{ marginBottom: 10 }}>
                  Quick actions
                </h2>
                <div className="cip-mobile-quick-grid">
                  <button
                    type="button"
                    className="cip-mobile-action-card"
                    onClick={() => openTab('capture')}
                  >
                    <strong>Capture</strong>
                    <span className="small muted">New camera session</span>
                  </button>
                  <button
                    type="button"
                    className="cip-mobile-action-card"
                    onClick={() => openTab('pair')}
                  >
                    <strong>Pair device</strong>
                    <span className="small muted">Connect to a workspace</span>
                  </button>
                  <button
                    type="button"
                    className="cip-mobile-action-card"
                    onClick={() => openTab('transfers')}
                  >
                    <strong>Transfers</strong>
                    <span className="small muted">
                      {pendingUploads.length > 0
                        ? `${pendingUploads.length} queued`
                        : 'Review upload queue'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="cip-mobile-action-card"
                    onClick={() => openTab('settings')}
                  >
                    <strong>Device</strong>
                    <span className="small muted">Session &amp; controls</span>
                  </button>
                </div>
              </div>

              <Card>
                <div className="row-between">
                  <strong>Recent transfer</strong>
                  <StatusPill tone={lastCompleted ? 'success' : 'neutral'}>
                    {lastCompleted ? 'COMPLETE' : 'IDLE'}
                  </StatusPill>
                </div>
                {lastCompleted ? (
                  <p className="small muted" style={{ margin: '8px 0 0 0' }}>
                    {lastCompleted.filename} · {formatMb(lastCompleted.byteSize)} · Checksum
                    verified · Original retained
                  </p>
                ) : (
                  <p className="small muted" style={{ margin: '8px 0 0 0' }}>
                    Captured media transfers directly over local LAN with SHA-256 verification.
                  </p>
                )}
              </Card>
            </div>
          )}

          {/* Screen 25 · Live camera capture (18:1266) */}
          {deviceToken && deviceInfo && activeTab === 'capture' && (
            <div
              className="cip-page-stack cip-mobile-capture-wrap"
              data-testid="mobile-live-capture"
            >
              <div className="row-between">
                <div>
                  <h1 className="cip-page-title" style={{ fontSize: 22 }}>
                    Live capture
                  </h1>
                  <div style={{ marginTop: 6 }}>
                    <StatusPill tone="success">CAMERA READY</StatusPill>
                  </div>
                </div>
                <StatusPill tone="info">{pendingUploads.length} queued</StatusPill>
              </div>

              <div style={{ display: 'flex', gap: 8 }} role="tablist" aria-label="Capture mode">
                <Button
                  type="button"
                  size="sm"
                  variant={captureMode === 'live_stream' ? 'primary' : 'secondary'}
                  onClick={() => setCaptureMode('live_stream')}
                  data-testid="mobile-mode-live-stream"
                >
                  Live Stream (LAN)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={captureMode === 'still_upload' ? 'primary' : 'secondary'}
                  onClick={() => setCaptureMode('still_upload')}
                  data-testid="mobile-mode-still-upload"
                >
                  Still / Clip Upload
                </Button>
              </div>

              {selectedProjectId ? (
                captureMode === 'live_stream' ? (
                  <MobileLiveStreamPanel
                    workspaceId={deviceInfo.workspace_id}
                    projectId={selectedProjectId}
                    deviceId={deviceInfo.id}
                    deviceLabel={deviceInfo.label}
                    deviceToken={deviceToken}
                    onDeviceRevoked={handleDeviceRevoked}
                    onSnapshotSaved={(assetId) => {
                      setNotice(`Snapshot promoted as Media Asset ${assetId.slice(0, 10)}.`);
                      void refreshPendingQueue(selectedProjectId);
                    }}
                  />
                ) : (
                  <CameraCapturePanel
                    projectId={selectedProjectId}
                    deviceToken={deviceToken}
                    onAssetSaved={() => {
                      void refreshPendingQueue(selectedProjectId);
                    }}
                  />
                )
              ) : (
                <EmptyState
                  title="Select target project"
                  description="Choose a project on the Home tab before capturing media."
                />
              )}
            </div>
          )}

          {/* Screen 26 · Transfer review (18:1339) */}
          {deviceToken && deviceInfo && activeTab === 'transfers' && (
            <div className="cip-page-stack" data-testid="mobile-transfer-review">
              <div>
                <h1 className="cip-page-title" style={{ fontSize: 22 }}>
                  Review &amp; transfer
                </h1>
                <div style={{ marginTop: 8 }}>
                  <StatusPill tone="success">WI-FI LOCAL TRANSFER</StatusPill>
                </div>
              </div>

              <div>
                <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>
                  Send to project
                </div>
                <Card padding="compact">
                  <div className="row-between">
                    <div>
                      <strong>{activeProject?.name ?? 'No project selected'}</strong>
                      <div className="small muted mono">
                        {selectedProjectId ? selectedProjectId.slice(0, 12) : '—'} ·{' '}
                        {deviceInfo.label}
                      </div>
                    </div>
                  </div>
                </Card>
              </div>

              <div>
                <div className="small" style={{ fontWeight: 600, marginBottom: 8 }}>
                  Pending media · {pendingUploads.length} item(s)
                </div>
                {pendingUploads.length === 0 ? (
                  <Card>
                    <p className="small muted" style={{ margin: 0 }}>
                      No interrupted or pending transfers queued offline in IndexedDB.
                    </p>
                  </Card>
                ) : (
                  <div className="stack">
                    {pendingUploads.map((item) => (
                      <Card key={item.id} padding="compact">
                        <div className="row-between">
                          <div style={{ minWidth: 0 }}>
                            <strong className="small">{item.filename}</strong>
                            <div className="small muted">{formatMb(item.byteSize)}</div>
                          </div>
                          <StatusPill tone={item.status === 'interrupted' ? 'warning' : 'success'}>
                            {item.status === 'interrupted' ? 'CHECK' : 'READY'}
                          </StatusPill>
                        </div>
                      </Card>
                    ))}
                  </div>
                )}
              </div>

              <div className="cip-mobile-info-card">
                <strong>Originals are preserved</strong>
                <div className="small" style={{ opacity: 0.9, marginTop: 4 }}>
                  Checksums verify each transferred file before cleanup from the local queue.
                </div>
              </div>

              <Button
                variant="primary"
                size="lg"
                disabled={transferBusy || pendingUploads.length === 0 || !selectedProjectId}
                onClick={() => void handleFlushTransfers()}
              >
                {transferBusy ? 'Transferring...' : 'Start secure transfer'}
              </Button>
            </div>
          )}

          {/* Settings view */}
          {deviceToken && deviceInfo && activeTab === 'settings' && (
            <div className="cip-page-stack" data-testid="mobile-companion-settings">
              <h1 className="cip-page-title" style={{ fontSize: 22 }}>
                Companion settings
              </h1>
              <Card>
                <div className="stack">
                  <div className="row-between small">
                    <span className="muted">Device label</span>
                    <strong>{deviceInfo.label}</strong>
                  </div>
                  <div className="row-between small">
                    <span className="muted">Device ID</span>
                    <code className="mono">{deviceInfo.id.slice(0, 14)}</code>
                  </div>
                  <div className="row-between small">
                    <span className="muted">Pairing status</span>
                    <StatusPill tone="success">{deviceInfo.status}</StatusPill>
                  </div>
                </div>
              </Card>
              <Button variant="secondary" size="md" onClick={() => openTab('pair')}>
                Pair with new code
              </Button>
              <Button variant="secondary" size="md" onClick={onSignInOperator ?? onExitCompanion}>
                Operator Sign-In
              </Button>
              <Button variant="danger" size="md" onClick={handleForgetDevice}>
                Disconnect Device
              </Button>
            </div>
          )}
        </main>

        <nav className="cip-mobile-tabbar" aria-label="Mobile Companion Navigation">
          <button
            type="button"
            className={`cip-mobile-tab ${activeTab === 'home' ? 'active' : ''}`.trim()}
            onClick={() => openTab(deviceToken ? 'home' : 'pair')}
            disabled={!deviceToken}
          >
            Home
          </button>
          <button
            type="button"
            className={`cip-mobile-tab ${activeTab === 'capture' ? 'active' : ''}`.trim()}
            onClick={() => openTab('capture')}
            disabled={!deviceToken}
          >
            Capture
          </button>
          <button
            type="button"
            className={`cip-mobile-tab ${activeTab === 'transfers' ? 'active' : ''}`.trim()}
            onClick={() => openTab('transfers')}
            disabled={!deviceToken}
          >
            Transfers
          </button>
          <button
            type="button"
            className={`cip-mobile-tab ${activeTab === 'settings' || activeTab === 'pair' ? 'active' : ''}`.trim()}
            onClick={() => openTab(deviceToken ? 'settings' : 'pair')}
          >
            {deviceToken ? 'Settings' : 'Pair'}
          </button>
        </nav>
      </div>
    </div>
  );
}
