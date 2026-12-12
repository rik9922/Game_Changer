import type {
  DeletionCheckResponse,
  HoldKind,
  MediaAsset,
  MediaDerivative,
  MediaVerifyResponse,
  RetentionEvent,
  RetentionHold,
  RetentionMode,
  WorkspaceRole
} from '@camera-intel/api-contracts';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import {
  cancelAssetDerivative,
  checkAssetDeletion,
  createAssetHold,
  generateAssetDerivative,
  listAssetDerivatives,
  listAssetHolds,
  listAssetRetentionEvents,
  listProjectAssetsPage,
  releaseAssetHold,
  restoreMediaAsset,
  retryAssetDerivative,
  safeDeleteAsset,
  updateAssetRetention,
  verifyAssetIntegrity,
  verifyAssetStructure
} from '../lib/api.js';

interface MediaLibraryPanelProps {
  projectId: string;
  userRole: WorkspaceRole;
  refreshSignal: number;
  onAssetsChanged?: () => Promise<void> | void;
}

const VERIFICATION_LABELS: Record<string, { label: string; toneClass: string }> = {
  verified: { label: 'Verified Structure', toneClass: 'ml-pill-ok' },
  legacy_unverified: { label: 'Legacy Unverified Gate', toneClass: 'ml-pill-warn' },
  pending_verification: { label: 'Pending Verification', toneClass: 'ml-pill-info' },
  verification_failed: { label: 'Verification Failed', toneClass: 'ml-pill-danger' },
  purged: { label: 'Purged Tombstone', toneClass: 'ml-pill-muted' }
};

function getVerificationBadge(asset: MediaAsset): { label: string; toneClass: string } {
  const status = asset.verification_status ?? 'legacy_unverified';
  return VERIFICATION_LABELS[status] ?? { label: status, toneClass: 'ml-pill-muted' };
}

function getReadyThumbnail(asset: MediaAsset): MediaDerivative | null {
  return (
    asset.derivatives?.find((d) => d.derivative_kind === 'thumbnail' && d.status === 'ready') ??
    null
  );
}

