import type {
  MediaAsset,
  QualityAssessment,
  QualityProfile,
  RestorationOperation,
  RestorationProfile,
  RestorationRun,
  WorkspaceRole
} from '@camera-intel/api-contracts';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useCallback, useEffect, useId, useMemo, useState } from 'react';
import { VisualCanvasViewer } from '../components/VisualCanvasViewer.js';
import { WipeCompareViewer } from '../components/WipeCompareViewer.js';
import {
  Button,
  Card,
  DarkHighlightCard,
  EmptyState,
  ErrorAlert,
  SectionHeading,
  StatusPill,
  type StatusTone
} from '../components/ui/index.js';
import {
  deprecateQualityProfile,
  deprecateRestorationProfile,
  listAssetQualityAssessments,
  listAssetRestorationRuns,
  listQualityProfiles,
  listRestorationProfiles,
  publishQualityProfile,
  publishRestorationProfile,
  runAssetControlledRestoration,
  runAssetQualityAssessment
} from '../lib/api.js';

interface QualityRestorationPanelProps {
  workspaceId: string;
  projectId?: string;
  initialAssetId?: string;
  userRole: WorkspaceRole;
  assets: MediaAsset[];
  onDerivativesChanged?: () => Promise<void> | void;
}

const VERDICT_BADGES: Record<string, { label: string; cls: string; tone: StatusTone }> = {
  pass: { label: 'PASS', cls: 'ml-pill-ok', tone: 'success' },
  warn: { label: 'REVIEW REQUIRED', cls: 'ml-pill-warn', tone: 'warning' },
  fail: { label: 'FAIL', cls: 'ml-pill-danger', tone: 'danger' }
};

function getRestorationOperationLabel(profiles: RestorationProfile[], run: RestorationRun): string {
  const profile = profiles.find((p) => p.id === run.restoration_profile_id);
  const ops = profile?.operations_schema.operations;
  if (Array.isArray(ops) && ops.length > 0) {
    return ops.map(String).join(' + ');
  }
  return profile?.name ?? run.algorithm_version;
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(4, Math.min(100, Math.round(value)));
}

