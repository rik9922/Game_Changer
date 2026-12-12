import type {
  DeletionCheckResponse,
  MediaAsset,
  MediaDerivative,
  MediaVerificationJob,
  MediaVerifyResponse,
  QualityAssessment,
  RestorationRun,
  RetentionEvent,
  RetentionHold,
  RetentionMode
} from '@camera-intel/api-contracts';
import { Link, useParams } from '@tanstack/react-router';
import { useCallback, useEffect, useState } from 'react';
import { VisualCanvasViewer } from '../components/VisualCanvasViewer.js';
import {
  Button,
  Card,
  EmptyState,
  ErrorAlert,
  LoadingState,
  PageHeader,
  SectionHeading,
  StatusPill,
  type StatusTone
} from '../components/ui/index.js';
import {
  cancelAssetDerivative,
  checkAssetDeletion,
  createAssetHold,
  generateAssetDerivative,
  listAssetDerivatives,
  listAssetHolds,
  listAssetQualityAssessments,
  listAssetRestorationRuns,
  listAssetRetentionEvents,
  listAssetVerificationJobs,
  listProjectAssets,
  releaseAssetHold,
  restoreMediaAsset,
  retryAssetDerivative,
  safeDeleteAsset,
  updateAssetRetention,
  verifyAssetIntegrity,
  verifyAssetStructure
} from '../lib/api.js';
import { getStudioErrorMessage, useStudio } from '../studio/StudioContext.js';

function verificationTone(status: MediaAsset['verification_status']): {
  label: string;
  tone: StatusTone;
} {
  if (status === 'verified') return { label: 'VERIFIED', tone: 'success' };
  if (status === 'pending_verification') return { label: 'VERIFYING STRUCTURE', tone: 'info' };
  if (status === 'verification_failed') return { label: 'VERIFICATION FAILED', tone: 'danger' };
  return { label: 'LEGACY UNVERIFIED', tone: 'warning' };
}

