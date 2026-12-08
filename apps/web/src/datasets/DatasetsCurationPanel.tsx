import type {
  AssetAnnotation,
  AuthorizationScopeType,
  DatasetProblemType,
  DatasetVersionDetailResponse,
  MediaAcquisitionGroup,
  MediaAsset,
  TrainingAuthorization,
  TrainingAuthorizationResolution,
  TrainingDataset,
  TrainingDatasetVersion,
  TrainingEligibilityRecord,
  WorkspaceRole
} from '@camera-intel/api-contracts';
import { type FormEvent, useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  createAssetAnnotation,
  createDatasetVersion,
  createTrainingAuthorization,
  createTrainingDataset,
  getAssetTrainingStatus,
  getDatasetVersionDetail,
  listDatasetVersions,
  listProjectDatasets,
  listProjectTrainingAuthorizations,
  publishDatasetVersion,
  resolveNearDuplicateReview,
  upsertAssetAcquisitionGroup,
  verifyAssetAnnotation,
  withdrawTrainingAuthorization
} from '../lib/api.js';

interface DatasetsCurationPanelProps {
  projectId: string;
  userRole: WorkspaceRole;
  assets: MediaAsset[];
}

export function DatasetsCurationPanel({ projectId, userRole, assets }: DatasetsCurationPanelProps) {
  const uid = useId();
  const canWrite = userRole !== 'viewer';
  const canAdmin = userRole === 'owner' || userRole === 'admin';

  const verifiedImages = useMemo(
    () =>
      assets.filter(
        (a) =>
          a.asset_kind === 'image' && a.state === 'ready' && a.verification_status === 'verified'
      ),
    [assets]
  );

  const [authorizations, setAuthorizations] = useState<TrainingAuthorization[]>([]);
  const [datasets, setDatasets] = useState<TrainingDataset[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('');
  const [versions, setVersions] = useState<TrainingDatasetVersion[]>([]);
  const [selectedVersionDetail, setSelectedVersionDetail] =
    useState<DatasetVersionDetailResponse | null>(null);

  const [selectedAssetId, setSelectedAssetId] = useState<string>('');
  const [assetStatus, setAssetStatus] = useState<{
    resolution: TrainingAuthorizationResolution;
    eligibility: TrainingEligibilityRecord;
    annotations: AssetAnnotation[];
    acquisition_group: MediaAcquisitionGroup;
  } | null>(null);

  const [scopeType, setScopeType] = useState<AuthorizationScopeType>('project');
  const [authBasis, setAuthBasis] = useState('internal_qc_consent');
  const [authSourceRef, setAuthSourceRef] = useState('sop-qc-2026-v1');
  const [annotationLabel, setAnnotationLabel] = useState('quartz');
  const [specimenId, setSpecimenId] = useState('');
  const [datasetName, setDatasetName] = useState('');
  const [problemType, setProblemType] = useState<DatasetProblemType>('classification');
  const [withdrawReason, setWithdrawReason] = useState('Consent revoked by custodian');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setSelectedAssetId((prev) => {
      if (prev && verifiedImages.some((a) => a.id === prev)) return prev;
      return verifiedImages[0]?.id ?? '';
    });
  }, [verifiedImages]);

  const loadProjectData = useCallback(async () => {
    try {
      const [authList, dsList] = await Promise.all([
        listProjectTrainingAuthorizations(projectId),
        listProjectDatasets(projectId)
      ]);
      setAuthorizations(authList);
      setDatasets(dsList);
      setSelectedDatasetId((prev) => {
        if (prev && dsList.some((d) => d.id === prev)) return prev;
        return dsList[0]?.id ?? '';
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading dataset project metadata');
    }
  }, [projectId]);

  const loadAssetTraining = useCallback(async (assetId: string) => {
    if (!assetId) {
      setAssetStatus(null);
      return;
    }
    try {
      const info = await getAssetTrainingStatus(assetId);
      setAssetStatus(info);
      setSpecimenId(info.acquisition_group.specimen_id ?? '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading asset training status');
    }
  }, []);

  const loadDatasetVersions = useCallback(async (datasetId: string) => {
    if (!datasetId) {
      setVersions([]);
      setSelectedVersionDetail(null);
      return;
    }
    try {
      const res = await listDatasetVersions(datasetId);
      setVersions(res.versions);
      if (res.versions[0]) {
        const detail = await getDatasetVersionDetail(res.versions[0].id);
        setSelectedVersionDetail(detail);
      } else {
        setSelectedVersionDetail(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading dataset versions');
    }
  }, []);

  useEffect(() => {
    void loadProjectData();
  }, [loadProjectData]);

  useEffect(() => {
    void loadAssetTraining(selectedAssetId);
  }, [loadAssetTraining, selectedAssetId]);

  useEffect(() => {
    void loadDatasetVersions(selectedDatasetId);
  }, [loadDatasetVersions, selectedDatasetId]);

  async function handleGrantAuthorization(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await createTrainingAuthorization(projectId, {
        scope_type: scopeType,
        ...(scopeType === 'project' ? { target_project_id: projectId } : {}),
        ...(scopeType === 'asset' && selectedAssetId ? { target_asset_id: selectedAssetId } : {}),
        authorized_basis: authBasis.trim(),
        source_reference: authSourceRef.trim(),
        allowed_purposes: ['model_training']
      });
      setNotice(`Granted ${created.scope_type} authorization ${created.id}`);
      await loadProjectData();
      if (selectedAssetId) await loadAssetTraining(selectedAssetId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed granting authorization');
    } finally {
      setBusy(false);
    }
  }

  async function handleWithdrawAuthorization(authId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await withdrawTrainingAuthorization(authId, {
        withdrawal_reason: withdrawReason.trim() || 'Revoked via workbench'
      });
      setNotice(
        `Withdrew authorization ${res.authorization.id} (affected published versions: ${res.affected_dataset_version_ids.length})`
      );
      await loadProjectData();
      if (selectedAssetId) await loadAssetTraining(selectedAssetId);
      if (selectedDatasetId) await loadDatasetVersions(selectedDatasetId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed withdrawing authorization');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAnnotation(e: FormEvent) {
    e.preventDefault();
    if (!selectedAssetId || !annotationLabel.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await createAssetAnnotation(selectedAssetId, {
        annotation_type: 'classification',
        source_origin: 'human',
        payload: { label: annotationLabel.trim() }
      });
      await verifyAssetAnnotation(created.id, 'approved');
      if (specimenId.trim()) {
        await upsertAssetAcquisitionGroup(selectedAssetId, {
          specimen_id: specimenId.trim()
        });
      }
      setNotice(
        `Saved & approved classification "${annotationLabel.trim()}" (v${created.current_version})`
      );
      await loadAssetTraining(selectedAssetId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed saving annotation');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateDataset(e: FormEvent) {
    e.preventDefault();
    if (!datasetName.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const ds = await createTrainingDataset(projectId, {
        name: datasetName.trim(),
        problem_type: problemType
      });
      setDatasetName('');
      setNotice(`Created dataset ${ds.name}`);
      await loadProjectData();
      setSelectedDatasetId(ds.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed creating dataset');
    } finally {
      setBusy(false);
    }
  }

  async function handleBuildDraftVersion() {
    if (!selectedDatasetId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const detail = await createDatasetVersion(selectedDatasetId, {});
      setSelectedVersionDetail(detail);
      setNotice(`Built draft dataset version v${detail.version.version}`);
      await loadDatasetVersions(selectedDatasetId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed building draft dataset version');
    } finally {
      setBusy(false);
    }
  }

  async function handleResolveNearDup(
    reviewId: string,
    resolution: 'confirmed_same_group' | 'confirmed_distinct'
  ) {
    setBusy(true);
    setError(null);
    try {
      const detail = await resolveNearDuplicateReview(reviewId, {
        resolution_status: resolution,
        rationale: `Resolved as ${resolution} in Dataset Workbench`
      });
      setSelectedVersionDetail(detail);
      setNotice(`Near-duplicate review updated (${resolution})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed resolving near-duplicate review');
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishVersion(versionId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const detail = await publishDatasetVersion(versionId);
      setSelectedVersionDetail(detail);
      setNotice(
        `Published immutable snapshot v${detail.version.version} (${detail.version.snapshot_sha256?.slice(0, 12) ?? ''})`
      );
      await loadDatasetVersions(selectedDatasetId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed publishing dataset version');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card media-library-panel" aria-label="Dataset Curation Workbench">
      <div className="row-between">
        <div>
          <h2>Dataset Curation, Split Management &amp; Leakage Prevention Workbench</h2>
          <p className="ml-muted small">
            Authoritative training permissions (<code>retention_mode = training_enabled</code> does
            not grant permission on its own), verified annotations on originals, group-aware splits,
            and immutable <code>snapshot_sha256</code> manifests with separate compliance events.
          </p>
        </div>
      </div>

      {error && (
        <div className="ml-alert ml-alert-error" role="alert">
          {error}
        </div>
      )}
      {notice && <p className="ml-notice">{notice}</p>}

      <div className="ml-layout">
        <div className="ml-subcard">
          <h4>1. Training Authorizations &amp; Provenance</h4>
          {canAdmin && (
            <form className="ml-inline-form" onSubmit={(e) => void handleGrantAuthorization(e)}>
              <div className="ml-field">
                <label htmlFor={`${uid}-auth-scope`}>Scope</label>
                <select
                  id={`${uid}-auth-scope`}
                  value={scopeType}
                  onChange={(e) => setScopeType(e.target.value as AuthorizationScopeType)}
                >
                  <option value="project">project</option>
                  <option value="asset">asset</option>
                </select>
              </div>
              <div className="ml-field">
                <label htmlFor={`${uid}-auth-basis`}>Authorized Basis</label>
                <input
                  id={`${uid}-auth-basis`}
                  type="text"
                  value={authBasis}
                  onChange={(e) => setAuthBasis(e.target.value)}
                  required
                />
              </div>
              <div className="ml-field">
                <label htmlFor={`${uid}-auth-source`}>Source Reference</label>
                <input
                  id={`${uid}-auth-source`}
                  type="text"
                  value={authSourceRef}
                  onChange={(e) => setAuthSourceRef(e.target.value)}
                  required
                />
              </div>
              <button type="submit" className="ml-btn-primary" disabled={busy}>
                Grant Authorization
              </button>
            </form>
          )}

          {canAdmin && authorizations.length > 0 && (
            <div className="ml-field">
              <label htmlFor={`${uid}-withdraw-reason`}>Withdrawal Reason</label>
              <input
                id={`${uid}-withdraw-reason`}
                type="text"
                value={withdrawReason}
                onChange={(e) => setWithdrawReason(e.target.value)}
              />
            </div>
          )}

          <ul className="ml-list">
            {authorizations.map((a) => (
              <li key={a.id} className="ml-list-row small">
                <span>
                  <code>{a.scope_type}</code> · <strong>{a.authorized_basis}</strong> (
                  {a.source_reference}) ·{' '}
                  <span
                    className={`ml-pill ${a.status === 'active' ? 'ml-pill-ok' : 'ml-pill-danger'}`}
                  >
                    {a.status}
                  </span>
                </span>
                {canAdmin && a.status === 'active' && (
                  <button
                    type="button"
                    className="ml-btn-danger"
                    onClick={() => void handleWithdrawAuthorization(a.id)}
                    disabled={busy}
                  >
                    Withdraw
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>

        <div className="ml-subcard">
          <h4>2. Asset Eligibility, Annotation &amp; Acquisition Grouping</h4>
          {verifiedImages.length === 0 ? (
            <p className="ml-muted small">No verified image assets in project.</p>
          ) : (
            <>
              <div className="ml-filter-bar">
                <div className="ml-field">
                  <label htmlFor={`${uid}-asset`}>Verified Original Asset</label>
                  <select
                    id={`${uid}-asset`}
                    value={selectedAssetId}
                    onChange={(e) => setSelectedAssetId(e.target.value)}
                  >
                    {verifiedImages.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.original_filename} (retention: {a.retention_mode})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {assetStatus && (
                <p className="ml-muted small">
                  Eligibility: <strong>{assetStatus.eligibility.status}</strong> (
                  {assetStatus.eligibility.reason}) · Group:{' '}
                  <code>{assetStatus.acquisition_group.acquisition_group_key}</code> (
                  {assetStatus.acquisition_group.grouping_source})
                </p>
              )}

              {canWrite && (
                <form className="ml-inline-form" onSubmit={(e) => void handleSaveAnnotation(e)}>
                  <div className="ml-field">
                    <label htmlFor={`${uid}-ann-label`}>Classification Label</label>
                    <input
                      id={`${uid}-ann-label`}
                      type="text"
                      value={annotationLabel}
                      onChange={(e) => setAnnotationLabel(e.target.value)}
                      required
                    />
                  </div>
                  <div className="ml-field">
                    <label htmlFor={`${uid}-specimen`}>Specimen ID (optional)</label>
                    <input
                      id={`${uid}-specimen`}
                      type="text"
                      value={specimenId}
                      onChange={(e) => setSpecimenId(e.target.value)}
                    />
                  </div>
                  <button type="submit" className="ml-btn-secondary" disabled={busy}>
                    Save &amp; Approve Annotation
                  </button>
                </form>
              )}
            </>
          )}
        </div>

        <div className="ml-subcard">
          <h4>3. Dataset Versions, Immutable Snapshot &amp; Compliance</h4>
          {canWrite && (
            <form className="ml-inline-form" onSubmit={(e) => void handleCreateDataset(e)}>
              <div className="ml-field">
                <label htmlFor={`${uid}-ds-name`}>New Dataset Name</label>
                <input
                  id={`${uid}-ds-name`}
                  type="text"
                  placeholder="e.g. quartz-qc-v1"
                  value={datasetName}
                  onChange={(e) => setDatasetName(e.target.value)}
                  required
                />
              </div>
              <div className="ml-field">
                <label htmlFor={`${uid}-ds-type`}>Problem Type</label>
                <select
                  id={`${uid}-ds-type`}
                  value={problemType}
                  onChange={(e) => setProblemType(e.target.value as DatasetProblemType)}
                >
                  <option value="classification">classification</option>
                  <option value="detection">detection</option>
                  <option value="segmentation">segmentation</option>
                  <option value="quality">quality</option>
                  <option value="regression">regression</option>
                </select>
              </div>
              <button type="submit" className="ml-btn-primary" disabled={busy}>
                Create Dataset
              </button>
            </form>
          )}

          {datasets.length > 0 && (
            <div className="ml-filter-bar">
              <div className="ml-field">
                <label htmlFor={`${uid}-ds-select`}>Selected Dataset</label>
                <select
                  id={`${uid}-ds-select`}
                  value={selectedDatasetId}
                  onChange={(e) => setSelectedDatasetId(e.target.value)}
                >
                  {datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.problem_type})
                    </option>
                  ))}
                </select>
              </div>
              {canWrite && (
                <button
                  type="button"
                  className="ml-btn-secondary"
                  onClick={() => void handleBuildDraftVersion()}
                  disabled={busy || !selectedDatasetId}
                >
                  Build Draft Version
                </button>
              )}
            </div>
          )}

          {versions.length > 0 && (
            <ul className="ml-list">
              {versions.map((v) => (
                <li key={v.id} className="ml-list-row small">
                  <span>
                    Version <strong>v{v.version}</strong> ({v.status})
                  </span>
                  <div className="row-actions">
                    <button
                      type="button"
                      className="ml-btn-secondary"
                      onClick={() =>
                        void getDatasetVersionDetail(v.id).then(setSelectedVersionDetail)
                      }
                    >
                      Inspect
                    </button>
                    {canAdmin && v.status === 'draft' && (
                      <button
                        type="button"
                        className="ml-btn-primary"
                        onClick={() => void handlePublishVersion(v.id)}
                        disabled={busy}
                      >
                        Publish Snapshot
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {selectedVersionDetail && (
            <div className="ml-subcard" data-testid="dataset-version-detail">
              <p className="small">
                <strong>
                  {selectedVersionDetail.dataset.name} v{selectedVersionDetail.version.version}
                </strong>{' '}
                · Status: <code>{selectedVersionDetail.version.status}</code> · Snapshot SHA-256:{' '}
                <code data-testid="dataset-snapshot-hash">
                  {selectedVersionDetail.version.snapshot_sha256 ?? 'unpublished'}
                </code>
              </p>
              {selectedVersionDetail.version.compliance_status && (
                <p className="small">
                  Compliance State:{' '}
                  <span
                    data-testid="dataset-compliance-state"
                    className={`ml-pill ${
                      selectedVersionDetail.version.compliance_status.compliance_state === 'clean'
                        ? 'ml-pill-ok'
                        : 'ml-pill-danger'
                    }`}
                  >
                    {selectedVersionDetail.version.compliance_status.compliance_state}
                  </span>{' '}
                  (affected: {selectedVersionDetail.version.compliance_status.withdrawn_asset_count}
                  )
                </p>
              )}
              <p className="ml-muted small">
                Samples: {selectedVersionDetail.samples.filter((s) => s.split !== null).length}{' '}
                active /{' '}
                {selectedVersionDetail.samples.filter((s) => s.excluded_reason !== null).length}{' '}
                excluded
              </p>

              {selectedVersionDetail.near_duplicate_reviews.length > 0 && (
                <ul className="ml-list">
                  {selectedVersionDetail.near_duplicate_reviews.map((rev) => (
                    <li key={rev.id} className="ml-list-row small">
                      <span>
                        Near-dup pair ({rev.left_asset_id.slice(0, 10)} ↔{' '}
                        {rev.right_asset_id.slice(0, 10)}, dist={rev.distance_score}):{' '}
                        <strong>{rev.resolution_status}</strong>
                      </span>
                      {canWrite &&
                        selectedVersionDetail.version.status === 'draft' &&
                        rev.resolution_status === 'unresolved' && (
                          <div className="row-actions">
                            <button
                              type="button"
                              className="ml-btn-secondary"
                              onClick={() =>
                                void handleResolveNearDup(rev.id, 'confirmed_same_group')
                              }
                              disabled={busy}
                            >
                              Merge Same Group
                            </button>
                            <button
                              type="button"
                              className="ml-btn-secondary"
                              onClick={() =>
                                void handleResolveNearDup(rev.id, 'confirmed_distinct')
                              }
                              disabled={busy}
                            >
                              Mark Distinct
                            </button>
                          </div>
                        )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