/** 08 · App / Quality & restoration (Figma node 15:372). */
export function QualityRestorationPanel({
  workspaceId,
  projectId,
  initialAssetId,
  userRole,
  assets,
  onDerivativesChanged
}: QualityRestorationPanelProps) {
  const uid = useId();
  const verifiedImages = useMemo(
    () =>
      assets.filter(
        (a) =>
          a.asset_kind === 'image' && a.state === 'ready' && a.verification_status === 'verified'
      ),
    [assets]
  );

  const requestedUnverifiedAsset = useMemo(
    () =>
      initialAssetId
        ? (assets.find((a) => a.id === initialAssetId && a.verification_status !== 'verified') ??
          null)
        : null,
    [assets, initialAssetId]
  );

  const [selectedAssetId, setSelectedAssetId] = useState<string>('');
  const [qualityProfiles, setQualityProfiles] = useState<QualityProfile[]>([]);
  const [restorationProfiles, setRestorationProfiles] = useState<RestorationProfile[]>([]);
  const [selectedQualityProfileId, setSelectedQualityProfileId] = useState<string>('');
  const [selectedRestorationProfileId, setSelectedRestorationProfileId] = useState<string>('');

  const [assessments, setAssessments] = useState<QualityAssessment[]>([]);
  const [restorations, setRestorations] = useState<RestorationRun[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [newQpName, setNewQpName] = useState('');
  const [newQpLapWarn, setNewQpLapWarn] = useState('50');
  const [newRpName, setNewRpName] = useState('');
  const [newRpOp, setNewRpOp] = useState<RestorationOperation>('denoise_bilateral');

  const canWrite = userRole !== 'viewer';
  const canAdmin = userRole === 'owner' || userRole === 'admin';

  useEffect(() => {
    setSelectedAssetId((prev) => {
      if (initialAssetId && verifiedImages.some((a) => a.id === initialAssetId)) {
        return initialAssetId;
      }
      if (prev && verifiedImages.some((a) => a.id === prev)) return prev;
      return verifiedImages[0]?.id ?? '';
    });
  }, [initialAssetId, verifiedImages]);

  const loadProfiles = useCallback(async () => {
    try {
      const [qps, rps] = await Promise.all([
        listQualityProfiles(workspaceId),
        listRestorationProfiles(workspaceId)
      ]);
      setQualityProfiles(qps);
      setRestorationProfiles(rps);
      setSelectedQualityProfileId((prev) => {
        if (prev && qps.some((p) => p.id === prev && p.status === 'active')) return prev;
        return qps.find((p) => p.status === 'active')?.id ?? '';
      });
      setSelectedRestorationProfileId((prev) => {
        if (prev && rps.some((p) => p.id === prev && p.status === 'active')) return prev;
        return rps.find((p) => p.status === 'active')?.id ?? '';
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading quality profiles');
    }
  }, [workspaceId]);

  const loadAssetHistory = useCallback(async (assetId: string) => {
    if (!assetId) {
      setAssessments([]);
      setRestorations([]);
      return;
    }
    try {
      const [qaList, rrList] = await Promise.all([
        listAssetQualityAssessments(assetId),
        listAssetRestorationRuns(assetId)
      ]);
      setAssessments(qaList);
      setRestorations(rrList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading quality history');
    }
  }, []);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  useEffect(() => {
    void loadAssetHistory(selectedAssetId);
  }, [loadAssetHistory, selectedAssetId]);

  async function handleRunAssessment() {
    if (!selectedAssetId || !selectedQualityProfileId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await runAssetQualityAssessment(selectedAssetId, {
        quality_profile_id: selectedQualityProfileId
      });
      setNotice(`Quality assessment ${res.id} verdict: ${res.verdict.toUpperCase()}`);
      await loadAssetHistory(selectedAssetId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Quality assessment failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleRunRestoration() {
    if (!selectedAssetId || !selectedRestorationProfileId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await runAssetControlledRestoration(selectedAssetId, {
        restoration_profile_id: selectedRestorationProfileId
      });
      setNotice(
        `Controlled restoration ${res.run.id} completed (${res.derivative.derivative_kind})`
      );
      await loadAssetHistory(selectedAssetId);
      await onDerivativesChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Controlled restoration failed');
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishQualityProfile(e: FormEvent) {
    e.preventDefault();
    if (!newQpName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const created = await publishQualityProfile({
        workspace_id: workspaceId,
        task_pack_id: 'baseline-inspection',
        name: newQpName.trim(),
        thresholds: { min_laplacian_var_warn: Number(newQpLapWarn) || 50 }
      });
      setNewQpName('');
      setNotice(`Published quality profile ${created.name} v${created.version}`);
      await loadProfiles();
      setSelectedQualityProfileId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed publishing quality profile');
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishRestorationProfile(e: FormEvent) {
    e.preventDefault();
    if (!newRpName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const created = await publishRestorationProfile({
        workspace_id: workspaceId,
        name: newRpName.trim(),
        operations: [newRpOp],
        allowed_for_quantitative_measurement: false
      });
      setNewRpName('');
      setNotice(`Published restoration profile ${created.name} v${created.version}`);
      await loadProfiles();
      setSelectedRestorationProfileId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed publishing restoration profile');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeprecateQualityProfile(profileId: string) {
    setBusy(true);
    setError(null);
    try {
      await deprecateQualityProfile(profileId);
      await loadProfiles();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed deprecating quality profile');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeprecateRestorationProfile(profileId: string) {
    setBusy(true);
    setError(null);
    try {
      await deprecateRestorationProfile(profileId);
      await loadProfiles();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed deprecating restoration profile');
    } finally {
      setBusy(false);
    }
  }

  const latestAssessment = assessments[0] ?? null;
  const latestRestoration = restorations[0] ?? null;
  const selectedAsset = verifiedImages.find((a) => a.id === selectedAssetId) ?? null;

  const lapVar = Number(latestAssessment?.metrics.laplacian_var ?? 0);
  const noiseSigma = Number(latestAssessment?.metrics.noise_sigma ?? 0);
  const meanLum = Number(latestAssessment?.metrics.mean_luminance ?? 0);
  const rmsContrast = Number(latestAssessment?.metrics.rms_contrast ?? 0);

  const metricBars = latestAssessment
    ? [
        {
          label: 'Focus (Laplacian)',
          valueText: Number.isFinite(lapVar) ? lapVar.toFixed(1) : '-',
          pct: clampPct((lapVar / 200) * 100),
          tone: lapVar >= 50 ? 'success' : 'warning'
        },
        {
          label: 'Noise sigma',
          valueText: Number.isFinite(noiseSigma) ? noiseSigma.toFixed(2) : '-',
          pct: clampPct(100 - noiseSigma * 4),
          tone: noiseSigma <= 12 ? 'success' : 'warning'
        },
        {
          label: 'Exposure (luminance)',
          valueText: Number.isFinite(meanLum) ? meanLum.toFixed(1) : '-',
          pct: clampPct((meanLum / 255) * 100),
          tone: meanLum >= 35 && meanLum <= 220 ? 'success' : 'warning'
        },
        {
          label: 'RMS contrast',
          valueText: Number.isFinite(rmsContrast) ? rmsContrast.toFixed(1) : '-',
          pct: clampPct((rmsContrast / 80) * 100),
          tone: rmsContrast >= 20 ? 'success' : 'warning'
        }
      ]
    : [];

  return (
    <section
      className="cip-page-stack media-library-panel"
      aria-label="Quality and Restoration Workbench"
    >
      {error && <ErrorAlert message={error} />}
      {notice && <div className="alert success">{notice}</div>}

      {requestedUnverifiedAsset && (
        <ErrorAlert
          title="Selected asset requires structural verification"
          message={`${requestedUnverifiedAsset.original_filename} is '${requestedUnverifiedAsset.verification_status ?? 'unverified'}'. Verify the asset before running quality checks or controlled restorations.`}
        />
      )}

      {verifiedImages.length === 0 ? (
        <EmptyState
          title="No verified image assets in project"
          description="Upload and complete structural verification for at least one image asset before running quality diagnostics or controlled restorations."
          action={
            projectId ? (
              <Link
                to="/projects/$projectId/media"
                params={{ projectId }}
                className="cip-btn cip-btn-primary cip-btn-md"
              >
                Open Media library
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <Card padding="compact">
            <div className="cip-filter-bar-inner">
              <div className="ml-field" style={{ flex: 1, minWidth: 220 }}>
                <label htmlFor={`${uid}-asset`}>Verified Image Asset</label>
                <select
                  id={`${uid}-asset`}
                  value={selectedAssetId}
                  onChange={(e) => setSelectedAssetId(e.target.value)}
                >
                  {verifiedImages.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.original_filename} ({a.width ?? '?'}×{a.height ?? '?'})
                    </option>
                  ))}
                </select>
              </div>

              <div className="ml-field" style={{ minWidth: 220 }}>
                <label htmlFor={`${uid}-qp`}>Quality Profile</label>
                <select
                  id={`${uid}-qp`}
                  value={selectedQualityProfileId}
                  onChange={(e) => setSelectedQualityProfileId(e.target.value)}
                >
                  {qualityProfiles
                    .filter((p) => p.status === 'active')
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} v{p.version} ({p.task_pack_id})
                      </option>
                    ))}
                </select>
              </div>

              {canWrite && (
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => void handleRunAssessment()}
                  disabled={busy || !selectedAssetId || !selectedQualityProfileId}
                >
                  Run Quality Assessment
                </Button>
              )}

              {projectId && selectedAsset && (
                <Link
                  to="/projects/$projectId/media/$assetId"
                  params={{ projectId, assetId: selectedAsset.id }}
                  className="cip-btn cip-btn-secondary cip-btn-md"
                >
                  Asset integrity →
                </Link>
              )}
            </div>
          </Card>

          <div className="cip-quality-grid">
            <div className="cip-page-stack">
              <Card>
                <SectionHeading
                  title="Source / current derivative comparison"
                  action={
                    <div className="row">
                      <StatusPill tone="info">ORIGINAL</StatusPill>
                      {latestRestoration && (
                        <StatusPill tone="success">
                          RESTORATION V{latestRestoration.restoration_profile_version}
                        </StatusPill>
                      )}
                    </div>
                  }
                />

                {latestRestoration &&
                selectedAsset &&
                latestRestoration.output_derivative_id &&
                latestRestoration.status === 'succeeded' ? (
                  <div data-testid="latest-restoration-run">
                    <div className="row-between" style={{ marginBottom: 10 }}>
                      <span className="small muted">
                        Unmodified source ·{' '}
                        {getRestorationOperationLabel(restorationProfiles, latestRestoration)}
                      </span>
                      <span
                        className={
                          latestRestoration.allowed_for_quantitative_measurement
                            ? 'ml-pill ml-pill-ok'
                            : 'ml-pill ml-pill-danger'
                        }
                        data-testid="restoration-metrology-status"
                      >
                        {latestRestoration.allowed_for_quantitative_measurement
                          ? 'Validated for Quantitative planar_mm'
                          : 'Not validated for physical planar_mm measurements'}
                      </span>
                    </div>
                    {latestRestoration.caution_flags.length > 0 && (
                      <p className="ml-error-text small">
                        Caution flags: {latestRestoration.caution_flags.join(', ')}
                      </p>
                    )}
                    <WipeCompareViewer
                      originalUrl={`/api/v1/assets/${encodeURIComponent(selectedAsset.id)}/content`}
                      restoredUrl={`/api/v1/assets/${encodeURIComponent(selectedAsset.id)}/derivatives/${encodeURIComponent(latestRestoration.output_derivative_id)}/content`}
                      originalLabel={`Original (Immutable SHA ${selectedAsset.sha256.slice(0, 10)})`}
                      restoredLabel={`Restored Derivative (${getRestorationOperationLabel(
                        restorationProfiles,
                        latestRestoration
                      )})`}
                      operationName={getRestorationOperationLabel(
                        restorationProfiles,
                        latestRestoration
                      )}
                      profileVersion={latestRestoration.restoration_profile_version}
                      profileSha256={latestRestoration.restoration_profile_sha256}
                      parameters={latestRestoration.parameters}
                      psnrDb={
                        (latestRestoration.parameters.psnr_vs_original_db as
                          | string
                          | number
                          | null
                          | undefined) ?? null
                      }
                    />
                  </div>
                ) : selectedAsset ? (
                  <VisualCanvasViewer
                    title={`Verified source · ${selectedAsset.original_filename}`}
                    imageUrl={`/api/v1/assets/${encodeURIComponent(selectedAsset.id)}/content`}
                    footerNote="Original evidence loaded. Run Controlled Restoration on the right to compare a versioned derivative without altering source bytes."
                  />
                ) : null}
              </Card>

              <Card>
                <SectionHeading title="Detected quality observations" />
                {!latestAssessment ? (
                  <p className="small muted" style={{ margin: 0 }}>
                    Run Quality Assessment above to inspect blur, noise, exposure, and contrast
                    metrics for this asset.
                  </p>
                ) : latestAssessment.warnings.length === 0 ? (
                  <div className="stack">
                    <div className="row-between">
                      <span className="small">Focus &amp; edge sharpness</span>
                      <StatusPill tone="success">Acceptable</StatusPill>
                    </div>
                    <div className="row-between">
                      <span className="small">Illumination &amp; contrast</span>
                      <StatusPill tone="success">Within profile thresholds</StatusPill>
                    </div>
                  </div>
                ) : (
                  <ul className="ml-list">
                    {latestAssessment.warnings.map((w) => (
                      <li key={w.code} className="ml-list-row small">
                        <span>
                          <strong className="ml-pill ml-pill-warn">{w.code}</strong> {w.message}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>

            <div className="cip-page-stack">
              <Card>
                <SectionHeading
                  title="Quality assessment"
                  action={
                    latestAssessment ? (
                      <StatusPill
                        tone={VERDICT_BADGES[latestAssessment.verdict]?.tone ?? 'neutral'}
                      >
                        {VERDICT_BADGES[latestAssessment.verdict]?.label ??
                          latestAssessment.verdict}
                      </StatusPill>
                    ) : undefined
                  }
                />

                {latestAssessment ? (
                  <div className="stack" data-testid="latest-quality-assessment">
                    <div className="row-between">
                      <span className="small muted">Verdict</span>
                      <span
                        className={`ml-pill ${VERDICT_BADGES[latestAssessment.verdict]?.cls ?? 'ml-pill-neutral'}`}
                      >
                        {latestAssessment.verdict.toUpperCase()}
                      </span>
                    </div>
                    <div className="small muted">
                      Profile v{latestAssessment.quality_profile_version} ·{' '}
                      <code>{latestAssessment.quality_profile_sha256.slice(0, 12)}</code>
                    </div>
                    <div className="stack" style={{ gap: 10, marginTop: 6 }}>
                      {metricBars.map((bar) => (
                        <div key={bar.label}>
                          <div className="row-between small" style={{ marginBottom: 4 }}>
                            <span className="muted">{bar.label}</span>
                            <strong className="mono">{bar.valueText}</strong>
                          </div>
                          <div className="cip-metric-bar-track">
                            <div
                              className={`cip-metric-bar-fill ${bar.tone}`}
                              style={{ width: `${bar.pct}%` }}
                            />
                          </div>
                        </div>
                      ))}
                      {selectedAsset?.width && selectedAsset?.height && (
                        <div className="row-between small">
                          <span className="muted">Resolution</span>
                          <strong className="mono">
                            {selectedAsset.width} × {selectedAsset.height} px
                          </strong>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="small muted" style={{ margin: 0 }}>
                    No quality run recorded for this asset yet.
                  </p>
                )}
              </Card>

              <Card>
                <SectionHeading
                  title="Controlled restoration"
                  action={<StatusPill tone="info">DERIVATIVE ONLY</StatusPill>}
                />
                <div className="stack">
                  <div className="ml-field" style={{ minWidth: 0 }}>
                    <label htmlFor={`${uid}-rp`}>Restoration Profile</label>
                    <select
                      id={`${uid}-rp`}
                      value={selectedRestorationProfileId}
                      onChange={(e) => setSelectedRestorationProfileId(e.target.value)}
                    >
                      {restorationProfiles
                        .filter((p) => p.status === 'active')
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} v{p.version}{' '}
                            {p.allowed_for_quantitative_measurement
                              ? '(Metrology Validated)'
                              : '(Visual review)'}
                          </option>
                        ))}
                    </select>
                  </div>

                  {canWrite && (
                    <Button
                      variant="primary"
                      size="md"
                      onClick={() => void handleRunRestoration()}
                      disabled={busy || !selectedAssetId || !selectedRestorationProfileId}
                    >
                      Run Controlled Restoration
                    </Button>
                  )}

                  {restorations.length > 0 && (
                    <p className="small muted" style={{ margin: 0 }}>
                      {restorations.length} versioned restoration run(s) recorded for this asset.
                    </p>
                  )}
                </div>
              </Card>

              <DarkHighlightCard>
                <div className="cip-eyebrow" style={{ color: 'var(--cip-brand-300)' }}>
                  SOURCE PROTECTION
                </div>
                <h2 className="cip-h2" style={{ margin: '8px 0 0 0' }}>
                  Original media is never overwritten.
                </h2>
                <p className="small" style={{ color: 'var(--cip-ink-100)', margin: '8px 0 0 0' }}>
                  Controlled restoration writes a new derivative linked to the immutable original,
                  recording the profile version, SHA-256 hash, parameters, and timestamp in
                  provenance.
                </p>
              </DarkHighlightCard>
            </div>
          </div>

          {canAdmin && (
            <Card>
              <SectionHeading title="Immutable Profile Registry (Publish New Version Only)" />
              <div className="stack">
                <form
                  className="ml-inline-form"
                  onSubmit={(e) => void handlePublishQualityProfile(e)}
                >
                  <div className="ml-field">
                    <label htmlFor={`${uid}-new-qp-name`}>New Quality Profile Name</label>
                    <input
                      id={`${uid}-new-qp-name`}
                      type="text"
                      placeholder="e.g. strict-lab"
                      value={newQpName}
                      onChange={(e) => setNewQpName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="ml-field">
                    <label htmlFor={`${uid}-new-qp-lap`}>Min Laplacian Warn</label>
                    <input
                      id={`${uid}-new-qp-lap`}
                      type="number"
                      value={newQpLapWarn}
                      onChange={(e) => setNewQpLapWarn(e.target.value)}
                      required
                    />
                  </div>
                  <Button type="submit" variant="secondary" size="md" disabled={busy}>
                    Publish Quality Version
                  </Button>
                </form>

                <form
                  className="ml-inline-form"
                  onSubmit={(e) => void handlePublishRestorationProfile(e)}
                >
                  <div className="ml-field">
                    <label htmlFor={`${uid}-new-rp-name`}>New Restoration Profile Name</label>
                    <input
                      id={`${uid}-new-rp-name`}
                      type="text"
                      placeholder="e.g. lab-clahe"
                      value={newRpName}
                      onChange={(e) => setNewRpName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="ml-field">
                    <label htmlFor={`${uid}-new-rp-op`}>Restoration Operation</label>
                    <select
                      id={`${uid}-new-rp-op`}
                      value={newRpOp}
                      onChange={(e) => setNewRpOp(e.target.value as RestorationOperation)}
                    >
                      <option value="denoise_bilateral">denoise_bilateral</option>
                      <option value="clahe_contrast">clahe_contrast</option>
                      <option value="unsharp_mask">unsharp_mask</option>
                      <option value="illumination_normalize">illumination_normalize</option>
                      <option value="white_balance_grayworld">white_balance_grayworld</option>
                    </select>
                  </div>
                  <Button type="submit" variant="secondary" size="md" disabled={busy}>
                    Publish Restoration Version
                  </Button>
                </form>

                <ul className="ml-list">
                  {qualityProfiles
                    .filter((p) => p.workspace_id === workspaceId)
                    .map((p) => (
                      <li key={p.id} className="ml-list-row small">
                        <span>
                          QP <strong>{p.name}</strong> v{p.version} ({p.status})
                        </span>
                        {p.status === 'active' && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleDeprecateQualityProfile(p.id)}
                            disabled={busy}
                          >
                            Deprecate
                          </Button>
                        )}
                      </li>
                    ))}
                  {restorationProfiles
                    .filter((p) => p.workspace_id === workspaceId)
                    .map((p) => (
                      <li key={p.id} className="ml-list-row small">
                        <span>
                          RP <strong>{p.name}</strong> v{p.version} ({p.status})
                        </span>
                        {p.status === 'active' && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleDeprecateRestorationProfile(p.id)}
                            disabled={busy}
                          >
                            Deprecate
                          </Button>
                        )}
                      </li>
                    ))}
                </ul>
              </div>
            </Card>
          )}
        </>
      )}
    </section>
  );
}
