import type { Device, DeviceProjectSummary } from '@camera-intel/api-contracts';
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import { CameraCapturePanel } from '../camera/CameraCapturePanel.js';
import { ApiClientError, exchangePairingToken, getPairedDeviceMe } from '../lib/api.js';

export const PAIRED_DEVICE_STORAGE_KEY = 'ci_paired_device_v1';

interface StoredPairedSession {
  deviceToken: string;
  workspaceId: string;
  projectId: string | null;
}

export interface MobileCompanionViewProps {
  initialPairingToken: string | null;
  onExitCompanion: () => void;
}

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

export function MobileCompanionView({
  initialPairingToken,
  onExitCompanion
}: MobileCompanionViewProps) {
  const labelInputId = useId();
  const projectSelectId = useId();

  const [pairingToken, setPairingToken] = useState<string | null>(initialPairingToken);
  const [deviceLabel, setDeviceLabel] = useState('Mobile Camera');
  const [pairingSubmitting, setPairingSubmitting] = useState(false);

  const [deviceToken, setDeviceToken] = useState<string | null>(
    () => loadStoredSession()?.deviceToken ?? null
  );
  const [deviceInfo, setDeviceInfo] = useState<Device | null>(null);
  const [projects, setProjects] = useState<DeviceProjectSummary[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    () => loadStoredSession()?.projectId ?? null
  );
  const [loadingDevice, setLoadingDevice] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    if (deviceToken && !pairingToken) {
      void loadPairedContext(deviceToken);
    }
  }, [deviceToken, loadPairedContext, pairingToken]);

  async function handleApprovePairing(e: FormEvent) {
    e.preventDefault();
    if (!pairingToken || !deviceLabel.trim()) return;
    setPairingSubmitting(true);
    setError(null);

    try {
      const result = await exchangePairingToken({
        pairing_token: pairingToken,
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

      setPairingToken(null);
      setDeviceToken(result.device_token);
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

  return (
    <div className="container">
      <header className="header">
        <div>
          <h1>Camera Intelligence — Paired Device Capture</h1>
          <p className="subtitle">Local LAN wireless capture & resumable upload companion</p>
        </div>
        <div className="inline-actions">
          <button type="button" className="btn-secondary" onClick={onExitCompanion}>
            Operator Sign-In
          </button>
          {deviceToken && (
            <button type="button" className="btn-secondary" onClick={handleForgetDevice}>
              Disconnect Device
            </button>
          )}
        </div>
      </header>

      {error && (
        <div className="alert error" role="alert" data-testid="companion-error-alert">
          {error}
        </div>
      )}

      {pairingToken ? (
        <section className="card" aria-label="Approve Device Pairing">
          <h2>Approve Wireless Device Pairing</h2>
          <p className="muted small">
            Confirm this device should join the local workspace. Pairing only happens when you
            approve below.
          </p>
          <form className="form" onSubmit={(e) => void handleApprovePairing(e)}>
            <label htmlFor={labelInputId}>
              Device Label
              <input
                id={labelInputId}
                type="text"
                value={deviceLabel}
                onChange={(e) => setDeviceLabel(e.target.value)}
                required
                maxLength={120}
              />
            </label>
            <div className="inline-actions">
              <button type="submit" disabled={pairingSubmitting}>
                {pairingSubmitting ? 'Pairing...' : 'Approve & Pair Device'}
              </button>
              <button type="button" className="btn-secondary" onClick={handleForgetDevice}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      ) : loadingDevice ? (
        <section className="card">
          <p className="muted">Verifying paired device session...</p>
        </section>
      ) : deviceToken && deviceInfo ? (
        <>
          <section className="card" aria-label="Paired Device Status">
            <div className="row-between">
              <div>
                <strong>{deviceInfo.label}</strong>{' '}
                <span className="muted small">({deviceInfo.id})</span>
              </div>
              <span className="pill indicator-live">PAIRED · {deviceInfo.status}</span>
            </div>

            {projects.length === 0 ? (
              <p className="muted small">No active projects found in the paired workspace.</p>
            ) : (
              <div className="camera-select-group" style={{ marginTop: '0.75rem' }}>
                <label htmlFor={projectSelectId}>Target Project</label>
                <select
                  id={projectSelectId}
                  value={selectedProjectId ?? ''}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                >
                  {projects.map((proj) => (
                    <option key={proj.id} value={proj.id}>
                      {proj.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </section>

          {selectedProjectId && (
            <CameraCapturePanel
              projectId={selectedProjectId}
              deviceToken={deviceToken}
              onAssetSaved={() => undefined}
            />
          )}
        </>
      ) : null}
    </div>
  );
}
