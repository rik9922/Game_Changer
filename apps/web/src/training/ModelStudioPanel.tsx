import type {
  ModelEvaluation,
  TrainedModelDetailResponse,
  TrainedModelSummary,
  TrainingArchitecture,
  TrainingDataset,
  TrainingDatasetVersion,
  TrainingJob,
  WorkspaceRole
} from '@camera-intel/api-contracts';
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import {
  cancelTrainingJob,
  getTrainedModelDetail,
  listDatasetVersions,
  listProjectDatasets,
  listProjectTrainingJobs,
  listTrainedModels,
  runTrainingJobLocally,
  submitTrainingJob
} from '../lib/api.js';
import {
  CalibrationChart,
  ConfusionMatrixView,
  ModelComparisonConsole,
  PerClassMetricsTable,
  TrainingCurvesChart
} from './ModelStudioCharts.js';

interface ModelStudioPanelProps {
  projectId: string;
  userRole: WorkspaceRole;
}

interface PublishedDatasetOption {
  dataset: TrainingDataset;
  version: TrainingDatasetVersion;
}

export function ModelStudioPanel({ projectId, userRole }: ModelStudioPanelProps) {
  const uid = useId();
  const canWrite = userRole !== 'viewer';

  const [publishedOptions, setPublishedOptions] = useState<PublishedDatasetOption[]>([]);
  const [selectedDatasetVersionId, setSelectedDatasetVersionId] = useState<string>('');
  const [architecture, setArchitecture] = useState<TrainingArchitecture>(
    'classical_logreg_features'
  );
  const [seedInput, setSeedInput] = useState('42');
  const [epochsInput, setEpochsInput] = useState('30');

  const [jobs, setJobs] = useState<TrainingJob[]>([]);
  const [models, setModels] = useState<TrainedModelSummary[]>([]);
  const [modelDetails, setModelDetails] = useState<Record<string, TrainedModelDetailResponse>>({});
  const [inspectedModelId, setInspectedModelId] = useState<string>('');
  const [compareAId, setCompareAId] = useState<string>('');
  const [compareBId, setCompareBId] = useState<string>('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadWorkspaceTraining = useCallback(async () => {
    try {
      const [dsList, jobList, modelList] = await Promise.all([
        listProjectDatasets(projectId),
        listProjectTrainingJobs(projectId),
        listTrainedModels(false)
      ]);

      const versionLists = await Promise.all(
        dsList.map(async (ds) => {
          const res = await listDatasetVersions(ds.id);
          return res.versions
            .filter((v) => v.status === 'published')
            .map((v) => ({ dataset: ds, version: v }));
        })
      );
      const flattened = versionLists.flat();
      setPublishedOptions(flattened);
      setSelectedDatasetVersionId((prev) => {
        if (prev && flattened.some((o) => o.version.id === prev)) return prev;
        return flattened[0]?.version.id ?? '';
      });

      setJobs(jobList);
      setModels(modelList);
      setInspectedModelId((prev) =>
        prev && modelList.some((m) => m.id === prev) ? prev : (modelList[0]?.id ?? '')
      );
      setCompareBId((prev) =>
        prev && modelList.some((m) => m.id === prev) ? prev : (modelList[0]?.id ?? '')
      );
      setCompareAId((prev) =>
        prev && modelList.some((m) => m.id === prev)
          ? prev
          : (modelList[1]?.id ?? modelList[0]?.id ?? '')
      );

      const details = await Promise.all(modelList.map((m) => getTrainedModelDetail(m.id)));
      const detailMap: Record<string, TrainedModelDetailResponse> = {};
      for (const d of details) {
        detailMap[d.model.id] = d;
      }
      setModelDetails(detailMap);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading Model Studio data');
    }
  }, [projectId]);

  useEffect(() => {
    void loadWorkspaceTraining();
  }, [loadWorkspaceTraining]);

  async function handleSubmitJob(e: FormEvent) {
    e.preventDefault();
    if (!selectedDatasetVersionId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await submitTrainingJob(projectId, {
        dataset_version_id: selectedDatasetVersionId,
        architecture,
        hyperparameters: {
          seed: Number(seedInput) || 42,
          epochs: Number(epochsInput) || 30
        }
      });
      setNotice(`Queued training job ${created.id} (${created.state})`);
      await loadWorkspaceTraining();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed submitting training job');
    } finally {
      setBusy(false);
    }
  }

  async function handleRunJob(jobId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await runTrainingJobLocally(jobId);
      await loadWorkspaceTraining();
      if (res.model?.id) {
        setInspectedModelId(res.model.id);
        setCompareBId(res.model.id);
      }
      setNotice(
        `Training job ${res.job.id} finished (${res.job.state}); model ${res.model?.id ?? ''}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed executing training job');
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelJob(jobId: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await cancelTrainingJob(jobId);
      setNotice(`Training job ${res.id} -> ${res.state}`);
      await loadWorkspaceTraining();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed cancelling training job');
    } finally {
      setBusy(false);
    }
  }

  function renderEvalSummary(evals: ModelEvaluation[]) {
    if (evals.length === 0) return 'No evaluations recorded';
    return evals
      .map((ev) => {
        const acc = ev.metrics.accuracy ?? '-';
        const f1 = ev.metrics.macro_f1 ?? '-';
        const p50 = ev.latency_benchmark.p50_ms ?? '-';
        return `${ev.evaluated_split}: acc=${String(acc)} f1=${String(f1)} p50=${String(p50)}ms`;
      })
      .join(' | ');
  }

  return (
    <section className="card media-library-panel" aria-label="Model Studio Training Workbench">
      <div className="row-between">
        <div>
          <h2>Model Studio (Reproducible Training, Evaluation &amp; Weight Integrity)</h2>
          <p className="ml-muted small">
            Trains deterministically from published P17 snapshots under PostgreSQL{' '}
            <code>heavy_compute_slot_0</code> coordination, evaluates val/test splits independently,
            and verifies SHA-256 + Ed25519 signatures.
          </p>
        </div>
        <button
          type="button"
          className="ml-btn-secondary"
          onClick={() => void loadWorkspaceTraining()}
          disabled={busy}
        >
          Refresh Studio
        </button>
      </div>

      {error && (
        <div className="ml-alert ml-alert-error" role="alert">
          {error}
        </div>
      )}
      {notice && <p className="ml-notice">{notice}</p>}

      <div className="ml-layout">
        {canWrite && (
          <div className="ml-subcard">
            <h4>1. Launch Reproducible Training Run</h4>
            {publishedOptions.length === 0 ? (
              <p className="ml-muted small">
                Publish a dataset snapshot in P17 workbench first, then click Refresh Studio.
              </p>
            ) : (
              <form className="ml-inline-form" onSubmit={(e) => void handleSubmitJob(e)}>
                <div className="ml-field">
                  <label htmlFor={`${uid}-ds-ver`}>Published Dataset Snapshot</label>
                  <select
                    id={`${uid}-ds-ver`}
                    value={selectedDatasetVersionId}
                    onChange={(e) => setSelectedDatasetVersionId(e.target.value)}
                  >
                    {publishedOptions.map((o) => (
                      <option key={o.version.id} value={o.version.id}>
                        {o.dataset.name} v{o.version.version} (
                        {o.version.compliance_status?.compliance_state ?? 'clean'})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="ml-field">
                  <label htmlFor={`${uid}-arch`}>Architecture</label>
                  <select
                    id={`${uid}-arch`}
                    value={architecture}
                    onChange={(e) => setArchitecture(e.target.value as TrainingArchitecture)}
                  >
                    <option value="classical_logreg_features">classical_logreg_features</option>
                    <option value="classical_mlp_features">classical_mlp_features</option>
                    <option value="classical_logreg_onnx">
                      classical_logreg_onnx (ONNX export)
                    </option>
                    <option value="transfer_mobilenet_onnx">
                      transfer_mobilenet_onnx (Multi-scale ONNX)
                    </option>
                  </select>
                </div>
                <div className="ml-field">
                  <label htmlFor={`${uid}-seed`}>Seed</label>
                  <input
                    id={`${uid}-seed`}
                    type="number"
                    value={seedInput}
                    onChange={(e) => setSeedInput(e.target.value)}
                    required
                  />
                </div>
                <div className="ml-field">
                  <label htmlFor={`${uid}-epochs`}>Epochs</label>
                  <input
                    id={`${uid}-epochs`}
                    type="number"
                    min={1}
                    max={200}
                    value={epochsInput}
                    onChange={(e) => setEpochsInput(e.target.value)}
                    required
                  />
                </div>
                <button
                  type="submit"
                  className="ml-btn-primary"
                  disabled={busy || !selectedDatasetVersionId}
                >
                  Queue Training Job
                </button>
              </form>
            )}
          </div>
        )}

        <div className="ml-subcard">
          <h4>2. Training Jobs Queue</h4>
          {jobs.length === 0 ? (
            <p className="ml-muted small">No training jobs queued yet for this project.</p>
          ) : (
            <ul className="ml-list">
              {jobs.map((job) => (
                <li
                  key={job.id}
                  className="ml-list-row small"
                  data-testid={`training-job-${job.id}`}
                >
                  <span>
                    <code>{job.architecture}</code> · State:{' '}
                    <strong data-testid="training-job-state">{job.state}</strong> (
                    {job.progress_percent}% · {job.progress_stage})
                    {job.error_message ? ` — ${job.error_message}` : ''}
                  </span>
                  {canWrite && job.state === 'queued' && (
                    <div className="row-actions">
                      <button
                        type="button"
                        className="ml-btn-primary"
                        onClick={() => void handleRunJob(job.id)}
                        disabled={busy}
                      >
                        Run Training Job
                      </button>
                      <button
                        type="button"
                        className="ml-btn-secondary"
                        onClick={() => void handleCancelJob(job.id)}
                        disabled={busy}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="ml-subcard">
          <h4>3. Trained Model Artifacts &amp; Evaluations</h4>
          {models.length === 0 ? (
            <p className="ml-muted small">No trained model weights produced yet.</p>
          ) : (
            <ul className="ml-list">
              {models.map((m) => {
                const detail = modelDetails[m.id];
                return (
                  <li key={m.id} className="ml-subcard small" data-testid="trained-model-card">
                    <div className="row-between">
                      <strong>
                        {m.name} {m.version}
                      </strong>
                      <span>
                        <code>{m.artifact_kind}</code> ·{' '}
                        <span className="ml-pill ml-pill-warn">{m.lifecycle_status}</span> ·{' '}
                        <span
                          className={`ml-pill ${m.signature_status === 'verified_signature' ? 'ml-pill-ok' : 'ml-pill-neutral'}`}
                        >
                          {m.signature_status}
                        </span>{' '}
                        <button
                          type="button"
                          className="ml-btn-secondary"
                          onClick={() => setInspectedModelId(m.id)}
                        >
                          {inspectedModelId === m.id ? 'Inspecting' : 'Inspect Charts'}
                        </button>
                      </span>
                    </div>
                    <p className="ml-muted small">
                      SHA-256: <code data-testid="trained-model-sha256">{m.sha256}</code> ·
                      Integrity: <strong>{m.checksum_intact ? 'INTACT' : 'TAMPERED'}</strong> · Peak
                      RSS: {String(detail?.training_run?.peak_rss_mb ?? '-')} MB
                    </p>
                    <p className="ml-muted small">
                      Evaluations: {detail ? renderEvalSummary(detail.evaluations) : 'Loading...'}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}

          {inspectedModelId && modelDetails[inspectedModelId] && (
            <div className="p28-diagnostics-block" data-testid="model-diagnostics-viewer">
              <h4>
                Diagnostics: {modelDetails[inspectedModelId]!.model.name}{' '}
                {modelDetails[inspectedModelId]!.model.version}
              </h4>
              <div className="svg-chart-grid">
                <TrainingCurvesChart run={modelDetails[inspectedModelId]!.training_run} />
                <CalibrationChart
                  evaluation={
                    modelDetails[inspectedModelId]!.evaluations.find(
                      (e) => e.evaluated_split === 'test'
                    ) ?? modelDetails[inspectedModelId]!.evaluations[0]
                  }
                />
              </div>
              <div className="svg-chart-grid">
                <ConfusionMatrixView
                  evaluation={
                    modelDetails[inspectedModelId]!.evaluations.find(
                      (e) => e.evaluated_split === 'test'
                    ) ?? modelDetails[inspectedModelId]!.evaluations[0]
                  }
                />
                <PerClassMetricsTable
                  evaluation={
                    modelDetails[inspectedModelId]!.evaluations.find(
                      (e) => e.evaluated_split === 'test'
                    ) ?? modelDetails[inspectedModelId]!.evaluations[0]
                  }
                />
              </div>
            </div>
          )}
        </div>

        <ModelComparisonConsole
          modelOptions={models.map((m) => ({
            id: m.id,
            label: `${m.name} ${m.version} (${m.architecture ?? m.artifact_kind})`
          }))}
          details={modelDetails}
          compareAId={compareAId}
          compareBId={compareBId}
          onChangeA={setCompareAId}
          onChangeB={setCompareBId}
        />
      </div>
    </section>
  );
}
