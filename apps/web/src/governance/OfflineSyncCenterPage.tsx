import { Link } from '@tanstack/react-router';
import { useCallback, useEffect, useState } from 'react';
import { type PendingUploadRecord, listPendingUploads } from '../camera/pending-upload-store.js';
import { type QueuedOfflineOp, listPendingOps } from '../collaboration/offline-store.js';
import {
  Button,
  Card,
  EmptyState,
  InfoBanner,
  PageHeader,
  SectionHeading,
  StatusPill,
  useNotifications
} from '../components/ui/index.js';
import { stopLiveSession } from '../lib/api.js';
import {
  type CachedLiveSessionSummary,
  type LiveOfflineOp,
  listCachedLiveSessionSummaries,
  listLiveOfflineOps,
  syncPendingLiveOps
} from '../live/liveOfflineStore.js';
import { getStudioErrorMessage, useStudio } from '../studio/StudioContext.js';
import { SettingsSubNav } from './SettingsSubNav.js';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** SET-07 · Offline & Sync Centre (`/settings/sync`). */
export function OfflineSyncCenterPage() {
  const { selectedWorkspaceId, selectedProjectId, selectedProject, browserOffline } = useStudio();
  const { notify } = useNotifications();

  const [collabOps, setCollabOps] = useState<QueuedOfflineOp[]>([]);
  const [liveOps, setLiveOps] = useState<LiveOfflineOp[]>([]);
  const [cachedLive, setCachedLive] = useState<CachedLiveSessionSummary[]>([]);
  const [pendingUploads, setPendingUploads] = useState<PendingUploadRecord[]>([]);
  const [storageEstimate, setStorageEstimate] = useState<{
    usage: number;
    quota: number;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const loadQueues = useCallback(async () => {
    setLoading(true);
    try {
      const [cOps, lOps, lCache, opUploads, devUploads] = await Promise.all([
        selectedWorkspaceId
          ? listPendingOps(selectedWorkspaceId).catch(() => [])
          : Promise.resolve([]),
        selectedWorkspaceId
          ? listLiveOfflineOps(selectedWorkspaceId).catch(() => [])
          : Promise.resolve([]),
        selectedWorkspaceId
          ? listCachedLiveSessionSummaries(selectedWorkspaceId).catch(() => [])
          : Promise.resolve([]),
        selectedProjectId
          ? listPendingUploads(selectedProjectId, false).catch(() => [])
          : Promise.resolve([]),
        selectedProjectId
          ? listPendingUploads(selectedProjectId, true).catch(() => [])
          : Promise.resolve([])
      ]);
      setCollabOps(cOps);
      setLiveOps(lOps);
      setCachedLive(lCache);
      setPendingUploads([...opUploads, ...devUploads]);

      if (
        typeof navigator !== 'undefined' &&
        navigator.storage &&
        typeof navigator.storage.estimate === 'function'
      ) {
        const est = await navigator.storage.estimate().catch(() => null);
        if (
          est &&
          typeof est.usage === 'number' &&
          typeof est.quota === 'number' &&
          est.quota > 0
        ) {
          setStorageEstimate({ usage: est.usage, quota: est.quota });
        }
      }
    } finally {
      setLoading(false);
    }
  }, [selectedProjectId, selectedWorkspaceId]);

  useEffect(() => {
    void loadQueues();
  }, [loadQueues]);

  async function handleSyncLiveOutbox() {
    if (!selectedWorkspaceId) return;
    setSyncing(true);
    try {
      const res = await syncPendingLiveOps(selectedWorkspaceId, async (op) => {
        if (op.op_type === 'session.stop') {
          await stopLiveSession(op.session_id);
        }
      });
      notify({
        title: 'Live outbox sync finished',
        message: `Synced ${res.synced} operation(s); ${res.failed} remaining.`,
        severity: res.failed > 0 ? 'warning' : 'success'
      });
      await loadQueues();
    } catch (err) {
      notify({
        title: 'Live outbox sync failed',
        message: getStudioErrorMessage(err),
        severity: 'danger'
      });
    } finally {
      setSyncing(false);
    }
  }

  const totalPending = collabOps.length + liveOps.length + pendingUploads.length;
  const quotaPct = storageEstimate
    ? Math.min(100, Math.round((storageEstimate.usage / storageEstimate.quota) * 100))
    : 0;

  return (
    <div className="cip-page-stack" data-testid="offline-sync-center-page">
      <PageHeader
        context="GOVERNANCE & SETTINGS (SET-07)"
        title="Offline & sync centre"
        subtitle="Inspect browser IndexedDB outboxes, pending chunked captures, cached live summaries, and local storage quota."
        badges={
          <>
            <StatusPill tone={browserOffline ? 'warning' : 'success'} dot>
              {browserOffline ? 'BROWSER OFFLINE' : 'NETWORK CONNECTED'}
            </StatusPill>
            <StatusPill tone={totalPending > 0 ? 'warning' : 'neutral'}>
              {totalPending} queued item(s)
            </StatusPill>
          </>
        }
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={loading}
              onClick={() => void loadQueues()}
            >
              {loading ? 'Refreshing...' : 'Refresh Queues'}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={syncing || liveOps.length === 0 || browserOffline}
              onClick={() => void handleSyncLiveOutbox()}
            >
              {syncing ? 'Syncing...' : `Sync Live Outbox (${liveOps.length})`}
            </Button>
          </>
        }
      />

      <SettingsSubNav />

      <InfoBanner tone="info" title="PostgreSQL Remains Authoritative">
        Browser IndexedDB holds only pending upload blobs, draft collaboration ops, and
        metadata-only live outbox commands (raw continuous video frames are never cached offline).
        Official approvals, permissions, and SHA-256 verified originals stay authoritative in
        PostgreSQL.
      </InfoBanner>

      <div className="cip-metric-grid">
        <Card padding="compact">
          <div className="small muted">Live session outbox</div>
          <strong className="mono" style={{ fontSize: 24 }}>
            {liveOps.length}
          </strong>
        </Card>
        <Card padding="compact">
          <div className="small muted">Collaboration draft ops</div>
          <strong className="mono" style={{ fontSize: 24 }}>
            {collabOps.length}
          </strong>
        </Card>
        <Card padding="compact">
          <div className="small muted">Pending capture uploads</div>
          <strong className="mono" style={{ fontSize: 24 }}>
            {pendingUploads.length}
          </strong>
        </Card>
        <Card padding="compact">
          <div className="small muted">Cached live summaries</div>
          <strong className="mono" style={{ fontSize: 24 }}>
            {cachedLive.length}
          </strong>
        </Card>
      </div>

      {storageEstimate && (
        <Card>
          <SectionHeading
            title="Browser IndexedDB storage quota"
            action={
              <span className="small mono muted">
                {formatBytes(storageEstimate.usage)} / {formatBytes(storageEstimate.quota)} (
                {quotaPct}
                %)
              </span>
            }
          />
          <div className="cip-sync-quota-bar" aria-hidden="true">
            <div className="cip-sync-quota-fill" style={{ width: `${quotaPct}%` }} />
          </div>
        </Card>
      )}

      <Card>
        <SectionHeading
          title={`Queued offline operations (${liveOps.length + collabOps.length})`}
          action={
            <Link to="/live/sessions" className="cip-btn cip-btn-secondary cip-btn-sm">
              Live sessions →
            </Link>
          }
        />
        {liveOps.length === 0 && collabOps.length === 0 ? (
          <EmptyState
            title="Offline outboxes empty"
            description="No pending live-session stops or collaboration draft operations await synchronization."
          />
        ) : (
          <div className="cip-pub-table-wrap">
            <table className="cip-table">
              <thead>
                <tr>
                  <th>Queue</th>
                  <th>Operation</th>
                  <th>Target</th>
                  <th>Queued At</th>
                </tr>
              </thead>
              <tbody>
                {liveOps.map((op) => (
                  <tr key={op.id}>
                    <td>
                      <StatusPill tone="info">LIVE</StatusPill>
                    </td>
                    <td className="mono">{op.op_type}</td>
                    <td className="mono">{op.session_id}</td>
                    <td className="mono small">{op.created_at}</td>
                  </tr>
                ))}
                {collabOps.map((op) => (
                  <tr key={op.id}>
                    <td>
                      <StatusPill tone="warning">COLLAB</StatusPill>
                    </td>
                    <td className="mono">{op.op.op_type}</td>
                    <td className="mono">
                      {'result_id' in op.op ? op.op.result_id : op.op.annotation_id}
                    </td>
                    <td className="mono small">{op.created_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <SectionHeading
          title={`Pending media transfers (${pendingUploads.length})`}
          action={
            selectedProject && (
              <Link to="/capture" className="cip-btn cip-btn-secondary cip-btn-sm">
                Open Capture Studio →
              </Link>
            )
          }
        />
        {pendingUploads.length === 0 ? (
          <EmptyState
            title="No pending or interrupted media uploads"
            description="Interrupted LAN or browser uploads appear here cleanly and resume automatically via SHA-256 chunk verification."
          />
        ) : (
          <div className="cip-pub-table-wrap">
            <table className="cip-table">
              <thead>
                <tr>
                  <th>Filename</th>
                  <th>Size</th>
                  <th>Status</th>
                  <th>Origin</th>
                </tr>
              </thead>
              <tbody>
                {pendingUploads.map((item) => (
                  <tr key={item.id}>
                    <td className="mono">{item.filename}</td>
                    <td className="mono">{formatBytes(item.byteSize)}</td>
                    <td>
                      <StatusPill tone={item.status === 'interrupted' ? 'warning' : 'info'}>
                        {item.status}
                      </StatusPill>
                    </td>
                    <td>{item.isPairedDevice ? 'Paired Mobile' : 'Workstation'}</td>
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