/** 07 · App / Asset detail & integrity (Figma node 15:248). */
export function AssetDetailPage() {
  const { projectId, assetId } = useParams({ strict: false }) as {
    projectId?: string;
    assetId?: string;
  };
  const {
    selectedWorkspace,
    projects,
    assets: studioAssets,
    selectedProjectId,
    setSelectedProjectId,
    refreshAssets
  } = useStudio();

  const project = projects.find((p) => p.id === projectId) ?? null;

  useEffect(() => {
    if (project && selectedProjectId !== project.id) {
      setSelectedProjectId(project.id);
    }
  }, [project, selectedProjectId, setSelectedProjectId]);

  const [fallbackAsset, setFallbackAsset] = useState<MediaAsset | null>(null);
  const [loadingAsset, setLoadingAsset] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [integrityCheck, setIntegrityCheck] = useState<MediaVerifyResponse | null>(null);
  const [verificationJobs, setVerificationJobs] = useState<MediaVerificationJob[]>([]);
  const [derivatives, setDerivatives] = useState<MediaDerivative[]>([]);
  const [assessments, setAssessments] = useState<QualityAssessment[]>([]);
  const [restorations, setRestorations] = useState<RestorationRun[]>([]);
  const [holds, setHolds] = useState<RetentionHold[]>([]);
  const [retentionEvents, setRetentionEvents] = useState<RetentionEvent[]>([]);
  const [deletionCheck, setDeletionCheck] = useState<DeletionCheckResponse | null>(null);

  const [holdReason, setHoldReason] = useState('');
  const [deleteReason, setDeleteReason] = useState('');

  const asset = studioAssets.find((a) => a.id === assetId) ?? fallbackAsset;
  const canWrite = selectedWorkspace?.role !== 'viewer';
  const canAdmin = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';

  const loadAssetDetails = useCallback(async () => {
    if (!projectId || !assetId) return;
    setLoadingAsset(true);
    setError(null);
    try {
      const allAssets = await listProjectAssets(projectId, true);
      const found = allAssets.find((a) => a.id === assetId) ?? null;
      setFallbackAsset(found);
      if (!found) return;

      const [vJobs, drvList, holdList, evtList, qaList, rrList] = await Promise.all([
        listAssetVerificationJobs(assetId).catch(() => [] as MediaVerificationJob[]),
        listAssetDerivatives(assetId).catch(() => [] as MediaDerivative[]),
        listAssetHolds(assetId).catch(() => [] as RetentionHold[]),
        listAssetRetentionEvents(assetId).catch(() => [] as RetentionEvent[]),
        found.verification_status === 'verified'
          ? listAssetQualityAssessments(assetId).catch(() => [] as QualityAssessment[])
          : Promise.resolve([] as QualityAssessment[]),
        found.verification_status === 'verified'
          ? listAssetRestorationRuns(assetId).catch(() => [] as RestorationRun[])
          : Promise.resolve([] as RestorationRun[])
      ]);
      setVerificationJobs(vJobs);
      setDerivatives(drvList);
      setHolds(holdList);
      setRetentionEvents(evtList);
      setAssessments(qaList);
      setRestorations(rrList);
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setLoadingAsset(false);
    }
  }, [assetId, projectId]);

  useEffect(() => {
    setIntegrityCheck(null);
    setDeletionCheck(null);
    void loadAssetDetails();
  }, [loadAssetDetails]);

  if (!projectId || !assetId) {
    return (
      <EmptyState title="Missing asset route" description="Select an asset from Media library." />
    );
  }

  if (loadingAsset && !asset) {
    return <LoadingState message="Loading asset evidence record and provenance..." />;
  }

  if (!asset) {
    return (
      <EmptyState
        title="Media asset not found"
        description="The requested asset does not exist in this project or has been permanently purged."
        action={
          <Link
            to="/projects/$projectId/media"
            params={{ projectId }}
            className="cip-btn cip-btn-primary cip-btn-md"
          >
            Back to Media library
          </Link>
        }
      />
    );
  }

  const verified = asset.verification_status === 'verified';
  const vBadge = verificationTone(asset.verification_status);

  async function handleQueueVerification() {
    if (!asset) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await verifyAssetStructure(asset.id);
      setFallbackAsset(res.asset);
      setNotice(`Structural verification job ${res.job.id} (${res.job.state}).`);
      await loadAssetDetails();
      if (projectId) await refreshAssets(projectId);
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifySha256() {
    if (!asset) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await verifyAssetIntegrity(asset.id);
      setIntegrityCheck(res);
      setNotice(
        res.valid
          ? `SHA-256 verified against stored original (${res.byte_size} bytes).`
          : 'SHA-256 mismatch detected against stored bytes!'
      );
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateDerivative(kind: 'thumbnail' | 'preview') {
    if (!asset) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const drv = await generateAssetDerivative(asset.id, { derivative_kind: kind });
      setNotice(`Derivative ${drv.derivative_kind} (${drv.id}) status: ${drv.status}.`);
      await loadAssetDetails();
      if (projectId) await refreshAssets(projectId);
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDerivativeAction(derivativeId: string, action: 'retry' | 'cancel') {
    if (!asset) return;
    setBusy(true);
    setError(null);
    try {
      if (action === 'retry') {
        await retryAssetDerivative(asset.id, derivativeId);
      } else {
        await cancelAssetDerivative(asset.id, derivativeId);
      }
      await loadAssetDetails();
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRetentionChange(nextMode: RetentionMode) {
    if (!asset) return;
    setBusy(true);
    setError(null);
    try {
      await updateAssetRetention(asset.id, { retention_mode: nextMode });
      setNotice(`Retention mode updated to '${nextMode}'.`);
      await loadAssetDetails();
      if (projectId) await refreshAssets(projectId);
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateHold() {
    if (!asset || !holdReason.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await createAssetHold(asset.id, {
        hold_kind: 'manual',
        reason: holdReason.trim()
      });
      setHoldReason('');
      await loadAssetDetails();
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleReleaseHold(holdId: string) {
    if (!asset) return;
    setBusy(true);
    setError(null);
    try {
      await releaseAssetHold(asset.id, holdId, {
        release_reason: 'Released via Asset detail inspector'
      });
      await loadAssetDetails();
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeletionPreflight() {
    if (!asset) return;
    setBusy(true);
    setError(null);
    try {
      const res = await checkAssetDeletion(asset.id);
      setDeletionCheck(res);
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSoftDelete() {
    if (!asset) return;
    setBusy(true);
    setError(null);
    try {
      await safeDeleteAsset(asset.id, { reason: deleteReason.trim() || 'Soft deleted by user' });
      setDeleteReason('');
      setNotice('Asset moved to soft-deleted tombstone state.');
      await loadAssetDetails();
      if (projectId) await refreshAssets(projectId);
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRestore() {
    if (!asset) return;
    setBusy(true);
    setError(null);
    try {
      await restoreMediaAsset(asset.id, 'Restored from Asset detail view');
      setNotice('Asset restored from soft-deleted state.');
      await loadAssetDetails();
      if (projectId) await refreshAssets(projectId);
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="cip-page-stack" data-testid="asset-detail-page">
      <PageHeader
        context={selectedWorkspace?.name ?? 'WORKSPACE'}
        title="Asset detail"
        subtitle={`${asset.id.slice(0, 14)} · ${asset.original_filename} · Original source · Project: ${project?.name ?? projectId}`}
        badges={
          <>
            <StatusPill tone={vBadge.tone}>{vBadge.label}</StatusPill>
            <StatusPill
              tone={asset.state === 'purged' || asset.soft_deleted_at ? 'danger' : 'success'}
            >
              {asset.soft_deleted_at
                ? 'SOFT DELETED'
                : asset.state === 'purged'
                  ? 'PURGED'
                  : 'ORIGINAL PRESERVED'}
            </StatusPill>
          </>
        }
        actions={
          <>
            <Link
              to="/projects/$projectId/media"
              params={{ projectId }}
              className="cip-btn cip-btn-secondary cip-btn-md"
            >
              ← Media library
            </Link>
            {verified && (
              <Link
                to="/projects/$projectId/media/$assetId/quality"
                params={{ projectId, assetId: asset.id }}
                className="cip-btn cip-btn-secondary cip-btn-md"
              >
                Quality &amp; restoration
              </Link>
            )}
            {canWrite && !verified && (
              <Button
                variant="primary"
                size="md"
                onClick={() => void handleQueueVerification()}
                disabled={busy}
              >
                Verify source
              </Button>
            )}
            {verified && asset.state !== 'purged' && (
              <Button
                variant="primary"
                size="md"
                onClick={() => void handleVerifySha256()}
                disabled={busy}
              >
                Verify SHA-256
              </Button>
            )}
          </>
        }
      />

      {error && <ErrorAlert message={error} />}
      {notice && <div className="alert success">{notice}</div>}

      <div className="cip-asset-detail-grid">
        <Card>
          {!verified || asset.state === 'purged' ? (
            <div
              className="cip-restricted-evidence-box"
              data-testid="asset-content-restricted-gate"
            >
              <StatusPill tone="warning">
                {asset.state === 'purged'
                  ? 'ORIGINAL BYTES PURGED'
                  : 'CONTENT ACCESS RESTRICTED (409 GATE)'}
              </StatusPill>
              <h2 className="section-title" style={{ marginTop: 12 }}>
                {asset.state === 'purged'
                  ? 'Original bytes have been purged'
                  : 'Structural verification required before viewing'}
              </h2>
              <p className="small muted" style={{ maxWidth: 460 }}>
                {asset.state === 'purged'
                  ? 'Audit tombstone and retention provenance remain preserved.'
                  : 'Unprobed or failed-verification media remains preserved in evidence storage. Viewing, analysis jobs, and derivative creation unlock only after server-side structural probing succeeds.'}
              </p>
              {canWrite && asset.state !== 'purged' && (
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => void handleQueueVerification()}
                  disabled={busy}
                >
                  Queue structural verification
                </Button>
              )}
            </div>
          ) : asset.asset_kind === 'video' ? (
            <div className="stack">
              <SectionHeading title="Verified source video" />
              <video
                controls
                preload="metadata"
                src={`/api/v1/assets/${encodeURIComponent(asset.id)}/content`}
                style={{ width: '100%', maxHeight: 460, borderRadius: 10, background: '#1E2A25' }}
              >
                <track kind="captions" />
              </video>
            </div>
          ) : (
            <VisualCanvasViewer
              title={`Verified original · ${asset.original_filename}`}
              imageUrl={`/api/v1/assets/${encodeURIComponent(asset.id)}/content`}
              footerNote="Serving immutable original bytes from verified local storage."
            />
          )}
        </Card>

        <Card>
          <SectionHeading
            title="Source integrity"
            action={<StatusPill tone={vBadge.tone}>{vBadge.label}</StatusPill>}
          />

          <div className="stack" style={{ gap: 10 }}>
            <div className="row-between">
              <span className="small muted">Magic bytes / MIME</span>
              <span className="small">{verified ? asset.mime_type : 'Not yet probed'}</span>
            </div>
            <div className="row-between">
              <span className="small muted">SHA-256</span>
              <code className="small mono" title={asset.sha256}>
                Stored · {asset.sha256.slice(0, 12)}…
              </code>
            </div>
            <div className="row-between">
              <span className="small muted">Structural probe</span>
              <span className="small">
                {asset.verified_probed_at
                  ? new Date(asset.verified_probed_at).toLocaleString()
                  : 'Pending verification'}
              </span>
            </div>
            <div className="row-between">
              <span className="small muted">Dimensions</span>
              <span className="small mono">
                {asset.width && asset.height ? `${asset.width} × ${asset.height} px` : 'Unprobed'}
              </span>
            </div>
          </div>

          {integrityCheck && (
            <div
              className={integrityCheck.valid ? 'alert success' : 'alert error'}
              style={{ marginTop: 12 }}
              data-testid="asset-detail-integrity-result"
            >
              <strong>{integrityCheck.valid ? 'SHA-256 MATCH' : 'SHA-256 MISMATCH'}</strong> ·{' '}
              <code>{integrityCheck.computed_sha256.slice(0, 14)}…</code> (
              {integrityCheck.byte_size} B)
            </div>
          )}

          {asset.verification_error_code && (
            <ErrorAlert
              title={`Verification error (${asset.verification_error_code})`}
              message={asset.verification_error_message ?? 'Structural check failed.'}
            />
          )}

          <div className="cip-hairline" style={{ margin: '16px 0' }} />

          <h3 className="small" style={{ margin: '0 0 6px 0' }}>
            {verified ? 'Evidence unlocked & protected' : 'Content access is restricted'}
          </h3>
          <p className="small muted" style={{ margin: '0 0 14px 0' }}>
            {verified
              ? 'This asset passed structural validation. Controlled restoration creates versioned derivatives without touching original bytes.'
              : 'View, analysis, and derivative creation unlock only after structural verification succeeds.'}
          </p>

          <div className="stack">
            {canWrite && !verified && asset.state !== 'purged' && (
              <Button
                variant="secondary"
                size="md"
                onClick={() => void handleQueueVerification()}
                disabled={busy}
              >
                Queue structural verification
              </Button>
            )}
            {verified && asset.state !== 'purged' && (
              <Button
                variant="secondary"
                size="md"
                onClick={() => void handleVerifySha256()}
                disabled={busy}
              >
                Verify SHA-256 Integrity
              </Button>
            )}
          </div>
        </Card>
      </div>

      <div className="cip-detail-two-col">
        <Card>
          <SectionHeading title="Capture metadata & retention governance" />
          <div className="stack">
            <div className="row-between">
              <span className="small muted">Asset ID</span>
              <code className="small mono">{asset.id}</code>
            </div>
            <div className="row-between">
              <span className="small muted">Captured / Created</span>
              <span className="small">{new Date(asset.ingested_at).toLocaleString()}</span>
            </div>
            <div className="row-between">
              <span className="small muted">Media kind</span>
              <span className="small">{asset.asset_kind}</span>
            </div>
            <div className="row-between">
              <span className="small muted">File size</span>
              <span className="small mono">{asset.byte_size.toLocaleString()} bytes</span>
            </div>
            <div className="row-between">
              <span className="small muted">Retention policy</span>
              {canWrite ? (
                <select
                  aria-label="Retention policy"
                  value={asset.retention_mode ?? 'standard'}
                  onChange={(e) => void handleRetentionChange(e.target.value as RetentionMode)}
                  disabled={busy}
                >
                  <option value="standard">standard</option>
                  <option value="training_enabled">training_enabled</option>
                  <option value="ephemeral">ephemeral</option>
                </select>
              ) : (
                <StatusPill tone="neutral">{asset.retention_mode ?? 'standard'}</StatusPill>
              )}
            </div>
          </div>

          <div className="cip-hairline" style={{ margin: '14px 0' }} />

          <div className="row-between" style={{ marginBottom: 8 }}>
            <strong className="small">Retention holds ({holds.length})</strong>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleDeletionPreflight()}
              disabled={busy}
            >
              Check deletion blockers
            </Button>
          </div>

          {canWrite && (
            <div className="row" style={{ marginBottom: 8 }}>
              <input
                type="text"
                placeholder="Reason to place retention hold..."
                value={holdReason}
                onChange={(e) => setHoldReason(e.target.value)}
                style={{ flex: 1 }}
              />
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleCreateHold()}
                disabled={busy || !holdReason.trim()}
              >
                Place hold
              </Button>
            </div>
          )}

          {holds.length > 0 && (
            <ul className="ml-list">
              {holds.map((h) => (
                <li key={h.id} className="ml-list-row small">
                  <span>
                    <strong>{h.hold_kind}</strong> · {h.reason}
                    {h.released_at ? ' (released)' : ''}
                  </span>
                  {canAdmin && !h.released_at && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleReleaseHold(h.id)}
                      disabled={busy}
                    >
                      Release
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {deletionCheck && (
            <div className="ml-subcard" style={{ marginTop: 8 }}>
              <strong className="small">
                Safe deletion check:{' '}
                {deletionCheck.can_soft_delete ? 'Deletable (no blockers)' : 'Blocked'}
              </strong>
              {deletionCheck.blockers.length > 0 && (
                <ul className="ml-list small">
                  {deletionCheck.blockers.map((b, i) => (
                    <li key={`${b.blocker_class}-${b.resource_id}-${i}`}>
                      <code>{b.blocker_class}</code>: {b.summary}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {canWrite && (
            <div className="row" style={{ marginTop: 10 }}>
              {asset.soft_deleted_at ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleRestore()}
                  disabled={busy}
                >
                  Restore soft-deleted asset
                </Button>
              ) : (
                <>
                  <input
                    type="text"
                    placeholder="Reason for soft deletion..."
                    value={deleteReason}
                    onChange={(e) => setDeleteReason(e.target.value)}
                    style={{ flex: 1 }}
                  />
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => void handleSoftDelete()}
                    disabled={busy}
                  >
                    Safe soft-delete
                  </Button>
                </>
              )}
            </div>
          )}
        </Card>

        <Card>
          <SectionHeading
            title="Lineage & derivatives"
            action={
              verified && canWrite ? (
                <div className="row">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleGenerateDerivative('thumbnail')}
                    disabled={busy}
                  >
                    + Thumbnail
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleGenerateDerivative('preview')}
                    disabled={busy}
                  >
                    + Preview
                  </Button>
                </div>
              ) : undefined
            }
          />

          <div className="stack" style={{ gap: 8 }}>
            <div className="row-between">
              <span className="small muted">Capture session</span>
              <span className="small mono">{asset.capture_session_id ?? 'Direct upload'}</span>
            </div>
            <div className="row-between">
              <span className="small muted">Quality assessments</span>
              <span className="small">{assessments.length} recorded</span>
            </div>
            <div className="row-between">
              <span className="small muted">Controlled restorations</span>
              <span className="small">{restorations.length} runs</span>
            </div>
            <div className="row-between">
              <span className="small muted">Verification jobs</span>
              <span className="small">{verificationJobs.length} runs</span>
            </div>
          </div>

          <div className="cip-hairline" style={{ margin: '14px 0' }} />

          <strong className="small">Recorded derivatives ({derivatives.length})</strong>
          {derivatives.length === 0 ? (
            <p className="small muted" style={{ marginTop: 6 }}>
              No derivatives generated yet.
            </p>
          ) : (
            <ul className="ml-list" style={{ marginTop: 8 }}>
              {derivatives.map((drv) => (
                <li key={drv.id} className="ml-list-row small">
                  <span>
                    <strong>{drv.derivative_kind}</strong> ·{' '}
                    <StatusPill tone={drv.status === 'ready' ? 'success' : 'warning'}>
                      {drv.status}
                    </StatusPill>
                  </span>
                  {canWrite && drv.status === 'failed' && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleDerivativeAction(drv.id, 'retry')}
                      disabled={busy}
                    >
                      Retry
                    </Button>
                  )}
                  {canWrite && (drv.status === 'queued' || drv.status === 'processing') && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleDerivativeAction(drv.id, 'cancel')}
                      disabled={busy}
                    >
                      Cancel
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {retentionEvents.length > 0 && (
            <>
              <div className="cip-hairline" style={{ margin: '14px 0' }} />
              <strong className="small">
                Recent retention audit events ({retentionEvents.length})
              </strong>
              <ul className="ml-list small" style={{ marginTop: 6 }}>
                {retentionEvents.slice(0, 4).map((ev) => (
                  <li key={ev.id} className="ml-list-row">
                    <span>{ev.event_type}</span>
                    <span className="muted">{new Date(ev.created_at).toLocaleDateString()}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