export function MediaLibraryPanel({
  projectId,
  userRole,
  refreshSignal,
  onAssetsChanged
}: MediaLibraryPanelProps) {
  const PAGE_LIMIT = 12;
  const uid = useId();
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [integrityCheckResult, setIntegrityCheckResult] = useState<MediaVerifyResponse | null>(
    null
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [verificationFilter, setVerificationFilter] = useState('all');
  const [retentionFilter, setRetentionFilter] = useState('all');
  const [includeDeleted, setIncludeDeleted] = useState(false);

  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [derivatives, setDerivatives] = useState<MediaDerivative[]>([]);
  const [holds, setHolds] = useState<RetentionHold[]>([]);
  const [events, setEvents] = useState<RetentionEvent[]>([]);
  const [deletionCheck, setDeletionCheck] = useState<DeletionCheckResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [retentionModeDraft, setRetentionModeDraft] = useState<RetentionMode>('standard');
  const [holdKind, setHoldKind] = useState<HoldKind>('review');
  const [holdReason, setHoldReason] = useState('');
  const [deleteReason, setDeleteReason] = useState('Removed via Media Library safe deletion');
  const [forceReason, setForceReason] = useState('');
  const [forceAck, setForceAck] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  const canWrite = userRole !== 'viewer';
  const canAdmin = userRole === 'owner' || userRole === 'admin';
  const isOwner = userRole === 'owner';

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await listProjectAssetsPage(projectId, {
        includeDeleted,
        q: searchQuery,
        verificationStatus: verificationFilter,
        retentionMode: retentionFilter,
        limit: PAGE_LIMIT,
        offset
      });
      setAssets(page.assets);
      setTotalCount(page.total_count);
      setSelectedAssetId((prev) => {
        if (prev && page.assets.some((a) => a.id === prev)) return prev;
        return page.assets[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load media library');
    } finally {
      setLoading(false);
    }
  }, [projectId, includeDeleted, searchQuery, verificationFilter, retentionFilter, offset]);

  const loadAssetDetails = useCallback(async (assetId: string | null) => {
    if (!assetId) {
      setDerivatives([]);
      setHolds([]);
      setEvents([]);
      setDeletionCheck(null);
      return;
    }
    setDetailLoading(true);
    try {
      const [drvList, holdList, evtList, delCheck] = await Promise.all([
        listAssetDerivatives(assetId),
        listAssetHolds(assetId),
        listAssetRetentionEvents(assetId),
        checkAssetDeletion(assetId)
      ]);
      setDerivatives(drvList);
      setHolds(holdList);
      setEvents(evtList);
      setDeletionCheck(delCheck);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading asset lifecycle details');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (refreshSignal >= 0) {
      void loadLibrary();
    }
  }, [loadLibrary, refreshSignal]);

  const selectedAsset = assets.find((a) => a.id === selectedAssetId) ?? null;

  useEffect(() => {
    setIntegrityCheckResult(null);
    if (selectedAsset) {
      setRetentionModeDraft((selectedAsset.retention_mode ?? 'standard') as RetentionMode);
    }
    void loadAssetDetails(selectedAssetId);
  }, [loadAssetDetails, selectedAsset, selectedAssetId]);

  async function refreshAll(assetId?: string | null) {
    await loadLibrary();
    await loadAssetDetails(assetId ?? selectedAssetId);
    await onAssetsChanged?.();
  }

  async function handleVerifyIntegrity(assetId: string) {
    setBusyAction(true);
    setError(null);
    setActionNotice(null);
    try {
      const res = await verifyAssetIntegrity(assetId);
      setIntegrityCheckResult(res);
      setActionNotice(
        res.valid
          ? `SHA-256 integrity verified (${res.byte_size} bytes matched)`
          : 'SHA-256 mismatch detected against original media file'
      );
      await loadAssetDetails(assetId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SHA-256 integrity verification failed');
    } finally {
      setBusyAction(false);
    }
  }

  async function handleVerifyStructure(assetId: string) {
    setBusyAction(true);
    setError(null);
    setActionNotice(null);
    try {
      const res = await verifyAssetStructure(assetId);
      setActionNotice(
        `Structural verification status: ${res.asset.verification_status ?? res.asset.state}`
      );
      await refreshAll(assetId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification trigger failed');
    } finally {
      setBusyAction(false);
    }
  }

  async function handleGenerateDerivative(assetId: string, kind: 'thumbnail' | 'preview') {
    setBusyAction(true);
    setError(null);
    setActionNotice(null);
    try {
      const drv = await generateAssetDerivative(assetId, {
        derivative_kind: kind,
        parameters: { max_dim: kind === 'thumbnail' ? 320 : 1280 }
      });
      setActionNotice(`Derivative ${kind} status: ${drv.status ?? 'ready'}`);
      await refreshAll(assetId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Derivative request failed');
    } finally {
      setBusyAction(false);
    }
  }

  async function handleRetryDerivative(assetId: string, derivativeId: string) {
    setBusyAction(true);
    setError(null);
    try {
      await retryAssetDerivative(assetId, derivativeId);
      await refreshAll(assetId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Derivative retry failed');
    } finally {
      setBusyAction(false);
    }
  }

  async function handleCancelDerivative(assetId: string, derivativeId: string) {
    setBusyAction(true);
    setError(null);
    try {
      await cancelAssetDerivative(assetId, derivativeId);
      await refreshAll(assetId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Derivative cancellation failed');
    } finally {
      setBusyAction(false);
    }
  }

  async function handleUpdateRetention(e: FormEvent) {
    e.preventDefault();
    if (!selectedAsset) return;
    setBusyAction(true);
    setError(null);
    setActionNotice(null);
    try {
      await updateAssetRetention(selectedAsset.id, { retention_mode: retentionModeDraft });
      setActionNotice(`Retention mode updated to ${retentionModeDraft}`);
      await refreshAll(selectedAsset.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retention update failed');
    } finally {
      setBusyAction(false);
    }
  }

  async function handleCreateHold(e: FormEvent) {
    e.preventDefault();
    if (!selectedAsset || holdReason.trim().length < 3) return;
    setBusyAction(true);
    setError(null);
    try {
      await createAssetHold(selectedAsset.id, {
        hold_kind: holdKind,
        reason: holdReason.trim()
      });
      setHoldReason('');
      await refreshAll(selectedAsset.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hold placement failed');
    } finally {
      setBusyAction(false);
    }
  }

  async function handleReleaseHold(holdId: string) {
    if (!selectedAsset) return;
    setBusyAction(true);
    setError(null);
    try {
      await releaseAssetHold(selectedAsset.id, holdId, {
        release_reason: 'Released via Media Library operator review'
      });
      await refreshAll(selectedAsset.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hold release failed');
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSafeDelete() {
    if (!selectedAsset) return;
    setBusyAction(true);
    setError(null);
    setActionNotice(null);
    try {
      const res = await safeDeleteAsset(selectedAsset.id, {
        reason: deleteReason.trim() || 'Operator soft deletion'
      });
      setActionNotice(`Safe deletion outcome: ${res.outcome}`);
      await refreshAll(selectedAsset.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Safe deletion failed');
    } finally {
      setBusyAction(false);
    }
  }

  async function handleRestoreAsset() {
    if (!selectedAsset) return;
    setBusyAction(true);
    setError(null);
    setActionNotice(null);
    try {
      await restoreMediaAsset(selectedAsset.id, 'Restored via Media Library panel');
      setActionNotice(`Restored asset ${selectedAsset.original_filename}`);
      await refreshAll(selectedAsset.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed');
    } finally {
      setBusyAction(false);
    }
  }

  async function handleOwnerForcePurge(e: FormEvent) {
    e.preventDefault();
    if (!selectedAsset) return;
    setBusyAction(true);
    setError(null);
    setActionNotice(null);
    try {
      const res = await safeDeleteAsset(selectedAsset.id, {
        force_exception: true,
        force_reason: forceReason.trim(),
        acknowledge_provenance_impact: forceAck
      });
      setForceReason('');
      setForceAck(false);
      setActionNotice(`Forced purge completed (${res.outcome}); tombstone & audit preserved.`);
      await refreshAll(selectedAsset.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Forced owner purge failed');
    } finally {
      setBusyAction(false);
    }
  }

  return (
    <section className="card media-library-panel" aria-label="Media Asset Library">
      <div className="row-between">
        <div>
          <h2>Media Library &amp; Lifecycle Manager</h2>
          <p className="ml-muted small">
            Quarantine structural verification, server-probed metadata, bounded thumbnails/previews,
            retention holds &amp; safe deletion. Retention mode does not grant training permission.
          </p>
        </div>
        <button
          type="button"
          className="ml-btn-secondary"
          onClick={() => void refreshAll()}
          disabled={loading}
        >
          {loading ? 'Refreshing...' : 'Refresh Library'}
        </button>
      </div>

      {error && (
        <div className="ml-alert ml-alert-error" role="alert">
          {error}
        </div>
      )}
      {actionNotice && <p className="ml-notice">{actionNotice}</p>}

      <div className="ml-filter-bar">
        <div className="ml-field">
          <label htmlFor={`${uid}-search`}>Search media</label>
          <input
            id={`${uid}-search`}
            type="search"
            placeholder="Filename or asset ID..."
            value={searchQuery}
            onChange={(e) => {
              setOffset(0);
              setSearchQuery(e.target.value);
            }}
          />
        </div>
        <div className="ml-field">
          <label htmlFor={`${uid}-ver-filter`}>Verification status</label>
          <select
            id={`${uid}-ver-filter`}
            value={verificationFilter}
            onChange={(e) => {
              setOffset(0);
              setVerificationFilter(e.target.value);
            }}
          >
            <option value="all">All verification states</option>
            <option value="verified">Verified Structure</option>
            <option value="legacy_unverified">Legacy Unverified</option>
            <option value="pending_verification">Pending Verification</option>
            <option value="verification_failed">Verification Failed</option>
            <option value="purged">Purged Tombstone</option>
          </select>
        </div>
        <div className="ml-field">
          <label htmlFor={`${uid}-ret-filter`}>Retention policy</label>
          <select
            id={`${uid}-ret-filter`}
            value={retentionFilter}
            onChange={(e) => {
              setOffset(0);
              setRetentionFilter(e.target.value);
            }}
          >
            <option value="all">All retention modes</option>
            <option value="standard">standard</option>
            <option value="training_enabled">training_enabled (opt-in policy only)</option>
            <option value="ephemeral">ephemeral</option>
          </select>
        </div>
        <label className="ml-checkbox-label" htmlFor={`${uid}-inc-del`}>
          <input
            id={`${uid}-inc-del`}
            type="checkbox"
            checked={includeDeleted}
            onChange={(e) => {
              setOffset(0);
              setIncludeDeleted(e.target.checked);
            }}
          />
          <span>Show soft-deleted &amp; tombstones</span>
        </label>
      </div>

      {totalCount > 0 && (
        <div className="ml-pagination-bar" data-testid="media-pagination-controls">
          <span className="ml-muted small">
            Showing {offset + 1}–{Math.min(offset + assets.length, totalCount)} of {totalCount}{' '}
            assets
          </span>
          <div className="inline-actions">
            <button
              type="button"
              className="ml-btn-secondary"
              onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_LIMIT))}
              disabled={offset === 0 || loading}
            >
              Previous
            </button>
            <button
              type="button"
              className="ml-btn-secondary"
              onClick={() => setOffset((prev) => prev + PAGE_LIMIT)}
              disabled={offset + assets.length >= totalCount || loading}
            >
              Next
            </button>
          </div>
        </div>
      )}

      {assets.length === 0 ? (
        <p className="ml-muted small">No media assets match the current filters.</p>
      ) : (
        <div className="ml-layout">
          <div className="ml-grid">
            {assets.map((asset) => {
              const badge = getVerificationBadge(asset);
              const thumb = getReadyThumbnail(asset);
              const isSelected = asset.id === selectedAssetId;
              return (
                <button
                  key={asset.id}
                  type="button"
                  className={isSelected ? 'ml-asset-card active' : 'ml-asset-card'}
                  onClick={() => setSelectedAssetId(asset.id)}
                >
                  <div className="ml-thumb-box">
                    {thumb ? (
                      <img
                        src={`/api/v1/assets/${encodeURIComponent(asset.id)}/derivatives/${encodeURIComponent(thumb.id)}/content`}
                        alt={`Thumbnail for ${asset.original_filename}`}
                        className="ml-thumb-img"
                      />
                    ) : (
                      <span className="ml-muted small">{asset.asset_kind.toUpperCase()}</span>
                    )}
                  </div>
                  <div className="ml-card-body">
                    <strong className="ml-filename">{asset.original_filename}</strong>
                    <div className="ml-pills">
                      <span className={`ml-pill ${badge.toneClass}`}>{badge.label}</span>
                      <span className="ml-pill ml-pill-neutral">
                        {asset.retention_mode ?? 'standard'}
                      </span>
                      {(asset.active_hold_count ?? 0) > 0 && (
                        <span className="ml-pill ml-pill-warn">
                          {asset.active_hold_count} hold(s)
                        </span>
                      )}
                    </div>
                    <span className="ml-muted small">
                      {asset.width && asset.height
                        ? `${asset.width}x${asset.height} probed`
                        : 'Unprobed dimensions'}{' '}
                      · {asset.byte_size} B
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {selectedAsset && (
            <div className="ml-detail-drawer">
              <div className="row-between">
                <div>
                  <h3>{selectedAsset.original_filename}</h3>
                  <p className="ml-muted small">
                    ID: <code>{selectedAsset.id}</code> · State:{' '}
                    <strong>{selectedAsset.state}</strong>
                  </p>
                  <div className="inline-actions" style={{ marginTop: 6 }}>
                    <Link
                      to="/projects/$projectId/media/$assetId"
                      params={{ projectId, assetId: selectedAsset.id }}
                      className="cip-btn cip-btn-secondary cip-btn-sm"
                    >
                      Open asset details →
                    </Link>
                    {selectedAsset.verification_status === 'verified' && (
                      <Link
                        to="/projects/$projectId/media/$assetId/quality"
                        params={{ projectId, assetId: selectedAsset.id }}
                        className="cip-text-link small"
                      >
                        Quality &amp; restoration
                      </Link>
                    )}
                  </div>
                </div>
                {canWrite &&
                  (selectedAsset.verification_status === 'legacy_unverified' ||
                    selectedAsset.verification_status === 'pending_verification' ||
                    (selectedAsset.verification_status === 'verification_failed' && canAdmin)) && (
                    <button
                      type="button"
                      className="ml-btn-primary"
                      onClick={() => void handleVerifyStructure(selectedAsset.id)}
                      disabled={busyAction}
                    >
                      Verify Structure
                    </button>
                  )}
              </div>

              <div className="ml-subcard">
                <div className="row-between">
                  <h4>Structural Verification &amp; Probed Metadata</h4>
                  {selectedAsset.state !== 'purged' && (
                    <button
                      type="button"
                      className="ml-btn-secondary"
                      data-testid="verify-sha256-btn"
                      onClick={() => void handleVerifyIntegrity(selectedAsset.id)}
                      disabled={busyAction}
                    >
                      Verify SHA-256 Integrity
                    </button>
                  )}
                </div>
                <p className="ml-muted small">
                  SHA-256: <code>{selectedAsset.sha256}</code>
                </p>
                {integrityCheckResult && (
                  <p
                    className={
                      integrityCheckResult.valid ? 'ml-notice small' : 'ml-error-text small'
                    }
                    data-testid="sha256-integrity-status"
                  >
                    <strong>
                      {integrityCheckResult.valid ? 'SHA-256 VALID' : 'SHA-256 MISMATCH'}
                    </strong>{' '}
                    · Stored: <code>{integrityCheckResult.stored_sha256.slice(0, 12)}…</code> ·
                    Computed: <code>{integrityCheckResult.computed_sha256.slice(0, 12)}…</code> (
                    {integrityCheckResult.byte_size} B)
                  </p>
                )}
                <p className="ml-muted small">
                  Verified Probed At:{' '}
                  {selectedAsset.verified_probed_at ??
                    'Not yet probed (legacy/pending gate active)'}
                </p>
                {selectedAsset.probed_metadata &&
                  Object.keys(selectedAsset.probed_metadata).length > 0 && (
                    <dl className="ml-meta-grid" data-testid="probed-metadata-grid">
                      {Object.entries(selectedAsset.probed_metadata).map(([key, value]) => (
                        <div key={key} className="ml-meta-cell">
                          <dt>{key}</dt>
                          <dd>
                            {typeof value === 'object' && value !== null
                              ? JSON.stringify(value)
                              : String(value)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                {selectedAsset.verification_error_code && (
                  <p className="ml-error-text small">
                    Error ({selectedAsset.verification_error_code}):{' '}
                    {selectedAsset.verification_error_message}
                  </p>
                )}
                {selectedAsset.integrity_anomaly_code && (
                  <p className="ml-error-text small">
                    Integrity Anomaly: {selectedAsset.integrity_anomaly_code}
                  </p>
                )}
              </div>

              <div className="ml-subcard">
                <div className="row-between">
                  <h4>Derivatives</h4>
                  {canWrite && selectedAsset.verification_status === 'verified' && (
                    <div className="inline-actions">
                      <button
                        type="button"
                        className="ml-btn-secondary"
                        onClick={() => void handleGenerateDerivative(selectedAsset.id, 'thumbnail')}
                        disabled={busyAction}
                      >
                        Generate Thumbnail
                      </button>
                      <button
                        type="button"
                        className="ml-btn-secondary"
                        onClick={() => void handleGenerateDerivative(selectedAsset.id, 'preview')}
                        disabled={busyAction}
                      >
                        Generate Preview
                      </button>
                    </div>
                  )}
                </div>
                {detailLoading ? (
                  <p className="ml-muted small">Loading derivatives...</p>
                ) : derivatives.length === 0 ? (
                  <p className="ml-muted small">No derivatives recorded for this asset.</p>
                ) : (
                  <ul className="ml-list">
                    {derivatives.map((drv) => (
                      <li key={drv.id} className="ml-list-row">
                        <div>
                          <strong>{drv.derivative_kind}</strong> ·{' '}
                          <span className="ml-pill ml-pill-neutral">{drv.status ?? 'ready'}</span>
                          {drv.byte_size ? (
                            <span className="ml-muted small"> ({drv.byte_size} B)</span>
                          ) : null}
                          {drv.error_code && (
                            <span className="ml-error-text small">
                              {' '}
                              · {drv.error_code}: {drv.error_message}
                            </span>
                          )}
                        </div>
                        <div className="inline-actions">
                          {canWrite && (drv.status === 'failed' || drv.status === 'cancelled') && (
                            <button
                              type="button"
                              className="ml-btn-secondary"
                              onClick={() => void handleRetryDerivative(selectedAsset.id, drv.id)}
                              disabled={busyAction}
                            >
                              Retry
                            </button>
                          )}
                          {canWrite && (drv.status === 'queued' || drv.status === 'processing') && (
                            <button
                              type="button"
                              className="ml-btn-secondary"
                              onClick={() => void handleCancelDerivative(selectedAsset.id, drv.id)}
                              disabled={busyAction}
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="ml-subcard">
                <h4>Retention Policy &amp; Holds</h4>
                {canWrite && selectedAsset.state !== 'purged' && (
                  <>
                    <form
                      className="ml-inline-form"
                      onSubmit={(e) => void handleUpdateRetention(e)}
                    >
                      <label htmlFor={`${uid}-ret-mode`}>Retention mode</label>
                      <select
                        id={`${uid}-ret-mode`}
                        value={retentionModeDraft}
                        onChange={(e) => setRetentionModeDraft(e.target.value as RetentionMode)}
                      >
                        <option value="standard">standard</option>
                        <option value="training_enabled">training_enabled</option>
                        <option value="ephemeral">ephemeral</option>
                      </select>
                      <button type="submit" className="ml-btn-primary" disabled={busyAction}>
                        Save Policy
                      </button>
                    </form>
                    <p className="ml-muted small" data-testid="retention-policy-note">
                      <strong>standard</strong> preserves originals &amp; provenance.{' '}
                      <strong>training_enabled</strong> allows P17 training authorization opt-in
                      (separate authorization still required). <strong>ephemeral</strong> marks
                      temporary captures that cannot enter datasets.
                    </p>
                  </>
                )}

                {canWrite && selectedAsset.state !== 'purged' && (
                  <form className="ml-inline-form" onSubmit={(e) => void handleCreateHold(e)}>
                    <label htmlFor={`${uid}-hold-kind`}>Hold kind</label>
                    <select
                      id={`${uid}-hold-kind`}
                      value={holdKind}
                      onChange={(e) => setHoldKind(e.target.value as HoldKind)}
                    >
                      <option value="review">review</option>
                      <option value="legal">legal</option>
                      <option value="compliance">compliance</option>
                      <option value="manual">manual</option>
                    </select>
                    <label htmlFor={`${uid}-hold-reason`}>Hold reason</label>
                    <input
                      id={`${uid}-hold-reason`}
                      type="text"
                      placeholder="Reason to block deletion..."
                      value={holdReason}
                      onChange={(e) => setHoldReason(e.target.value)}
                      required
                      minLength={3}
                    />
                    <button type="submit" className="ml-btn-secondary" disabled={busyAction}>
                      Place Hold
                    </button>
                  </form>
                )}

                {holds.length > 0 && (
                  <ul className="ml-list">
                    {holds.map((hold) => (
                      <li key={hold.id} className="ml-list-row">
                        <div>
                          <span className="ml-pill ml-pill-warn">{hold.hold_kind}</span>{' '}
                          <span>{hold.reason}</span>{' '}
                          <span className="ml-muted small">
                            {hold.released_at ? `(Released ${hold.released_at})` : '(Active)'}
                          </span>
                        </div>
                        {canAdmin && !hold.released_at && (
                          <button
                            type="button"
                            className="ml-btn-secondary"
                            onClick={() => void handleReleaseHold(hold.id)}
                            disabled={busyAction}
                          >
                            Release
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="ml-subcard">
                <h4>Safe Deletion &amp; Provenance Blockers</h4>
                {deletionCheck && (
                  <>
                    {deletionCheck.blockers.length > 0 ? (
                      <ul className="ml-list">
                        {deletionCheck.blockers.map((b) => (
                          <li key={`${b.blocker_class}:${b.resource_id}`} className="ml-list-row">
                            <span>
                              <strong className="ml-pill ml-pill-danger">{b.blocker_class}</strong>{' '}
                              {b.summary} (<code>{b.resource_id}</code>)
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="ml-muted small">
                        Zero deletion blockers detected. Safe soft-deletion is permitted.
                      </p>
                    )}

                    {canWrite && selectedAsset.state !== 'purged' && (
                      <div className="ml-inline-form">
                        {selectedAsset.state === 'soft_deleted' ? (
                          canAdmin && (
                            <button
                              type="button"
                              className="ml-btn-primary"
                              onClick={() => void handleRestoreAsset()}
                              disabled={busyAction}
                            >
                              Restore Soft-Deleted Asset
                            </button>
                          )
                        ) : (
                          <>
                            <label htmlFor={`${uid}-del-reason`}>Delete reason</label>
                            <input
                              id={`${uid}-del-reason`}
                              type="text"
                              value={deleteReason}
                              onChange={(e) => setDeleteReason(e.target.value)}
                            />
                            <button
                              type="button"
                              className="ml-btn-danger"
                              onClick={() => void handleSafeDelete()}
                              disabled={busyAction}
                            >
                              Safe Delete
                            </button>
                          </>
                        )}
                      </div>
                    )}

                    {isOwner &&
                      selectedAsset.state !== 'purged' &&
                      deletionCheck.can_owner_force_purge &&
                      deletionCheck.blockers.length > 0 && (
                        <form
                          className="ml-exception-box"
                          onSubmit={(e) => void handleOwnerForcePurge(e)}
                        >
                          <strong>
                            Owner Forced Purge Exception (Irreversible Physical Removal)
                          </strong>
                          <label htmlFor={`${uid}-force-reason`}>
                            Exception rationale (min 10 chars)
                          </label>
                          <input
                            id={`${uid}-force-reason`}
                            type="text"
                            placeholder="Document legal/privacy purge justification..."
                            value={forceReason}
                            onChange={(e) => setForceReason(e.target.value)}
                            minLength={10}
                            required
                          />
                          <label className="ml-checkbox-label" htmlFor={`${uid}-force-ack`}>
                            <input
                              id={`${uid}-force-ack`}
                              type="checkbox"
                              checked={forceAck}
                              onChange={(e) => setForceAck(e.target.checked)}
                              required
                            />
                            <span>
                              I acknowledge this breaks historical media provenance verification
                              while preserving immutable audit tombstones.
                            </span>
                          </label>
                          <button
                            type="submit"
                            className="ml-btn-danger"
                            disabled={busyAction || !forceAck}
                          >
                            Execute Owner Forced Purge
                          </button>
                        </form>
                      )}
                  </>
                )}
              </div>

              <div className="ml-subcard">
                <h4>Append-Only Retention &amp; Lifecycle Events ({events.length})</h4>
                {events.length === 0 ? (
                  <p className="ml-muted small">No lifecycle events recorded yet.</p>
                ) : (
                  <ul className="ml-list">
                    {events.map((evt) => (
                      <li key={evt.id} className="ml-list-row small">
                        <span>
                          <strong>{evt.event_type}</strong>{' '}
                          {evt.previous_state || evt.new_state
                            ? `(${evt.previous_state ?? 'none'} → ${evt.new_state ?? 'none'})`
                            : ''}
                        </span>
                        <span className="ml-muted">{evt.created_at}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
