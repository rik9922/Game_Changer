import type {
  AnalysisJob,
  EndToEndLineageResponse,
  MediaAsset,
  ModelDeployment,
  ModelDeploymentEvent,
  TaskPackSummary,
  TaskPackVersion,
  TrainedModelSummary,
  WorkspaceRole
} from '@camera-intel/api-contracts';
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import {
  Button,
  Card,
  DarkHighlightCard,
  MetricCard,
  SectionHeading,
  StatusPill
} from '../components/ui/index.js';
import {
  createAnalysisJob,
  deployModelToTaskPack,
  getResultLineage,
  listModelDeployments,
  listProjectAnalysisJobs,
  listTaskPackVersions,
  listTrainedModels,
  rollbackModelDeployment,
  runDeployedInferenceForJob,
  transitionModelLifecycle
} from '../lib/api.js';

interface DeploymentsLineagePanelProps {
  workspaceId: string;
  projectId: string;
  userRole: WorkspaceRole;
  assets: MediaAsset[];
  taskPacks: TaskPackSummary[];
  view?: 'all' | 'governance' | 'deployment' | 'inference';
}

export function DeploymentsLineagePanel({
  workspaceId,
  projectId,
  userRole,
  assets,
  taskPacks,
  view = 'all'
}: DeploymentsLineagePanelProps) {
  const uid = useId();
  const canAdmin = userRole === 'owner' || userRole === 'admin';
  const canWrite = userRole !== 'viewer';

  const [models, setModels] = useState<TrainedModelSummary[]>([]);
  const [deployments, setDeployments] = useState<ModelDeployment[]>([]);
  const [events, setEvents] = useState<ModelDeploymentEvent[]>([]);
  const [packVersionsByPack, setPackVersionsByPack] = useState<Record<string, TaskPackVersion[]>>(
    {}
  );
  const [jobs, setJobs] = useState<AnalysisJob[]>([]);

  const [selectedTaskPackId, setSelectedTaskPackId] = useState('');
  const [selectedTaskPackVersionId, setSelectedTaskPackVersionId] = useState('');
  const [selectedModelId, setSelectedModelId] = useState('');
  const [scopeToWorkspace, setScopeToWorkspace] = useState(true);
  const [governanceRationale, setGovernanceRationale] = useState(
    'Verified evaluation metrics and checksum integrity for local deployment.'
  );
  const [deployRationale, setDeployRationale] = useState(
    'Bind approved model version to exact Task Pack version.'
  );
  const [abstentionThresholdInput, setAbstentionThresholdInput] = useState('0.60');
  const [rollbackTargetByDep, setRollbackTargetByDep] = useState<Record<string, string>>({});

  const [selectedAssetId, setSelectedAssetId] = useState('');
  const [selectedResultId, setSelectedResultId] = useState('');
  const [lineage, setLineage] = useState<EndToEndLineageResponse | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const readyAssets = assets.filter((a) => a.state === 'ready');
  const completedJobsWithResult = jobs.filter((j) => j.result_id !== null);
  const deployableModels = models.filter(
    (m) => m.lifecycle_status === 'approved' || m.lifecycle_status === 'deployed'
  );

  const refreshData = useCallback(async () => {
    try {
      const [modelList, depData, jobList] = await Promise.all([
        listTrainedModels(false),
        listModelDeployments(),
        listProjectAnalysisJobs(projectId)
      ]);
      setModels(modelList);
      setDeployments(depData.deployments);
      setEvents(depData.events);
      setJobs(jobList);

      const versionMap: Record<string, TaskPackVersion[]> = {};
      await Promise.all(
        taskPacks.map(async (tp) => {
          const versions = await listTaskPackVersions(tp.id);
          versionMap[tp.id] = versions;
        })
      );
      setPackVersionsByPack(versionMap);

      const ready = assets.filter((a) => a.state === 'ready');

      setSelectedModelId((prev) => {
        if (prev && modelList.some((m) => m.id === prev)) return prev;
        const preferred =
          modelList.find(
            (m) => m.lifecycle_status === 'approved' || m.lifecycle_status === 'deployed'
          ) ?? modelList[0];
        return preferred?.id ?? '';
      });

      setSelectedTaskPackId((prev) => {
        const chosenPackId =
          prev && taskPacks.some((tp) => tp.id === prev) ? prev : (taskPacks[0]?.id ?? '');
        const packVersions = chosenPackId ? (versionMap[chosenPackId] ?? []) : [];
        setSelectedTaskPackVersionId((prevVer) => {
          if (prevVer && packVersions.some((v) => v.id === prevVer)) return prevVer;
          return packVersions[0]?.id ?? '';
        });
        return chosenPackId;
      });

      const firstReadyAsset = ready[0]?.id ?? '';
      setSelectedAssetId((prev) => {
        if (prev && ready.some((a) => a.id === prev)) return prev;
        return firstReadyAsset;
      });

      const firstResultId = jobList.find((j) => j.result_id)?.result_id ?? '';
      setSelectedResultId((prev) => {
        if (prev && jobList.some((j) => j.result_id === prev)) return prev;
        return firstResultId;
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed loading model governance & deployments'
      );
    }
  }, [projectId, taskPacks, assets]);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  useEffect(() => {
    const versions = selectedTaskPackId ? (packVersionsByPack[selectedTaskPackId] ?? []) : [];
    if (!versions.some((v) => v.id === selectedTaskPackVersionId)) {
      setSelectedTaskPackVersionId(versions[0]?.id ?? '');
    }
  }, [selectedTaskPackId, packVersionsByPack, selectedTaskPackVersionId]);

  async function handleLifecycleDecision(
    modelId: string,
    decision: 'approve' | 'reject' | 'deprecate'
  ) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await transitionModelLifecycle(modelId, {
        decision,
        rationale: governanceRationale.trim() || `Lifecycle decision: ${decision}`
      });
      setNotice(
        `Model ${updated.name} ${updated.version} transitioned to ${updated.lifecycle_status}.`
      );
      await refreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lifecycle transition failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeploy(e: FormEvent) {
    e.preventDefault();
    if (!selectedTaskPackId || !selectedTaskPackVersionId || !selectedModelId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const parsedThreshold = abstentionThresholdInput.trim()
        ? Number(abstentionThresholdInput.trim())
        : null;
      const res = await deployModelToTaskPack({
        workspace_id: scopeToWorkspace ? workspaceId : null,
        task_pack_id: selectedTaskPackId,
        task_pack_version_id: selectedTaskPackVersionId,
        model_artifact_id: selectedModelId,
        ...(parsedThreshold !== null && Number.isFinite(parsedThreshold)
          ? { abstention_threshold: Math.max(0, Math.min(1, parsedThreshold)) }
          : {}),
        rationale: deployRationale.trim() || 'Promoted model to Task Pack.'
      });
      setNotice(
        `Deployed ${res.model.name} (${res.deployment.model_version}) to ${res.deployment.task_pack_id}.`
      );
      await refreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deployment failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleRollback(deploymentId: string) {
    const targetModelId =
      rollbackTargetByDep[deploymentId] ??
      deployableModels.find(
        (m) => m.id !== deployments.find((d) => d.id === deploymentId)?.model_artifact_id
      )?.id ??
      '';
    if (!targetModelId) {
      setError('Select a target approved/deployed model to roll back to.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await rollbackModelDeployment(deploymentId, {
        target_model_artifact_id: targetModelId,
        rationale: deployRationale.trim() || 'Operator rollback via governance console.'
      });
      setNotice(`Rolled back deployment ${res.rolled_back_deployment.id} -> ${res.deployment.id}.`);
      await refreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rollback failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateAndRunDeployed() {
    if (!selectedTaskPackId || !selectedTaskPackVersionId || !selectedAssetId) {
      setError('Select a Task Pack, version, and verified ready asset.');
      return;
    }
    const versions = packVersionsByPack[selectedTaskPackId] ?? [];
    const tpv = versions.find((v) => v.id === selectedTaskPackVersionId);
    if (!tpv) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const job = await createAnalysisJob(projectId, {
        task_pack_id: selectedTaskPackId,
        task_pack_version: tpv.version,
        input_asset_ids: [selectedAssetId]
      });
      const executed = await runDeployedInferenceForJob(job.id);
      setSelectedResultId(executed.result.id);
      const lineageResp = await getResultLineage(executed.result.id);
      setLineage(lineageResp);
      setNotice(
        `Deployed inference succeeded via ${executed.deployment.model_version} -> result ${executed.result.id}.`
      );
      await refreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deployed inference execution failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleRunExistingQueuedJob(jobId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const executed = await runDeployedInferenceForJob(jobId);
      setSelectedResultId(executed.result.id);
      const lineageResp = await getResultLineage(executed.result.id);
      setLineage(lineageResp);
      setNotice(`Executed queued job ${jobId} with deployed model -> ${executed.result.id}.`);
      await refreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deployed inference failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleInspectLineage(resultId: string) {
    if (!resultId) return;
    setBusy(true);
    setError(null);
    try {
      const resp = await getResultLineage(resultId);
      setLineage(resp);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading result lineage');
    } finally {
      setBusy(false);
    }
  }

  const availableVersions = selectedTaskPackId
    ? (packVersionsByPack[selectedTaskPackId] ?? [])
    : [];
  const queuedJobs = jobs.filter((j) => j.state === 'queued');
  const activeDeployments = deployments.filter((d) => d.status === 'active');
  const activeDeployment = activeDeployments[0] ?? deployments[0] ?? null;

  return (
    <section className="cip-page-stack" data-testid="deployments-lineage-panel">
      {view === 'all' && (
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h2>P19 Model Governance, Deployments &amp; Lineage</h2>
            <p className="muted small">
              Approve evaluated local weights, bind exact Task Pack versions, execute live deployed
              inference, and inspect cryptographic provenance from original capture to prediction.
            </p>
          </div>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => void refreshData()}
          >
            Refresh Governance
          </button>
        </div>
      )}

      {view === 'deployment' && (
        <div className="cip-page-stack">
          <DarkHighlightCard>
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 16 }}>
              <div>
                <div className="cip-eyebrow" style={{ color: 'var(--cip-brand-300)' }}>
                  ACTIVE DEPLOYMENT
                </div>
                <h2 className="cip-h2" style={{ color: '#FFFFFF', margin: '8px 0 6px 0' }}>
                  {activeDeployment
                    ? `${activeDeployment.task_pack_id} · Model ${activeDeployment.model_version}`
                    : 'No active model deployment bound'}
                </h2>
                <div className="row">
                  <StatusPill tone={activeDeployment?.status === 'active' ? 'success' : 'warning'}>
                    {activeDeployment ? activeDeployment.status.toUpperCase() : 'UNBOUND'}
                  </StatusPill>
                  {activeDeployment && (
                    <span className="small mono" style={{ color: 'var(--cip-ink-100)' }}>
                      model sha256:{activeDeployment.model_sha256.slice(0, 12)} · manifest:
                      {activeDeployment.task_pack_manifest_sha256.slice(0, 12)}
                    </span>
                  )}
                </div>
              </div>

              {activeDeployment &&
                canAdmin &&
                activeDeployment.status === 'active' &&
                Boolean(activeDeployment.previous_deployment_id) && (
                  <Button
                    variant="secondary"
                    size="md"
                    disabled={busy}
                    onClick={() => void handleRollback(activeDeployment.id)}
                  >
                    Rollback
                  </Button>
                )}
            </div>
          </DarkHighlightCard>

          <div className="cip-kpi-grid">
            <MetricCard
              label="Active bindings"
              value={activeDeployments.length}
              detail={`${deployments.length} historical bindings`}
              detailTone="success"
            />
            <MetricCard
              label="Rolled back"
              value={deployments.filter((d) => d.status === 'rolled_back').length}
              detail="Append-only deployment log"
              detailTone="muted"
            />
            <MetricCard
              label="Approved models"
              value={
                models.filter(
                  (m) => m.lifecycle_status === 'approved' || m.lifecycle_status === 'deployed'
                ).length
              }
              detail={`${models.length} models in registry`}
              detailTone="success"
            />
            <MetricCard
              label="Audit events"
              value={events.length}
              detail="Immutable deployment trail"
              detailTone="muted"
            />
          </div>

          <div className="cip-detail-two-col">
            <Card>
              <SectionHeading title="Runtime configuration" />
              {activeDeployment ? (
                <div className="stack" style={{ gap: 8 }}>
                  <div className="row-between small">
                    <span className="muted">Task Pack binding</span>
                    <code className="mono">{activeDeployment.task_pack_id}</code>
                  </div>
                  <div className="row-between small">
                    <span className="muted">Model digest</span>
                    <code className="mono">{activeDeployment.model_sha256.slice(0, 16)}…</code>
                  </div>
                  <div className="row-between small">
                    <span className="muted">Manifest digest</span>
                    <code className="mono">
                      {activeDeployment.task_pack_manifest_sha256.slice(0, 16)}…
                    </code>
                  </div>
                  <div className="row-between small">
                    <span className="muted">Abstention threshold</span>
                    <strong className="mono">
                      {typeof activeDeployment.abstention_threshold === 'number'
                        ? activeDeployment.abstention_threshold.toFixed(2)
                        : 'Pack default'}
                    </strong>
                  </div>
                </div>
              ) : (
                <p className="small muted" style={{ margin: 0 }}>
                  Bind an approved model to a Task Pack version below.
                </p>
              )}
            </Card>

            <Card>
              <SectionHeading title="Governance invariants" />
              <p className="small muted" style={{ margin: 0 }}>
                Every deployed prediction preserves exact Task Pack manifest hashes, model version
                SHA-256 digests, signature verification status, and rollback ancestry.
              </p>
            </Card>
          </div>
        </div>
      )}

      {view === 'deployment' && (
        <div className="cip-page-stack">
          <DarkHighlightCard>
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 16 }}>
              <div>
                <div className="cip-eyebrow" style={{ color: 'var(--cip-brand-300)' }}>
                  ACTIVE DEPLOYMENT
                </div>
                <h2 className="cip-h2" style={{ color: '#FFFFFF', margin: '8px 0 6px 0' }}>
                  {activeDeployment
                    ? `${activeDeployment.task_pack_id} · Model ${activeDeployment.model_version}`
                    : 'No active model deployment bound'}
                </h2>
                <div className="row">
                  <StatusPill tone={activeDeployment?.status === 'active' ? 'success' : 'warning'}>
                    {activeDeployment ? activeDeployment.status.toUpperCase() : 'UNBOUND'}
                  </StatusPill>
                  {activeDeployment && (
                    <span className="small mono" style={{ color: 'var(--cip-ink-100)' }}>
                      model sha256:{activeDeployment.model_sha256.slice(0, 12)} · manifest:
                      {activeDeployment.task_pack_manifest_sha256.slice(0, 12)}
                    </span>
                  )}
                </div>
              </div>

              {activeDeployment &&
                canAdmin &&
                activeDeployment.status === 'active' &&
                Boolean(activeDeployment.previous_deployment_id) && (
                  <Button
                    variant="secondary"
                    size="md"
                    disabled={busy}
                    onClick={() => void handleRollback(activeDeployment.id)}
                  >
                    Rollback
                  </Button>
                )}
            </div>
          </DarkHighlightCard>

          <div className="cip-kpi-grid">
            <MetricCard
              label="Active bindings"
              value={activeDeployments.length}
              detail={`${deployments.length} historical bindings`}
              detailTone="success"
            />
            <MetricCard
              label="Rolled back"
              value={deployments.filter((d) => d.status === 'rolled_back').length}
              detail="Append-only deployment log"
              detailTone="muted"
            />
            <MetricCard
              label="Approved models"
              value={
                models.filter(
                  (m) => m.lifecycle_status === 'approved' || m.lifecycle_status === 'deployed'
                ).length
              }
              detail={`${models.length} models in registry`}
              detailTone="success"
            />
            <MetricCard
              label="Audit events"
              value={events.length}
              detail="Immutable deployment trail"
              detailTone="muted"
            />
          </div>

          <div className="cip-detail-two-col">
            <Card>
              <SectionHeading title="Runtime configuration" />
              {activeDeployment ? (
                <div className="stack" style={{ gap: 8 }}>
                  <div className="row-between small">
                    <span className="muted">Task Pack binding</span>
                    <code className="mono">{activeDeployment.task_pack_id}</code>
                  </div>
                  <div className="row-between small">
                    <span className="muted">Model digest</span>
                    <code className="mono">{activeDeployment.model_sha256.slice(0, 16)}…</code>
                  </div>
                  <div className="row-between small">
                    <span className="muted">Manifest digest</span>
                    <code className="mono">
                      {activeDeployment.task_pack_manifest_sha256.slice(0, 16)}…
                    </code>
                  </div>
                  <div className="row-between small">
                    <span className="muted">Abstention threshold</span>
                    <strong className="mono">
                      {typeof activeDeployment.abstention_threshold === 'number'
                        ? activeDeployment.abstention_threshold.toFixed(2)
                        : 'Pack default'}
                    </strong>
                  </div>
                </div>
              ) : (
                <p className="small muted" style={{ margin: 0 }}>
                  Bind an approved model to a Task Pack version below.
                </p>
              )}
            </Card>

            <Card>
              <SectionHeading title="Governance invariants" />
              <p className="small muted" style={{ margin: 0 }}>
                Every deployed prediction preserves exact Task Pack manifest hashes, model version
                SHA-256 digests, signature verification status, and rollback ancestry.
              </p>
            </Card>
          </div>
        </div>
      )}

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {notice && <output className="alert success">{notice}</output>}

      <div className="stack" style={{ marginTop: '1rem' }}>
        {(view === 'all' || view === 'governance') && (
          <div>
            <h3>1. Trained Model Lifecycle Governance</h3>
            <div
              className="row"
              style={{ gap: '0.5rem', alignItems: 'center', marginBottom: '0.5rem' }}
            >
              <label htmlFor={`${uid}-gov-rationale`} className="small">
                Decision Rationale
              </label>
              <input
                id={`${uid}-gov-rationale`}
                type="text"
                value={governanceRationale}
                onChange={(e) => setGovernanceRationale(e.target.value)}
                style={{ flex: 1 }}
                disabled={!canAdmin || busy}
              />
            </div>
            {models.length === 0 ? (
              <p className="muted small">
                No trained models yet. Train a model in P18 Model Studio first.
              </p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Model</th>
                      <th>Kind</th>
                      <th>Status</th>
                      <th>Signature</th>
                      <th>SHA-256</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {models.map((m) => (
                      <tr key={m.id} data-testid={`governance-model-row-${m.id}`}>
                        <td>
                          <strong>{m.name}</strong>
                          <div className="muted small">{m.version}</div>
                        </td>
                        <td>
                          <code>{m.artifact_kind}</code>
                        </td>
                        <td>
                          <span className="badge">{m.lifecycle_status}</span>
                        </td>
                        <td>
                          <code>{m.signature_status}</code>
                        </td>
                        <td>
                          <code>{m.sha256.slice(0, 12)}...</code>
                        </td>
                        <td>
                          {canAdmin ? (
                            <div className="row" style={{ gap: '0.4rem' }}>
                              {(m.lifecycle_status === 'awaiting_approval' ||
                                m.lifecycle_status === 'evaluating' ||
                                m.lifecycle_status === 'experimental' ||
                                m.lifecycle_status === 'rejected') && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  data-testid={`approve-model-${m.id}`}
                                  onClick={() => void handleLifecycleDecision(m.id, 'approve')}
                                >
                                  Approve
                                </button>
                              )}
                              {(m.lifecycle_status === 'awaiting_approval' ||
                                m.lifecycle_status === 'evaluating' ||
                                m.lifecycle_status === 'experimental') && (
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={busy}
                                  onClick={() => void handleLifecycleDecision(m.id, 'reject')}
                                >
                                  Reject
                                </button>
                              )}
                              {(m.lifecycle_status === 'approved' ||
                                m.lifecycle_status === 'deployed') && (
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={busy}
                                  onClick={() => void handleLifecycleDecision(m.id, 'deprecate')}
                                >
                                  Deprecate
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="muted small">Admin/Owner only</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {view === 'all' && <hr />}

        {(view === 'all' || view === 'deployment') && (
          <div>
            <h3>2. Exact Task Pack Deployment Binding &amp; Rollback</h3>
            <form
              onSubmit={(e) => void handleDeploy(e)}
              className="stack"
              style={{ gap: '0.5rem' }}
            >
              <div className="row" style={{ gap: '0.75rem', flexWrap: 'wrap' }}>
                <label>
                  <span className="small">Task Pack</span>
                  <select
                    value={selectedTaskPackId}
                    onChange={(e) => setSelectedTaskPackId(e.target.value)}
                    disabled={!canAdmin || busy}
                    data-testid="deploy-task-pack-select"
                  >
                    {taskPacks.map((tp) => (
                      <option key={tp.id} value={tp.id}>
                        {tp.display_name} ({tp.id})
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  <span className="small">Exact Version</span>
                  <select
                    value={selectedTaskPackVersionId}
                    onChange={(e) => setSelectedTaskPackVersionId(e.target.value)}
                    disabled={!canAdmin || busy}
                    data-testid="deploy-task-pack-version-select"
                  >
                    {availableVersions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.version} ({v.manifest_sha256.slice(0, 8)})
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  <span className="small">Approved Model</span>
                  <select
                    value={selectedModelId}
                    onChange={(e) => setSelectedModelId(e.target.value)}
                    disabled={!canAdmin || busy}
                    data-testid="deploy-model-select"
                  >
                    <option value="">-- select approved/deployed model --</option>
                    {deployableModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} {m.version} [{m.lifecycle_status}]
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  <span className="small">Abstention Threshold (0–1)</span>
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step="any"
                    value={abstentionThresholdInput}
                    onChange={(e) => setAbstentionThresholdInput(e.target.value)}
                    disabled={!canAdmin || busy}
                    style={{ width: '7rem' }}
                    data-testid="deploy-abstention-threshold"
                  />
                </label>

                <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <input
                    type="checkbox"
                    checked={scopeToWorkspace}
                    onChange={(e) => setScopeToWorkspace(e.target.checked)}
                    disabled={!canAdmin || busy}
                  />
                  <span className="small">Scope to current workspace</span>
                </label>
              </div>

              <div className="row" style={{ gap: '0.5rem', alignItems: 'center' }}>
                <input
                  type="text"
                  value={deployRationale}
                  onChange={(e) => setDeployRationale(e.target.value)}
                  placeholder="Deployment or rollback rationale"
                  style={{ flex: 1 }}
                  disabled={!canAdmin || busy}
                />
                <button
                  type="submit"
                  disabled={
                    !canAdmin ||
                    busy ||
                    !selectedTaskPackId ||
                    !selectedTaskPackVersionId ||
                    !selectedModelId
                  }
                  data-testid="deploy-model-submit"
                >
                  Deploy Model Binding
                </button>
              </div>
            </form>

            {deployments.length > 0 && (
              <div className="table-wrap" style={{ marginTop: '0.75rem' }}>
                <table>
                  <thead>
                    <tr>
                      <th>Status</th>
                      <th>Task Pack</th>
                      <th>Model Version</th>
                      <th>Model SHA-256</th>
                      <th>Manifest SHA-256</th>
                      <th>Rollback</th>
                    </tr>
                  </thead>
                  <tbody>
                    {deployments.map((d) => (
                      <tr key={d.id} data-testid={`deployment-row-${d.id}`}>
                        <td>
                          <span className="badge">{d.status}</span>
                          {typeof d.abstention_threshold === 'number' && (
                            <div className="muted small">
                              abstain &lt; {d.abstention_threshold.toFixed(2)}
                            </div>
                          )}
                        </td>
                        <td>
                          <code>{d.task_pack_id}</code>
                          <div className="muted small">{d.workspace_id ?? 'global'}</div>
                        </td>
                        <td>{d.model_version}</td>
                        <td>
                          <code>{d.model_sha256.slice(0, 12)}...</code>
                        </td>
                        <td>
                          <code>{d.task_pack_manifest_sha256.slice(0, 12)}...</code>
                        </td>
                        <td>
                          {d.status === 'active' && canAdmin && deployableModels.length > 1 ? (
                            <div className="row" style={{ gap: '0.35rem' }}>
                              <select
                                value={rollbackTargetByDep[d.id] ?? ''}
                                onChange={(e) =>
                                  setRollbackTargetByDep((prev) => ({
                                    ...prev,
                                    [d.id]: e.target.value
                                  }))
                                }
                              >
                                <option value="">Target model...</option>
                                {deployableModels
                                  .filter((m) => m.id !== d.model_artifact_id)
                                  .map((m) => (
                                    <option key={m.id} value={m.id}>
                                      {m.name} {m.version}
                                    </option>
                                  ))}
                              </select>
                              <button
                                type="button"
                                className="secondary"
                                disabled={busy}
                                onClick={() => void handleRollback(d.id)}
                              >
                                Rollback
                              </button>
                            </div>
                          ) : (
                            <span className="muted small">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {events.length > 0 && (
              <details style={{ marginTop: '0.5rem' }}>
                <summary className="small muted">
                  Deployment Audit Log ({events.length} append-only events)
                </summary>
                <ul className="small">
                  {events.slice(0, 15).map((ev) => (
                    <li key={ev.id}>
                      <code>{ev.event_type}</code> · {ev.rationale} ·{' '}
                      <span className="muted">{ev.created_at}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}

        {view === 'all' && <hr />}

        {(view === 'all' || view === 'deployment' || view === 'inference') && (
          <div>
            <h3>3. Live Deployed Inference &amp; End-to-End Lineage Explorer</h3>
            <div
              className="row"
              style={{ gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}
            >
              <label>
                <span className="small">Verified Ready Asset</span>
                <select
                  value={selectedAssetId}
                  onChange={(e) => setSelectedAssetId(e.target.value)}
                  disabled={!canWrite || busy}
                  data-testid="deployed-inference-asset-select"
                >
                  {readyAssets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.original_filename} ({a.id.slice(0, 8)})
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                disabled={!canWrite || busy || !selectedAssetId || !selectedTaskPackVersionId}
                data-testid="run-deployed-inference-btn"
                onClick={() => void handleCreateAndRunDeployed()}
              >
                Create Job &amp; Run Deployed Inference
              </button>

              {queuedJobs.length > 0 && (
                <div className="row" style={{ gap: '0.35rem' }}>
                  {queuedJobs.slice(0, 2).map((qj) => (
                    <button
                      key={qj.id}
                      type="button"
                      className="secondary"
                      disabled={!canWrite || busy}
                      onClick={() => void handleRunExistingQueuedJob(qj.id)}
                    >
                      Run Queued {qj.id.slice(0, 8)}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div
              className="row"
              style={{ gap: '0.5rem', marginTop: '0.75rem', alignItems: 'center' }}
            >
              <label htmlFor={`${uid}-lineage-res`} className="small">
                Inspect Result Lineage
              </label>
              <select
                id={`${uid}-lineage-res`}
                value={selectedResultId}
                onChange={(e) => setSelectedResultId(e.target.value)}
                data-testid="lineage-result-select"
              >
                <option value="">-- select completed result --</option>
                {completedJobsWithResult.map((j) => (
                  <option key={j.result_id ?? j.id} value={j.result_id ?? ''}>
                    {j.result_id} ({j.task_pack_id} {j.task_pack_version})
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="secondary"
                disabled={busy || !selectedResultId}
                data-testid="inspect-lineage-btn"
                onClick={() => void handleInspectLineage(selectedResultId)}
              >
                Load Lineage
              </button>
            </div>

            {lineage && (
              <div
                className="cip-card cip-card-pad-default"
                style={{ marginTop: '0.75rem', background: 'var(--cip-surface-secondary)' }}
                data-testid="lineage-explorer-card"
              >
                <h4 style={{ marginTop: 0 }}>
                  Result Lineage: <code>{lineage.result.id}</code>
                </h4>
                <div className="small stack" style={{ gap: '0.35rem' }}>
                  <div>
                    <strong>Prediction Payload:</strong>{' '}
                    <code>{JSON.stringify(lineage.result.payload)}</code>
                  </div>
                  <div>
                    <strong>Task Pack Binding:</strong>{' '}
                    <code>{lineage.task_pack.task_pack_id}</code> v
                    {lineage.task_pack.task_pack_version} · manifest SHA-256:{' '}
                    <code>{lineage.task_pack.task_pack_manifest_sha256 ?? 'none'}</code>
                  </div>
                  <div>
                    <strong>Historical Model Snapshot:</strong>{' '}
                    {lineage.historical_model_snapshot ? (
                      <>
                        <code>{lineage.historical_model_snapshot.model_name}</code> v
                        {lineage.historical_model_snapshot.model_version} · model SHA-256:{' '}
                        <code>{lineage.historical_model_snapshot.model_sha256}</code> · sig:{' '}
                        <code>{lineage.historical_model_snapshot.model_signature_status}</code>
                      </>
                    ) : (
                      <span>builtin adapter</span>
                    )}
                  </div>
                  <div>
                    <strong>Dataset Version:</strong>{' '}
                    {lineage.dataset_version ? (
                      <>
                        v{lineage.dataset_version.version} · snapshot SHA-256:{' '}
                        <code>{lineage.dataset_version.snapshot_sha256}</code>
                      </>
                    ) : (
                      <span>none</span>
                    )}
                  </div>
                  <div>
                    <strong>Training Run:</strong>{' '}
                    {lineage.training_run ? (
                      <>
                        backend <code>{lineage.training_run.backend_used}</code> · seed{' '}
                        {lineage.training_run.seed} · epochs{' '}
                        {lineage.training_run.epoch_metrics.length}
                      </>
                    ) : (
                      <span>none</span>
                    )}
                  </div>
                  <div>
                    <strong>Source Media ({lineage.source_media.length}):</strong>{' '}
                    {lineage.source_media
                      .map(
                        (sm) =>
                          `${sm.original_filename} (${sm.sha256.slice(0, 10)}.../${sm.integrity_status})`
                      )
                      .join(', ')}
                  </div>
                  <div>
                    <strong>Provenance Manifest SHA-256:</strong>{' '}
                    <code>{lineage.provenance_sha256}</code>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
