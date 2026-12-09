import type {
  MediaAsset,
  QualityAssessment,
  QualityProfile,
  RestorationOperation,
  RestorationProfile,
  RestorationRun,
  WorkspaceRole
} from '@camera-intel/api-contracts';
import { type FormEvent, useCallback, useEffect, useId, useMemo, useState } from 'react';
import { WipeCompareViewer } from '../components/WipeCompareViewer.js';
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
  userRole: WorkspaceRole;
  assets: MediaAsset[];
  onDerivativesChanged?: () => Promise<void> | void;
}

const VERDICT_BADGES: Record<string, { label: string; cls: string }> = {
  pass: { label: 'PASS', cls: 'ml-pill-ok' },
  warn: { label: 'WARN', cls: 'ml-pill-warn' },
  fail: { label: 'FAIL', cls: 'ml-pill-danger' }
};

function getRestorationOperationLabel(profiles: RestorationProfile[], run: RestorationRun): string {
  const profile = profiles.find((p) => p.id === run.restoration_profile_id);
  const ops = profile?.operations_schema.operations;
  if (Array.isArray(ops) && ops.length > 0) {
    return ops.map(String).join(' + ');
  }
  return profile?.name ?? run.algorithm_version;
}

export function QualityRestorationPanel({
  workspaceId,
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
      if (prev && verifiedImages.some((a) => a.id === prev)) return prev;
      return verifiedImages[0]?.id ?? '';
    });
  }, [verifiedImages]);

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

  return (
    <section className="card media-library-panel" aria-label="Quality and Restoration Workbench">
      <div className="row-between">
        <div>
          <h2>Quality Assessment &amp; Controlled Restoration Workbench</h2>
          <p className="ml-muted small">
            Versioned immutable profiles (`quality_profiles`, `restoration_profiles`), classical CV
            diagnostics, side-by-side restoration preview, and quantitative metrology guardrails.
          </p>
        </div>
      </div>

      {error && (
        <div className="ml-alert ml-alert-error" role="alert">
          {error}
        </div>
      )}
      {notice && <p className="ml-notice">{notice}</p>}

      {verifiedImages.length === 0 ? (
        <p className="ml-muted small">
          Upload and verify at least one image asset to run quality assessment or restoration.
        </p>
      ) : (
        <div className="ml-layout">
          <div className="ml-filter-bar">
            <div className="ml-field">
              <label htmlFor={`${uid}-asset`}>Verified Image Asset</label>
              <select
                id={`${uid}-asset`}
                value={selectedAssetId}
                onChange={(e) => setSelectedAssetId(e.target.value)}
              >
                {verifiedImages.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.original_filename} ({a.width ?? '?'}x{a.height ?? '?'})
                  </option>
                ))}
              </select>
            </div>

            <div className="ml-field">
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
              <button
                type="button"
                className="ml-btn-primary"
                onClick={() => void handleRunAssessment()}
                disabled={busy || !selectedAssetId || !selectedQualityProfileId}
              >
                Run Quality Assessment
              </button>
            )}

            <div className="ml-field">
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
                        : '(Visual)'}
                    </option>
                  ))}
              </select>
            </div>

            {canWrite && (
              <button
                type="button"
                className="ml-btn-secondary"
                onClick={() => void handleRunRestoration()}
                disabled={busy || !selectedAssetId || !selectedRestorationProfileId}
              >
                Run Controlled Restoration
              </button>
            )}
          </div>

          {latestAssessment && (
            <div className="ml-subcard" data-testid="latest-quality-assessment">
              <div className="row-between">
                <h4>
                  Latest Quality Verdict:{' '}
                  <span
                    className={`ml-pill ${VERDICT_BADGES[latestAssessment.verdict]?.cls ?? 'ml-pill-neutral'}`}
                  >
                    {VERDICT_BADGES[latestAssessment.verdict]?.label ?? latestAssessment.verdict}
                  </span>
                </h4>
                <span className="ml-muted small">
                  Profile v{latestAssessment.quality_profile_version} ·{' '}
                  <code>{latestAssessment.quality_profile_sha256.slice(0, 12)}</code>
                </span>
              </div>
              <p className="ml-muted small">
                Laplacian Var: {String(latestAssessment.metrics.laplacian_var ?? '-')} · Mean
                Luminance: {String(latestAssessment.metrics.mean_luminance ?? '-')} · RMS Contrast:{' '}
                {String(latestAssessment.metrics.rms_contrast ?? '-')} · Noise Sigma:{' '}
                {String(latestAssessment.metrics.noise_sigma ?? '-')}
              </p>
              {latestAssessment.warnings.length > 0 && (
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
            </div>
          )}

          {latestRestoration && selectedAsset && (
            <div className="ml-subcard" data-testid="latest-restoration-run">
              <div className="row-between">
                <h4>
                  Controlled Restoration Comparison (v
                  {latestRestoration.restoration_profile_version})
                </h4>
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
              {latestRestoration.output_derivative_id &&
                latestRestoration.status === 'succeeded' && (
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
                )}
            </div>
          )}

          {canAdmin && (
            <div className="ml-subcard">
              <h4>Immutable Profile Registry (Publish New Version Only)</h4>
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
                <button type="submit" className="ml-btn-secondary" disabled={busy}>
                  Publish Quality Version
                </button>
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
                <button type="submit" className="ml-btn-secondary" disabled={busy}>
                  Publish Restoration Version
                </button>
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
                        <button
                          type="button"
                          className="ml-btn-secondary"
                          onClick={() => void handleDeprecateQualityProfile(p.id)}
                          disabled={busy}
                        >
                          Deprecate
                        </button>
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
                        <button
                          type="button"
                          className="ml-btn-secondary"
                          onClick={() => void handleDeprecateRestorationProfile(p.id)}
                          disabled={busy}
                        >
                          Deprecate
                        </button>
                      )}
                    </li>
                  ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
