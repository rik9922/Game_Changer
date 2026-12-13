import type {
  Device,
  PairingSessionResponse,
  TransferProgressEvent
} from '@camera-intel/api-contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiClientError,
  createPairingSession,
  listWorkspaceDevices,
  revokeWorkspaceDevice
} from '../lib/api.js';
import { buildPairingQrDataUrl } from './qr-code.js';

export interface DevicePairingPanelProps {
  workspaceId: string;
  projectId: string | null;
  canManageDevices: boolean;
  onTransferCompleted?: () => Promise<void> | void;
  onJobEvent?: () => void;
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

function formatEventSummary(evt: TransferProgressEvent): string {
  if (evt.type === 'device.paired') {
    const label = typeof evt.payload.label === 'string' ? evt.payload.label : evt.resource_id;
    return `Paired device "${label}"`;
  }
  if (evt.type === 'device.revoked') {
    const label = typeof evt.payload.label === 'string' ? evt.payload.label : evt.resource_id;
    return `Revoked device "${label}"`;
  }
  if (evt.type === 'upload.initiated') {
    const name =
      typeof evt.payload.original_filename === 'string'
        ? evt.payload.original_filename
        : evt.resource_id;
    return `Upload started: ${name}`;
  }
  if (evt.type === 'upload.chunk_received') {
    const idx = typeof evt.payload.chunk_index === 'number' ? evt.payload.chunk_index + 1 : 1;
    const total = typeof evt.payload.total_chunks === 'number' ? evt.payload.total_chunks : '?';
    return `Received chunk ${idx}/${total} (${evt.resource_id.slice(0, 12)})`;
  }
  if (evt.type === 'upload.completed') {
    const assetId =
      typeof evt.payload.asset_id === 'string' ? evt.payload.asset_id : evt.resource_id;
    return `Upload completed: ${assetId}`;
  }
  if (evt.type === 'job.queued') {
    return `Job queued: ${evt.resource_id.slice(0, 14)}`;
  }
  if (evt.type === 'job.progress') {
    const stage = typeof evt.payload.stage === 'string' ? evt.payload.stage : 'running';
    const pct = typeof evt.payload.percent === 'number' ? `${evt.payload.percent}%` : '';
    return `Job progress (${evt.resource_id.slice(0, 14)}): ${stage} ${pct}`;
  }
  if (evt.type === 'job.completed') {
    return `Job completed: ${evt.resource_id.slice(0, 14)}`;
  }
  if (evt.type === 'job.failed') {
    return `Job failed: ${evt.resource_id.slice(0, 14)}`;
  }
  return `Job cancelled: ${evt.resource_id.slice(0, 14)}`;
}

export function DevicePairingPanel({
  workspaceId,
  projectId,
  canManageDevices,
  onTransferCompleted,
  onJobEvent
}: DevicePairingPanelProps) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pairingSession, setPairingSession] = useState<PairingSessionResponse | null>(null);
  const [generatingQr, setGeneratingQr] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [copiedLink, setCopiedLink] = useState(false);

  const [wsConnected, setWsConnected] = useState(false);
  const [events, setEvents] = useState<TransferProgressEvent[]>([]);
  const lastSeqRef = useRef<number>(0);
  const onTransferCompletedRef = useRef(onTransferCompleted);
  onTransferCompletedRef.current = onTransferCompleted;
  const onJobEventRef = useRef(onJobEvent);
  onJobEventRef.current = onJobEvent;

  const loadDevices = useCallback(async () => {
    setLoadingDevices(true);
    setError(null);
    try {
      const list = await listWorkspaceDevices(workspaceId);
      setDevices(list);
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setLoadingDevices(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    setPairingSession(null);
    setEvents([]);
    lastSeqRef.current = 0;
    void loadDevices();
  }, [loadDevices]);

  // Countdown timer for active pairing session
  useEffect(() => {
    if (!pairingSession) {
      setSecondsLeft(0);
      return;
    }
    const updateRemaining = () => {
      const ms = Date.parse(pairingSession.expires_at) - Date.now();
      setSecondsLeft(Math.max(0, Math.ceil(ms / 1000)));
    };
    updateRemaining();
    const timer = window.setInterval(updateRemaining, 1000);
    return () => window.clearInterval(timer);
  }, [pairingSession]);

  // Workspace live WebSocket with reconnect & after_seq catch-up
  useEffect(() => {
    let closedByUnmount = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (closedByUnmount) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/api/v1/workspaces/${encodeURIComponent(workspaceId)}/events/ws?after_seq=${lastSeqRef.current}`;
      socket = new WebSocket(url);

      socket.onopen = () => {
        if (closedByUnmount) {
          socket?.close();
          return;
        }
        attempt = 0;
        setWsConnected(true);
      };

      socket.onmessage = (msg) => {
        try {
          const evt = JSON.parse(String(msg.data)) as TransferProgressEvent;
          if (evt.sequence > lastSeqRef.current) {
            lastSeqRef.current = evt.sequence;
          }
          setEvents((prev) => [evt, ...prev].slice(0, 10));
          if (evt.type === 'device.paired' || evt.type === 'device.revoked') {
            void loadDevices();
          }
          if (evt.type === 'upload.completed') {
            void onTransferCompletedRef.current?.();
          }
          if (evt.type.startsWith('job.')) {
            onJobEventRef.current?.();
          }
        } catch {
          // Ignore malformed frame
        }
      };

      socket.onclose = () => {
        setWsConnected(false);
        if (!closedByUnmount) {
          const delay = Math.min(10_000, 1000 * 2 ** attempt);
          attempt += 1;
          reconnectTimer = window.setTimeout(connect, delay);
        }
      };
    };

    connect();
    return () => {
      closedByUnmount = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.close();
      }
    };
  }, [loadDevices, workspaceId]);

  const handleGenerateQr = async () => {
    setGeneratingQr(true);
    setError(null);
    setCopiedLink(false);
    try {
      const created = await createPairingSession(workspaceId, {
        project_id: projectId
      });
      setPairingSession(created);
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setGeneratingQr(false);
    }
  };

  const handleCopyUrl = async () => {
    if (!pairingSession) return;
    try {
      await navigator.clipboard.writeText(pairingSession.pairing_url);
      setCopiedLink(true);
    } catch {
      setCopiedLink(false);
    }
  };

  const handleRevokeDevice = async (deviceId: string) => {
    setError(null);
    try {
      await revokeWorkspaceDevice(deviceId);
      await loadDevices();
    } catch (err) {
      setError(getErrorText(err));
    }
  };

  const qrDataUrl = pairingSession ? buildPairingQrDataUrl(pairingSession.pairing_url) : null;

  const activeDevicesCount = devices.filter((d) => d.status === 'active').length;

  return (
    <div className="cip-page-stack" aria-label="Device Pairing and Wireless Transfer">
      <div className="cip-pairing-grid">
        <section className="cip-card cip-card-pad-default" aria-label="Pair Mobile Device">
          <div className="cip-eyebrow">PAIR A MOBILE DEVICE</div>
          <h2 style={{ fontSize: 24, lineHeight: '30px', marginTop: 10 }}>
            Bring your phone into the capture workflow.
          </h2>
          <p className="small muted" style={{ maxWidth: 520, lineHeight: 1.55 }}>
            Scan this one-time pairing code from the Camera Intelligence mobile companion. Both
            devices must be on the same trusted local network.
          </p>

          {error && (
            <div className="alert error" role="alert" style={{ marginTop: 12 }}>
              {error}
            </div>
          )}

          {pairingSession && qrDataUrl ? (
            <div className="pairing-qr-box" data-testid="pairing-qr-box">
              <img src={qrDataUrl} alt="Device pairing QR code" className="qr-image" />
              <div className="pairing-qr-meta">
                <div className="cip-eyebrow">PAIRING URL &amp; TOKEN</div>
                <code className="pairing-url-code" data-testid="pairing-url-text">
                  {pairingSession.pairing_url}
                </code>
                <div>
                  <span
                    className={`pill ${secondsLeft > 0 ? 'indicator-live' : 'indicator-recording'}`}
                  >
                    {secondsLeft > 0
                      ? `EXPIRES IN ${String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:${String(secondsLeft % 60).padStart(2, '0')}`
                      : 'TOKEN EXPIRED'}
                  </span>
                </div>
                <p className="muted small" style={{ margin: '4px 0 0 0' }}>
                  Single-use only. Rejected immediately after first exchange.
                  {typeof window !== 'undefined' &&
                  (window.location.hostname === 'localhost' ||
                    window.location.hostname === '127.0.0.1')
                    ? ' To scan from a phone over Wi-Fi, run with dev:lan and open via your Mac LAN IP.'
                    : ''}
                </p>
                <div className="inline-actions">
                  {canManageDevices && (
                    <button
                      type="button"
                      className="cip-btn cip-btn-primary cip-btn-sm"
                      onClick={() => void handleGenerateQr()}
                      disabled={generatingQr}
                    >
                      {generatingQr ? 'Generating...' : 'Generate new code'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="cip-btn cip-btn-secondary cip-btn-sm"
                    onClick={() => void handleCopyUrl()}
                  >
                    {copiedLink ? 'Copied' : 'Copy Link'}
                  </button>
                  <button
                    type="button"
                    className="cip-btn cip-btn-secondary cip-btn-sm"
                    onClick={() => setPairingSession(null)}
                  >
                    Dismiss QR
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="pairing-actions" style={{ marginTop: 18 }}>
              {canManageDevices ? (
                <button
                  type="button"
                  className="cip-btn cip-btn-primary cip-btn-sm"
                  onClick={() => void handleGenerateQr()}
                  disabled={generatingQr}
                >
                  {generatingQr ? 'Generating QR...' : 'Generate Pairing QR'}
                </button>
              ) : (
                <span className="pill">Read-only role: pairing restricted</span>
              )}
              <span className="muted small">
                Creates a short-lived, single-use token scoped to this workspace.
              </span>
            </div>
          )}
        </section>

        <section className="cip-card cip-card-pad-default" aria-label="Connected Devices">
          <div className="row-between" style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>Connected devices</h2>
            <span className="pill indicator-live">{activeDevicesCount} ONLINE</span>
          </div>

          {loadingDevices ? (
            <p className="muted small">Loading devices...</p>
          ) : devices.length === 0 ? (
            <p className="muted small">
              No mobile or external devices paired to this workspace yet.
            </p>
          ) : (
            <ul className="list">
              {devices.map((device) => (
                <li key={device.id} className="project-item">
                  <div className="row" style={{ gap: 10 }}>
                    <span className="cip-device-monogram">
                      {device.label.slice(0, 1).toUpperCase() || 'D'}
                    </span>
                    <div>
                      <strong>{device.label}</strong>
                      <div className="muted small">
                        {device.platform} · {device.browser.slice(0, 32)}
                      </div>
                    </div>
                  </div>
                  <div className="inline-actions">
                    <span className={`pill ${device.status === 'active' ? 'indicator-live' : ''}`}>
                      {device.status}
                    </span>
                    {canManageDevices && device.status === 'active' && (
                      <button
                        type="button"
                        className="cip-btn cip-btn-secondary cip-btn-sm"
                        onClick={() => void handleRevokeDevice(device.id)}
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="cip-card cip-card-pad-default" aria-label="Recent Wireless Transfers">
        <div className="row-between">
          <div>
            <h2 style={{ margin: 0 }}>Recent transfers</h2>
            <p className="muted small" style={{ margin: '4px 0 0 0' }}>
              Live WebSocket stream of paired device exchanges, chunked uploads, and job events.
            </p>
          </div>
          <span
            className={`pill ${wsConnected ? 'indicator-live' : ''}`}
            data-testid="ws-status-pill"
          >
            {wsConnected ? 'LIVE EVENTS CONNECTED' : 'LIVE EVENTS CONNECTING'}
          </span>
        </div>

        {events.length > 0 && (
          <div
            className="pairing-events-block"
            aria-live="polite"
            data-testid="live-transfer-events"
          >
            <ul className="list">
              {events.map((evt) => (
                <li key={evt.event_id} className="project-item small">
                  <span>{formatEventSummary(evt)}</span>
                  <span className="muted mono">#{evt.sequence}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
