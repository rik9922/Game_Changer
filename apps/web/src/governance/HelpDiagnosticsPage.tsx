import { Link } from '@tanstack/react-router';
import { useMemo } from 'react';
import { checkCameraCapabilities } from '../camera/camera-utils.js';
import {
  Card,
  InfoBanner,
  PageHeader,
  SectionHeading,
  StatusPill
} from '../components/ui/index.js';
import { useStudio } from '../studio/StudioContext.js';
import { SettingsSubNav } from './SettingsSubNav.js';

const KEYBOARD_SHORTCUTS = [
  { key: '⌘ K / Ctrl K', scope: 'Global Topbar', action: 'Focus workspace project & asset search' },
  { key: 'F', scope: 'Live Studio', action: 'Toggle Focus Mode (hide side rails)' },
  {
    key: 'Esc',
    scope: 'Modals & Focus Mode',
    action: 'Close active drawer/modal or exit Focus Mode'
  },
  { key: 'B / P / V', scope: 'Annotation Studio', action: 'Switch Box, Polygon, or Select tools' }
];

/** HELP-01 · Help & Diagnostics (`/help`). */
export function HelpDiagnosticsPage() {
  const { readyState, nodeInfo, healthError, browserOffline, offlinePendingCount } = useStudio();
  const camCaps = useMemo(() => checkCameraCapabilities(), []);

  const hasWebSocket = typeof WebSocket !== 'undefined';
  const hasIndexedDb = typeof indexedDB !== 'undefined';
  const workerReady = Boolean(nodeInfo?.capabilities.vision_worker_connected);

  return (
    <div className="cip-page-stack" data-testid="help-diagnostics-page">
      <PageHeader
        context="SUPPORT & RUNTIME CHECKS (HELP-01)"
        title="Help & diagnostics"
        subtitle="Verify browser camera trust, WebSocket streaming, IndexedDB offline support, local worker health, and keyboard shortcuts."
        actions={
          <>
            <Link to="/docs" className="cip-btn cip-btn-secondary cip-btn-md">
              Platform docs →
            </Link>
            <Link to="/live/setup" className="cip-btn cip-btn-primary cip-btn-md">
              Live preflight →
            </Link>
          </>
        }
      />

      <SettingsSubNav />

      <InfoBanner tone="info" title="Zero-Budget Local-First Support">
        Camera Intelligence Platform executes locally on your workstation and LAN without mandatory
        cloud APIs or subscriptions. Use this checklist when troubleshooting HTTPS mobile pairing,
        camera permissions, or worker connectivity.
      </InfoBanner>

      <div className="cip-live-shell-grid">
        <Card>
          <SectionHeading title="Browser runtime & API capability checks" />
          <div className="stack" style={{ gap: 10 }}>
            <div className="cip-pack-readiness-row">
              <span>Secure context (HTTPS / localhost)</span>
              <StatusPill tone={camCaps.isSecureContext ? 'success' : 'warning'}>
                {camCaps.isSecureContext ? 'TRUSTED' : 'UNTRUSTED HTTP'}
              </StatusPill>
            </div>
            <div className="cip-pack-readiness-row">
              <span>MediaDevices getUserMedia()</span>
              <StatusPill tone={camCaps.hasGetUserMedia ? 'success' : 'warning'}>
                {camCaps.hasGetUserMedia ? 'SUPPORTED' : 'UNAVAILABLE'}
              </StatusPill>
            </div>
            <div className="cip-pack-readiness-row">
              <span>MediaRecorder clip capture</span>
              <StatusPill tone={camCaps.hasMediaRecorder ? 'success' : 'neutral'}>
                {camCaps.hasMediaRecorder
                  ? (camCaps.preferredVideoMimeType?.normalizedMimeType ?? 'SUPPORTED')
                  : 'STILL / UPLOAD ONLY'}
              </StatusPill>
            </div>
            <div className="cip-pack-readiness-row">
              <span>WebSocket live telemetry &amp; streaming</span>
              <StatusPill tone={hasWebSocket ? 'success' : 'danger'}>
                {hasWebSocket ? 'AVAILABLE' : 'MISSING'}
              </StatusPill>
            </div>
            <div className="cip-pack-readiness-row">
              <span>IndexedDB offline queue &amp; drafts</span>
              <StatusPill tone={hasIndexedDb ? 'success' : 'warning'}>
                {hasIndexedDb ? 'AVAILABLE' : 'MEMORY FALLBACK'}
              </StatusPill>
            </div>
          </div>
        </Card>

        <Card>
          <SectionHeading
            title="Local node & service endpoints"
            action={
              <Link to="/settings/node" className="cip-btn cip-btn-secondary cip-btn-sm">
                Node ops →
              </Link>
            }
          />
          <div className="stack" style={{ gap: 10 }}>
            <div className="cip-pack-readiness-row">
              <span>
                Control Plane API (<code className="cip-inline-code">/health/ready</code>)
              </span>
              <StatusPill
                tone={
                  healthError ? 'danger' : readyState?.status === 'ready' ? 'success' : 'warning'
                }
              >
                {healthError ? 'OFFLINE' : readyState?.status === 'ready' ? 'READY' : 'CHECKING'}
              </StatusPill>
            </div>
            <div className="cip-pack-readiness-row">
              <span>Python Vision Worker</span>
              <StatusPill tone={workerReady ? 'success' : 'warning'}>
                {workerReady ? 'CONNECTED' : 'IDLE'}
              </StatusPill>
            </div>
            <div className="cip-pack-readiness-row">
              <span>Browser Network &amp; Outbox</span>
              <StatusPill tone={browserOffline || offlinePendingCount > 0 ? 'warning' : 'success'}>
                {browserOffline
                  ? 'OFFLINE'
                  : offlinePendingCount > 0
                    ? `${offlinePendingCount} PENDING`
                    : 'SYNCHRONIZED'}
              </StatusPill>
            </div>
          </div>
        </Card>
      </div>

      <Card>
        <SectionHeading title="Keyboard shortcuts" />
        <div className="cip-shortcut-grid">
          {KEYBOARD_SHORTCUTS.map((sc) => (
            <div key={sc.key} className="cip-pack-readiness-row">
              <div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>{sc.action}</div>
                <div className="small muted">{sc.scope}</div>
              </div>
              <code className="cip-inline-code">{sc.key}</code>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
