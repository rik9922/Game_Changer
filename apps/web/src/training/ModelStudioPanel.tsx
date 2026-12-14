import {
  type ModelEvaluation,
  TRAINING_ARCHITECTURE_CATALOGUE,
  type TrainedModelDetailResponse,
  type TrainedModelSummary,
  type TrainingArchitecture,
  type TrainingDataset,
  type TrainingDatasetVersion,
  type TrainingJob,
  type WorkspaceRole
} from '@camera-intel/api-contracts';
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import {
  Card,
  DarkHighlightCard,
  MetricCard,
  SectionHeading,
  StatusPill
} from '../components/ui/index.js';
import {
  cancelTrainingJob,
  getTrainedModelDetail,
  listDatasetVersions,
  listProjectDatasets,
  listProjectTrainingJobs,
  listTrainedModels,
  resumeTrainingJob,
  runIndependentQualification,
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
  view?: 'all' | 'training' | 'registry';
}

interface PublishedDatasetOption {
  dataset: TrainingDataset;
  version: TrainingDatasetVersion;
}

export function ModelStudioPanel({ projectId, userRole, view = 'all' }: ModelStudioPanelProps) {
  const uid = useId();
  const canWrite = userRole !== 'viewer';

  const [publishedOptions, setPublishedOptions] = useState<PublishedDatasetOption[]>([]);
  const [selectedDatasetVersionId, setSelectedDatasetVersionId] = useState<string>('');
  const [architecture, setArchitecture] = useState<TrainingArchitecture>(
    'classical_logreg_features'
  );
  const [seedInput, setSeedInput] = useState('42');
  const [epochsInput, setEpochsInput] = useState('30');
  const [batchSizeInput, setBatchSizeInput] = useState('32');
  const [maxRuntimeInput, setMaxRuntimeInput] = useState('300');
  const [pretrainedWeightsPath, setPretrainedWeightsPath] = useState('');
  const [confThresholdInput, setConfThresholdInput] = useState('0.25');
  const [nmsIouInput, setNmsIouInput] = useState('0.45');
  const [maskThresholdInput, setMaskThresholdInput] = useState('0.45');
  const [anomalyQuantileInput, setAnomalyQuantileInput] = useState('0.95');
  const [anomalyAbstainMarginInput, setAnomalyAbstainMarginInput] = useState('0.1');
  const [regressionMarginInput, setRegressionMarginInput] = useState('0.5');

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
          epochs: Number(epochsInput) || 30,
          batch_size: Math.max(1, Math.min(256, Number(batchSizeInput) || 32)),
          ...(architecture === 'pretrained_mobilenet_v3_small_onnx' && pretrainedWeightsPath.trim()
            ? { pretrained_weights_path: pretrainedWeightsPath.trim() }
            : {}),
          ...(architecture === 'compact_grid_detector_onnx'
            ? {
                confidence_threshold: Math.max(
                  0.01,
                  Math.min(0.99, Number(confThresholdInput) || 0.25)
                ),
                nms_iou_threshold: Math.max(0.05, Math.min(0.95, Number(nmsIouInput) || 0.45))
              }
            : {}),
          ...(architecture === 'compact_unet_instance_seg_onnx'
            ? {
                mask_threshold: Math.max(0.05, Math.min(0.95, Number(maskThresholdInput) || 0.45))
              }
            : {}),
          ...(architecture === 'normal_patch_memory_anomaly_onnx'
            ? {
                anomaly_quantile: Math.max(
                  0.5,
                  Math.min(0.999, Number(anomalyQuantileInput) || 0.95)
                ),
                anomaly_abstain_margin: Math.max(
                  0,
                  Math.min(0.5, Number(anomalyAbstainMarginInput) || 0.1)
                )
              }
            : {}),
          ...(architecture === 'compact_visual_regressor_onnx'
            ? {
                regression_range_margin: Math.max(
                  0,
                  Math.min(2, Number(regressionMarginInput) || 0.5)
                )
              }
            : {})
        },
        resource_budget: {
          max_runtime_seconds: Math.max(5, Math.min(3600, Number(maxRuntimeInput) || 300))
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

  async function handleResumeJob(jobId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await resumeTrainingJob(jobId);
      setNotice(`Resumed checkpoint into queued job ${created.id}`);
      await loadWorkspaceTraining();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed resuming training job');
    } finally {
      setBusy(false);
    }
  }

  async function handleRunQualification(modelId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const report = await runIndependentQualification(modelId, {
        run_robustness_suite: true
      });
      await loadWorkspaceTraining();
      setNotice(
        `Qualification ${report.qualification_verdict} (${report.acceptance_gate_passed ? 'PASS' : 'BLOCKED'}${report.is_synthetic_only ? ' · synthetic-only' : ''})`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed running independent qualification');
    } finally {
      setBusy(false);
    }
  }

  function renderEvalSummary(evals: ModelEvaluation[]) {
    if (evals.length === 0) return 'No evaluations recorded';
    return evals
      .map((ev) => {
        const p50 = ev.latency_benchmark.p50_ms ?? '-';
        if (ev.metrics.auroc !== undefined || ev.metrics.false_positive_rate !== undefined) {
          const auroc = ev.metrics.auroc ?? '-';
          const f1 = ev.metrics.f1 ?? '-';
          const thr = ev.metrics.threshold ?? '-';
          const fpr = ev.metrics.false_positive_rate ?? '-';
          return `${ev.evaluated_split}: AUROC=${String(auroc)} F1=${String(f1)} thr=${String(thr)} FPR=${String(fpr)} p50=${String(p50)}ms`;
        }
        if (ev.metrics.mae !== undefined || ev.metrics.rmse !== undefined) {
          const mae = ev.metrics.mae ?? '-';
          const rmse = ev.metrics.rmse ?? '-';
          const r2 = ev.metrics.r2 ?? '-';
          const w2s = ev.metrics.within_2sigma_rate ?? '-';
          return `${ev.evaluated_split}: MAE=${String(mae)} RMSE=${String(rmse)} R²=${String(r2)} ±2σ=${String(w2s)} p50=${String(p50)}ms`;
        }
        if (ev.metrics.ap_50 !== undefined || ev.metrics.mean_mask_iou !== undefined) {
          const ap50 = ev.metrics.ap_50 ?? '-';
          const map = ev.metrics.map_50_95 ?? '-';
          const maskPart =
            ev.metrics.mean_mask_iou !== undefined
              ? ` maskIoU=${String(ev.metrics.mean_mask_iou)}`
              : '';
          const cntMae = ev.metrics.count_mae ?? '-';
          return `${ev.evaluated_split}: AP50=${String(ap50)} mAP=${String(map)}${maskPart} countMAE=${String(cntMae)} p50=${String(p50)}ms`;
        }
        const acc = ev.metrics.accuracy ?? '-';
        const f1 = ev.metrics.macro_f1 ?? '-';
        return `${ev.evaluated_split}: acc=${String(acc)} f1=${String(f1)} p50=${String(p50)}ms`;
      })
      .join(' | ');
  }

  const spotlightJob = jobs[0] ?? null;
  const inspectedDetail = inspectedModelId ? modelDetails[inspectedModelId] : null;
  const spotlightRun =
    inspectedDetail?.training_run ??
    Object.values(modelDetails).find((d) => d.training_run)?.training_run ??
    null;
  const latestEpoch =
    spotlightRun && spotlightRun.epoch_metrics.length > 0
      ? spotlightRun.epoch_metrics[spotlightRun.epoch_metrics.length - 1]
      : null;
  const activeEval =
    inspectedDetail?.evaluations.find((e) => e.evaluated_split === 'test') ??
    inspectedDetail?.evaluations[0] ??
    null;

  return (
    <section
      className="cip-page-stack media-library-panel"
      aria-label="Model Studio Training Workbench"
    >
      {view === 'all' && (
        <div className="row-between">
          <div>
            <h2>Model Studio (Reproducible Training, Evaluation &amp; Weight Integrity)</h2>
            <p className="ml-muted small">
              Trains deterministically from published P17 snapshots under PostgreSQL{' '}
              <code>heavy_compute_slot_0</code> coordination, evaluates val/test splits
              independently, and verifies SHA-256 + Ed25519 signatures.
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
      )}

      {error && (
        <div className="ml-alert ml-alert-error" role="alert">
          {error}
        </div>
      )}
      {notice && <p className="ml-notice">{notice}</p>}

      {view === 'training' && (
        <div className="cip-page-stack">
          <div className="cip-kpi-grid">
            <MetricCard
              label="Training runs"
              value={jobs.length}
              detail={spotlightJob ? `Latest: ${spotlightJob.state}` : 'No runs queued'}
              detailTone={spotlightJob?.state === 'succeeded' ? 'success' : 'muted'}
            />
            <MetricCard
              label="Epochs recorded"
              value={spotlightRun ? `${spotlightRun.epoch_metrics.length}` : '0'}
              detail={
                latestEpoch && typeof latestEpoch.loss === 'number'
                  ? `Final loss ${Number(latestEpoch.loss).toFixed(3)}`
                  : 'Classical CPU runner'
              }
              detailTone="success"
            />
            <MetricCard
              label="Validation F1"
              value={
                activeEval && typeof activeEval.metrics.macro_f1 === 'number'
                  ? Number(activeEval.metrics.macro_f1).toFixed(3)
                  : '—'
              }
              detail={
                activeEval && typeof activeEval.metrics.accuracy === 'number'
                  ? `Acc ${Number(activeEval.metrics.accuracy).toFixed(3)}`
                  : 'Awaiting evaluation'
              }
              detailTone="success"
            />
            <MetricCard
              label="Feature pipeline"
              value="CPU"
              detail={architecture.replaceAll('_', ' ')}
              detailTone="muted"
            />
          </div>

          <div className="cip-detail-two-col">
            <Card>
              <SectionHeading
                title="Loss and validation trend"
                action={<StatusPill tone="info">CLASSICAL CPU PIPELINE</StatusPill>}
              />
              <TrainingCurvesChart run={spotlightRun} />
            </Card>

            <div className="cip-page-stack">
              <Card>
                <SectionHeading title="Run configuration" />
                <div className="stack" style={{ gap: 8 }}>
                  <div className="row-between small">
                    <span className="muted">Dataset snapshot</span>
                    <strong className="mono">
                      {spotlightJob?.dataset_version_id.slice(0, 12) ??
                        selectedDatasetVersionId.slice(0, 12) ??
                        'None'}
                    </strong>
                  </div>
                  <div className="row-between small">
                    <span className="muted">Architecture</span>
                    <strong>{spotlightJob?.architecture ?? architecture}</strong>
                  </div>
                  <div className="row-between small">
                    <span className="muted">Epochs / Seed</span>
                    <strong className="mono">
                      {epochsInput} epochs · seed {spotlightRun?.seed ?? seedInput}
                    </strong>
                  </div>
                  <div className="row-between small">
                    <span className="muted">Peak RSS</span>
                    <strong className="mono">
                      {spotlightRun?.peak_rss_mb
                        ? `${spotlightRun.peak_rss_mb} MB`
                        : 'Measured on run'}
                    </strong>
                  </div>
                </div>
              </Card>

              <DarkHighlightCard>
                <div className="cip-eyebrow" style={{ color: 'var(--cip-brand-300)' }}>
                  LIVE LOG
                </div>
                {spotlightJob ? (
                  <div className="stack mono small" style={{ color: '#FFFFFF', marginTop: 8 }}>
                    <div>
                      [{spotlightJob.state}] stage={spotlightJob.progress_stage} (
                      {spotlightJob.progress_percent}%)
                    </div>
                    {spotlightRun && (
                      <div>
                        [checkpoint] backend={spotlightRun.backend_used} sha256:
                        {spotlightRun.artifact_sha256?.slice(0, 12) ?? 'pending'}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="small" style={{ color: 'var(--cip-ink-100)', margin: '8px 0 0 0' }}>
                    Queue a reproducible training job below to stream stage and checkpoint
                    telemetry.
                  </p>
                )}
              </DarkHighlightCard>
            </div>
          </div>

          <Card padding="compact">
            <div className="cip-eyebrow" style={{ marginBottom: 4 }}>
              DATASET GOVERNANCE
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              Every experiment binds to an immutable dataset snapshot hash and PostgreSQL{' '}
              <code>heavy_compute_slot_0</code> resource lease. Source withdrawal flags affected
              runs for review without rewriting historical artifacts.
            </p>
          </Card>
        </div>
      )}

      {view === 'registry' && (
        <div className="cip-detail-two-col">
          <Card>
            <SectionHeading
              title="Registered models"
              action={<StatusPill tone="info">{models.length} VERSIONS</StatusPill>}
            />
            {models.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>
                No trained model artifacts registered yet.
              </p>
            ) : (
              <div className="stack">
                {models.map((m) => {
                  const selected = m.id === inspectedModelId;
                  const detail = modelDetails[m.id];
                  const eval0 =
                    detail?.evaluations.find((e) => e.evaluated_split === 'test') ??
                    detail?.evaluations[0];
                  return (
                    <button
                      key={m.id}
                      type="button"
                      className={`cip-dataset-row-btn cip-dataset-row ${selected ? 'active' : ''}`.trim()}
                      onClick={() => setInspectedModelId(m.id)}
                    >
                      <div className="row-between" style={{ width: '100%' }}>
                        <strong>
                          {m.name} v{m.version}
                        </strong>
                        <StatusPill
                          tone={
                            m.lifecycle_status === 'approved' || m.lifecycle_status === 'deployed'
                              ? 'success'
                              : 'warning'
                          }
                        >
                          {m.lifecycle_status.toUpperCase()}
                        </StatusPill>
                      </div>
                      <span className="small muted">
                        {m.framework} ·{' '}
                        {eval0 && typeof eval0.metrics.macro_f1 === 'number'
                          ? `F1 ${Number(eval0.metrics.macro_f1).toFixed(3)}`
                          : 'Evaluated on local CPU'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          <div className="cip-page-stack">
            <DarkHighlightCard>
              <div className="cip-eyebrow" style={{ color: 'var(--cip-brand-300)' }}>
                SELECTED MODEL
              </div>
              {inspectedDetail ? (
                <>
                  <h2 className="cip-h2" style={{ color: '#FFFFFF', margin: '8px 0 4px 0' }}>
                    {inspectedDetail.model.name}
                  </h2>
                  <div className="row" style={{ marginBottom: 10 }}>
                    <StatusPill tone="forest">
                      v{inspectedDetail.model.version} ·{' '}
                      {inspectedDetail.model.lifecycle_status.toUpperCase()}
                    </StatusPill>
                    <StatusPill
                      tone={
                        inspectedDetail.model.signature_status === 'verified_signature'
                          ? 'success'
                          : 'warning'
                      }
                    >
                      {inspectedDetail.model.signature_status}
                    </StatusPill>
                    <StatusPill
                      tone={
                        inspectedDetail.model.qualification_status === 'qualified'
                          ? 'success'
                          : inspectedDetail.model.qualification_status === 'failed_qualification'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      qual:{inspectedDetail.model.qualification_status ?? 'unqualified'}
                    </StatusPill>
                  </div>
                  <p className="small mono" style={{ color: 'var(--cip-ink-100)', margin: 0 }}>
                    sha256:{inspectedDetail.model.sha256.slice(0, 16)}… ·{' '}
                    {inspectedDetail.model.checksum_intact ? 'checksum intact' : 'mismatch'}
                  </p>
                  {canWrite && (
                    <div style={{ marginTop: 10 }}>
                      <button
                        type="button"
                        className="ml-btn-secondary"
                        disabled={busy}
                        onClick={() => void handleRunQualification(inspectedDetail.model.id)}
                      >
                        Run P38 Qualification &amp; Robustness
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <p className="small" style={{ color: 'var(--cip-ink-100)', margin: '8px 0 0 0' }}>
                  Select a registered model on the left to inspect weights and holdout metrics.
                </p>
              )}
            </DarkHighlightCard>

            <Card>
              <SectionHeading title="Independent holdout evaluation" />
              {activeEval ? (
                <div className="stack" style={{ gap: 8 }}>
                  <div className="row-between small">
                    <span className="muted">Evaluated split</span>
                    <strong className="mono">{activeEval.evaluated_split}</strong>
                  </div>
                  <div className="row-between small">
                    <span className="muted">
                      {activeEval.metrics.mae !== undefined
                        ? 'MAE / RMSE'
                        : activeEval.metrics.auroc !== undefined ||
                            activeEval.metrics.false_positive_rate !== undefined
                          ? 'AUROC / Threshold'
                          : activeEval.metrics.ap_50 !== undefined
                            ? 'mAP@50 / AP50'
                            : 'Accuracy'}
                    </span>
                    <strong className="mono">
                      {activeEval.metrics.mae !== undefined
                        ? `${String(activeEval.metrics.mae)} / ${String(activeEval.metrics.rmse ?? '—')}`
                        : activeEval.metrics.auroc !== undefined ||
                            activeEval.metrics.false_positive_rate !== undefined
                          ? `${String(activeEval.metrics.auroc ?? '—')} / ${String(activeEval.metrics.threshold ?? '—')}`
                          : activeEval.metrics.ap_50 !== undefined
                            ? `${String(activeEval.metrics.map_50_95 ?? '—')} / ${String(activeEval.metrics.ap_50)}`
                            : String(activeEval.metrics.accuracy ?? '—')}
                    </strong>
                  </div>
                  {activeEval.metrics.mean_mask_iou !== undefined && (
                    <div className="row-between small">
                      <span className="muted">Mask IoU (pixel)</span>
                      <strong className="mono">{String(activeEval.metrics.mean_mask_iou)}</strong>
                    </div>
                  )}
                  <div className="row-between small">
                    <span className="muted">
                      {activeEval.metrics.mae !== undefined
                        ? 'R² / Within ±2σ'
                        : activeEval.metrics.false_positive_rate !== undefined
                          ? 'F1 / FPR'
                          : activeEval.metrics.count_mae !== undefined
                            ? 'F1 / Count MAE'
                            : 'Macro F1'}
                    </span>
                    <strong className="mono">
                      {activeEval.metrics.mae !== undefined
                        ? `${String(activeEval.metrics.r2 ?? '—')} / ${String(activeEval.metrics.within_2sigma_rate ?? '—')}`
                        : activeEval.metrics.false_positive_rate !== undefined
                          ? `${String(activeEval.metrics.f1 ?? '—')} / ${String(activeEval.metrics.false_positive_rate)}`
                          : activeEval.metrics.count_mae !== undefined
                            ? `${String(activeEval.metrics.f1 ?? '—')} / ${String(activeEval.metrics.count_mae)}`
                            : String(activeEval.metrics.macro_f1 ?? '—')}
                    </strong>
                  </div>
                  <div className="row-between small">
                    <span className="muted">p50 Latency</span>
                    <strong className="mono">
                      {String(activeEval.latency_benchmark.p50_ms ?? '—')} ms
                    </strong>
                  </div>
                  {inspectedDetail?.qualification_reports &&
                    inspectedDetail.qualification_reports.length > 0 && (
                      <div className="stack small" style={{ gap: 4, paddingTop: 6 }}>
                        <span className="muted">
                          Qualification:{' '}
                          <strong className="mono">
                            {inspectedDetail.qualification_reports[0]!.qualification_verdict} (
                            {inspectedDetail.qualification_reports[0]!.is_synthetic_only
                              ? 'synthetic-only'
                              : 'real-data'}
                            )
                          </strong>
                        </span>
                        {Array.isArray(
                          inspectedDetail.qualification_reports[0]!.statistical_report.wilson_ci_95
                        ) && (
                          <span className="muted">
                            95% Wilson CI:{' '}
                            <strong className="mono">
                              [
                              {(
                                inspectedDetail.qualification_reports[0]!.statistical_report
                                  .wilson_ci_95 as number[]
                              ).join(', ')}
                              ]
                            </strong>
                          </span>
                        )}
                        {inspectedDetail.qualification_reports[0]!.robustness_report
                          .min_robustness_retention !== undefined && (
                          <span className="muted">
                            Robustness Retention:{' '}
                            <strong className="mono">
                              {String(
                                inspectedDetail.qualification_reports[0]!.robustness_report
                                  .min_robustness_retention
                              )}
                            </strong>
                          </span>
                        )}
                      </div>
                    )}
                  {inspectedDetail?.model_card && (
                    <div className="stack small" style={{ gap: 4, paddingTop: 6 }}>
                      <span className="muted">
                        Model Card:{' '}
                        <strong className="mono">{inspectedDetail.model_card.intended_use}</strong>
                      </span>
                      <span className="muted">
                        Known Limitations:{' '}
                        <span>{inspectedDetail.model_card.known_limitations[0] ?? '—'}</span>
                      </span>
                    </div>
                  )}
                  {inspectedDetail?.model.output_spec &&
                    typeof inspectedDetail.model.output_spec.model_specification === 'object' &&
                    inspectedDetail.model.output_spec.model_specification !== null && (
                      <div className="stack small" style={{ gap: 4, paddingTop: 6 }}>
                        <span className="muted">
                          Target:{' '}
                          <strong className="mono">
                            {String(
                              (
                                inspectedDetail.model.output_spec.model_specification as Record<
                                  string,
                                  unknown
                                >
                              ).target_variable ?? '—'
                            )}
                          </strong>
                        </span>
                        <span className="muted">
                          Threshold / Envelope:{' '}
                          <strong className="mono">
                            {String(
                              (
                                inspectedDetail.model.output_spec.model_specification as Record<
                                  string,
                                  unknown
                                >
                              ).threshold_selection ?? '—'
                            )}
                          </strong>
                        </span>
                        <span className="muted">
                          Uncertainty:{' '}
                          <strong className="mono">
                            {String(
                              (
                                inspectedDetail.model.output_spec.model_specification as Record<
                                  string,
                                  unknown
                                >
                              ).uncertainty ?? '—'
                            )}
                          </strong>
                        </span>
                      </div>
                    )}
                  {inspectedDetail?.qualification_reports &&
                    inspectedDetail.qualification_reports.length > 0 && (
                      <div className="stack small" style={{ gap: 4, paddingTop: 6 }}>
                        <span className="muted">
                          Qualification:{' '}
                          <strong className="mono">
                            {inspectedDetail.qualification_reports[0]!.qualification_verdict} (
                            {inspectedDetail.qualification_reports[0]!.is_synthetic_only
                              ? 'synthetic-only'
                              : 'real-data'}
                            )
                          </strong>
                        </span>
                        {Array.isArray(
                          inspectedDetail.qualification_reports[0]!.statistical_report.wilson_ci_95
                        ) && (
                          <span className="muted">
                            95% Wilson CI:{' '}
                            <strong className="mono">
                              [
                              {(
                                inspectedDetail.qualification_reports[0]!.statistical_report
                                  .wilson_ci_95 as number[]
                              ).join(', ')}
                              ]
                            </strong>
                          </span>
                        )}
                        {inspectedDetail.qualification_reports[0]!.robustness_report
                          .min_robustness_retention !== undefined && (
                          <span className="muted">
                            Robustness Retention:{' '}
                            <strong className="mono">
                              {String(
                                inspectedDetail.qualification_reports[0]!.robustness_report
                                  .min_robustness_retention
                              )}
                            </strong>
                          </span>
                        )}
                      </div>
                    )}
                  {inspectedDetail?.model_card && (
                    <div className="stack small" style={{ gap: 4, paddingTop: 6 }}>
                      <span className="muted">
                        Model Card:{' '}
                        <strong className="mono">{inspectedDetail.model_card.intended_use}</strong>
                      </span>
                      <span className="muted">
                        Known Limitations:{' '}
                        <span>{inspectedDetail.model_card.known_limitations[0] ?? '—'}</span>
                      </span>
                    </div>
                  )}
                  {inspectedDetail?.model.output_spec &&
                    typeof inspectedDetail.model.output_spec.model_specification === 'object' &&
                    inspectedDetail.model.output_spec.model_specification !== null && (
                      <div className="stack small" style={{ gap: 4, paddingTop: 6 }}>
                        <span className="muted">
                          Target:{' '}
                          <strong className="mono">
                            {String(
                              (
                                inspectedDetail.model.output_spec.model_specification as Record<
                                  string,
                                  unknown
                                >
                              ).target_variable ?? '—'
                            )}
                          </strong>
                        </span>
                        <span className="muted">
                          Threshold / Envelope:{' '}
                          <strong className="mono">
                            {String(
                              (
                                inspectedDetail.model.output_spec.model_specification as Record<
                                  string,
                                  unknown
                                >
                              ).threshold_selection ?? '—'
                            )}
                          </strong>
                        </span>
                        <span className="muted">
                          Uncertainty:{' '}
                          <strong className="mono">
                            {String(
                              (
                                inspectedDetail.model.output_spec.model_specification as Record<
                                  string,
                                  unknown
                                >
                              ).uncertainty ?? '—'
                            )}
                          </strong>
                        </span>
                      </div>
                    )}
                </div>
              ) : (
                <p className="small muted" style={{ margin: 0 }}>
                  Select a model with holdout evaluation metrics to review scores.
                </p>
              )}
            </Card>
          </div>
        </div>
      )}

      <div className="cip-page-stack">
        {canWrite && view !== 'registry' && (
          <div className="ml-subcard">
            <h4>1. Launch Reproducible Training Run</h4>
            <p className="ml-muted small">
              Supported task types: <code>classification</code>, <code>quality</code>,{' '}
              <code>detection</code>, <code>segmentation</code>, <code>anomaly</code>,{' '}
              <code>regression</code>.
            </p>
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
                        {o.dataset.name} [{o.dataset.problem_type}] v{o.version.version} (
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
                    {TRAINING_ARCHITECTURE_CATALOGUE.map((desc) => (
                      <option key={desc.id} value={desc.id}>
                        [{desc.task_type}] {desc.id} — {desc.label}
                      </option>
                    ))}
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
                <div className="ml-field">
                  <label htmlFor={`${uid}-batch`}>Batch Size</label>
                  <input
                    id={`${uid}-batch`}
                    type="number"
                    min={1}
                    max={256}
                    value={batchSizeInput}
                    onChange={(e) => setBatchSizeInput(e.target.value)}
                    required
                  />
                </div>
                <div className="ml-field">
                  <label htmlFor={`${uid}-budget-sec`}>Max Runtime (s)</label>
                  <input
                    id={`${uid}-budget-sec`}
                    type="number"
                    min={5}
                    max={3600}
                    value={maxRuntimeInput}
                    onChange={(e) => setMaxRuntimeInput(e.target.value)}
                    required
                  />
                </div>
                {architecture === 'pretrained_mobilenet_v3_small_onnx' && (
                  <div className="ml-field">
                    <label htmlFor={`${uid}-weights-path`}>
                      Local Pretrained Weights Path (offline only)
                    </label>
                    <input
                      id={`${uid}-weights-path`}
                      type="text"
                      placeholder="/path/to/mobilenet_v3_small.pth (no auto-download)"
                      value={pretrainedWeightsPath}
                      onChange={(e) => setPretrainedWeightsPath(e.target.value)}
                    />
                  </div>
                )}
                {architecture === 'compact_grid_detector_onnx' && (
                  <>
                    <div className="ml-field">
                      <label htmlFor={`${uid}-det-conf`}>Confidence Threshold</label>
                      <input
                        id={`${uid}-det-conf`}
                        type="number"
                        step="0.05"
                        min={0.01}
                        max={0.99}
                        value={confThresholdInput}
                        onChange={(e) => setConfThresholdInput(e.target.value)}
                      />
                    </div>
                    <div className="ml-field">
                      <label htmlFor={`${uid}-det-iou`}>NMS IoU Threshold</label>
                      <input
                        id={`${uid}-det-iou`}
                        type="number"
                        step="0.05"
                        min={0.05}
                        max={0.95}
                        value={nmsIouInput}
                        onChange={(e) => setNmsIouInput(e.target.value)}
                      />
                    </div>
                  </>
                )}
                {architecture === 'compact_unet_instance_seg_onnx' && (
                  <div className="ml-field">
                    <label htmlFor={`${uid}-seg-mask`}>Mask Threshold</label>
                    <input
                      id={`${uid}-seg-mask`}
                      type="number"
                      step="0.05"
                      min={0.05}
                      max={0.95}
                      value={maskThresholdInput}
                      onChange={(e) => setMaskThresholdInput(e.target.value)}
                    />
                  </div>
                )}
                {architecture === 'normal_patch_memory_anomaly_onnx' && (
                  <>
                    <div className="ml-field">
                      <label htmlFor={`${uid}-anom-q`}>Normal Quantile</label>
                      <input
                        id={`${uid}-anom-q`}
                        type="number"
                        step="0.01"
                        min={0.5}
                        max={0.999}
                        value={anomalyQuantileInput}
                        onChange={(e) => setAnomalyQuantileInput(e.target.value)}
                      />
                    </div>
                    <div className="ml-field">
                      <label htmlFor={`${uid}-anom-margin`}>Abstain Band Margin</label>
                      <input
                        id={`${uid}-anom-margin`}
                        type="number"
                        step="0.05"
                        min={0}
                        max={0.5}
                        value={anomalyAbstainMarginInput}
                        onChange={(e) => setAnomalyAbstainMarginInput(e.target.value)}
                      />
                    </div>
                  </>
                )}
                {architecture === 'compact_visual_regressor_onnx' && (
                  <div className="ml-field">
                    <label htmlFor={`${uid}-reg-margin`}>Range Extrapolation Margin</label>
                    <input
                      id={`${uid}-reg-margin`}
                      type="number"
                      step="0.1"
                      min={0}
                      max={2}
                      value={regressionMarginInput}
                      onChange={(e) => setRegressionMarginInput(e.target.value)}
                    />
                  </div>
                )}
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

        {view !== 'registry' && (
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
                    {canWrite &&
                      (job.state === 'failed' || job.state === 'cancelled') &&
                      job.checkpoint_storage_key && (
                        <div className="row-actions">
                          <button
                            type="button"
                            className="ml-btn-secondary"
                            onClick={() => void handleResumeJob(job.id)}
                            disabled={busy}
                          >
                            Resume Checkpoint
                          </button>
                        </div>
                      )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {view !== 'training' && (
          <>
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
                          Architecture: <code>{m.architecture ?? 'unknown'}</code>
                          {typeof m.input_spec?.preprocessing_version === 'string'
                            ? ` · Preproc: ${m.input_spec.preprocessing_version}`
                            : ''}
                          {typeof m.provenance?.deprecated_alias_of === 'string'
                            ? ` · Deprecated alias -> ${m.provenance.deprecated_alias_of}`
                            : ''}{' '}
                          · SHA-256: <code data-testid="trained-model-sha256">{m.sha256}</code> ·
                          Integrity: <strong>{m.checksum_intact ? 'INTACT' : 'TAMPERED'}</strong> ·
                          Peak RSS: {String(detail?.training_run?.peak_rss_mb ?? '-')} MB
                        </p>
                        <p className="ml-muted small">
                          Evaluations:{' '}
                          {detail ? renderEvalSummary(detail.evaluations) : 'Loading...'}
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
          </>
        )}
      </div>
    </section>
  );
}
