import type {
  AnalysisJob,
  AnalysisResult,
  CorrectionType,
  JobEvent,
  MediaAsset,
  ResultCorrectionListResponse,
  TaskPackSummary
} from '@camera-intel/api-contracts';
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import {
  ApiClientError,
  cancelAnalysisJob,
  createAnalysisJob,
  createResultCorrection,
  getAnalysisResult,
  listJobEvents,
  listProjectAnalysisJobs,
  listResultCorrections,
  retryAnalysisJob
} from '../lib/api.js';

export interface JobsQueuePanelProps {
  projectId: string;
  assets: MediaAsset[];
  canSubmitJobs: boolean;
  refreshSignal?: number;
  taskPacks?: TaskPackSummary[];
}

function getErrorText(err: unknown): string {
  if (err instanceof ApiClientError) {
    return `${err.message} (${err.code})`;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Unexpected error';
}

function makeClientRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ui-${crypto.randomUUID()}`;
  }
  return `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const ACTIVE_STATES = new Set(['queued', 'leased', 'running', 'retry_wait']);

export function JobsQueuePanel({
  projectId,
  assets,
  canSubmitJobs,
  refreshSignal = 0,
  taskPacks
}: JobsQueuePanelProps) {
  const packInputId = useId();
  const [jobs, setJobs] = useState<AnalysisJob[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [taskPackId, setTaskPackId] = useState('baseline-inspection');
  const [submitting, setSubmitting] = useState(false);

  const [expandedEvents, setExpandedEvents] = useState<Record<string, JobEvent[]>>({});
  const [expandedResults, setExpandedResults] = useState<Record<string, AnalysisResult>>({});
  const [resultCorrectionsMap, setResultCorrectionsMap] = useState<
    Record<string, ResultCorrectionListResponse>
  >({});
  const [correctionType, setCorrectionType] = useState<CorrectionType>('adjust_count_note');
  const [countDeltaInput, setCountDeltaInput] = useState('0');
  const [foreignDeltaInput, setForeignDeltaInput] = useState('0');
  const [correctionRationale, setCorrectionRationale] = useState('');

  const loadJobs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listProjectAnalysisJobs(projectId);
      setJobs(list);
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    setExpandedEvents({});
    setExpandedResults({});
    setStatusMessage(null);
    void loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    if (refreshSignal > 0) {
      void loadJobs();
    }
  }, [loadJobs, refreshSignal]);

  // Keep selectedAssetIds pruned to valid assets in this project
  useEffect(() => {
    const validIds = new Set(assets.map((a) => a.id));
    setSelectedAssetIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [assets]);

  const toggleAssetSelection = (assetId: string) => {
    setSelectedAssetIds((prev) =>
      prev.includes(assetId) ? prev.filter((id) => id !== assetId) : [...prev, assetId]
    );
  };

  async function handleSubmitJob(e: FormEvent) {
    e.preventDefault();
    if (selectedAssetIds.length === 0 || !taskPackId.trim()) return;
    setSubmitting(true);
    setError(null);
    setStatusMessage(null);
    try {
      const created = await createAnalysisJob(projectId, {
        task_pack_id: taskPackId.trim(),
        task_pack_version: '0.1.0',
        input_asset_ids: selectedAssetIds,
        client_request_id: makeClientRequestId()
      });
      setStatusMessage(`Queued job ${created.id} (${created.state})`);
      await loadJobs();
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancel(jobId: string) {
    setError(null);
    setStatusMessage(null);
    try {
      const updated = await cancelAnalysisJob(jobId);
      setStatusMessage(`Cancelled job ${updated.id}`);
      await loadJobs();
      if (expandedEvents[jobId]) {
        const evts = await listJobEvents(jobId);
        setExpandedEvents((prev) => ({ ...prev, [jobId]: evts }));
      }
    } catch (err) {
      setError(getErrorText(err));
    }
  }

  async function handleRetry(jobId: string) {
    setError(null);
    setStatusMessage(null);
    try {
      const updated = await retryAnalysisJob(jobId);
      setStatusMessage(`Re-queued job ${updated.id} (${updated.state})`);
      await loadJobs();
      if (expandedEvents[jobId]) {
        const evts = await listJobEvents(jobId);
        setExpandedEvents((prev) => ({ ...prev, [jobId]: evts }));
      }
    } catch (err) {
      setError(getErrorText(err));
    }
  }

  async function handleToggleEvents(jobId: string) {
    if (expandedEvents[jobId]) {
      setExpandedEvents((prev) => {
        const next = { ...prev };
        delete next[jobId];
        return next;
      });
      return;
    }
    try {
      const evts = await listJobEvents(jobId);
      setExpandedEvents((prev) => ({ ...prev, [jobId]: evts }));
    } catch (err) {
      setError(getErrorText(err));
    }
  }

  async function handleToggleResult(jobId: string, resultId: string) {
    if (expandedResults[jobId]) {
      setExpandedResults((prev) => {
        const next = { ...prev };
        delete next[jobId];
        return next;
      });
      return;
    }
    try {
      const [res, corrList] = await Promise.all([
        getAnalysisResult(resultId),
        listResultCorrections(resultId)
      ]);
      setExpandedResults((prev) => ({ ...prev, [jobId]: res }));
      setResultCorrectionsMap((prev) => ({ ...prev, [resultId]: corrList }));
    } catch (err) {
      setError(getErrorText(err));
    }
  }

  async function handleSubmitCorrection(e: FormEvent, resultId: string) {
    e.preventDefault();
    if (correctionRationale.trim().length < 3) return;
    setError(null);
    try {
      await createResultCorrection(resultId, {
        correction_type: correctionType,
        count_delta: Number.parseInt(countDeltaInput, 10) || 0,
        foreign_count_delta: Number.parseInt(foreignDeltaInput, 10) || 0,
        rationale: correctionRationale.trim()
      });
      const updated = await listResultCorrections(resultId);
      setResultCorrectionsMap((prev) => ({ ...prev, [resultId]: updated }));
      setCorrectionRationale('');
      setCountDeltaInput('0');
      setForeignDeltaInput('0');
      setStatusMessage(`Recorded immutable human correction for ${resultId}`);
    } catch (err) {
      setError(getErrorText(err));
    }
  }

  return (
    <section className="card" aria-label="Analysis Job Queue">
      <div className="row-between">
        <h2>Analysis Job Queue</h2>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => void loadJobs()}
          disabled={loading}
        >
          {loading ? 'Refreshing...' : 'Refresh Jobs'}
        </button>
      </div>

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {statusMessage && (
        <p className="muted small" data-testid="jobs-status-message">
          {statusMessage}
        </p>
      )}

      {canSubmitJobs && (
        <form className="form" onSubmit={(e) => void handleSubmitJob(e)}>
          <div className="camera-select-group">
            <label htmlFor={packInputId}>Task Pack (baseline workflow identifier)</label>
            {taskPacks && taskPacks.length > 0 ? (
              <select
                id={packInputId}
                value={taskPackId}
                onChange={(e) => setTaskPackId(e.target.value)}
              >
                {taskPacks
                  .filter((p) => p.current_status === 'enabled')
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.display_name} ({p.id}@{p.latest_version?.version ?? '0.1.0'})
                    </option>
                  ))}
              </select>
            ) : (
              <input
                id={packInputId}
                type="text"
                value={taskPackId}
                onChange={(e) => setTaskPackId(e.target.value)}
                required
              />
            )}
          </div>

          <div>
            <span className="muted small">Select 1 or more project assets for job input:</span>
            {assets.length === 0 ? (
              <p className="muted small">Upload or capture an asset first to submit a job.</p>
            ) : (
              <ul className="list" data-testid="job-asset-selector">
                {assets.map((asset) => {
                  const checked = selectedAssetIds.includes(asset.id);
                  return (
                    <li key={asset.id} className="project-item">
                      <label className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAssetSelection(asset.id)}
                        />
                        <span>
                          <strong>{asset.original_filename}</strong>{' '}
                          <span className="muted small">({asset.sha256.slice(0, 12)})</span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div>
            <button
              type="submit"
              disabled={submitting || selectedAssetIds.length === 0 || !taskPackId.trim()}
            >
              {submitting ? 'Queueing...' : 'Queue Analysis Job'}
            </button>
          </div>
        </form>
      )}

      <div className="pairing-devices-block">
        <h3>Durable Jobs</h3>
        {jobs.length === 0 ? (
          <p className="muted small">No analysis jobs queued for this project yet.</p>
        ) : (
          <ul className="list" data-testid="jobs-list">
            {jobs.map((job) => {
              const isActive = ACTIVE_STATES.has(job.state);
              const canRetry = job.state === 'failed' || job.state === 'cancelled';
              const evts = expandedEvents[job.id];
              const result = expandedResults[job.id];
              return (
                <li key={job.id} className="job-card">
                  <div className="row-between">
                    <div>
                      <strong>{job.task_pack_id}</strong>{' '}
                      <span className="muted small">
                        v{job.task_pack_version}
                        {job.manifest_sha256 ? ` (${job.manifest_sha256.slice(0, 10)})` : ''} ·{' '}
                        {job.id}
                      </span>
                    </div>
                    <div className="inline-actions">
                      <span
                        className={`pill ${
                          job.state === 'succeeded'
                            ? 'indicator-live'
                            : job.state === 'failed'
                              ? 'indicator-recording'
                              : ''
                        }`}
                      >
                        {job.state}
                      </span>
                      <span className="muted small">
                        attempt {job.attempt}/{job.max_attempts}
                      </span>
                    </div>
                  </div>

                  <div className="progress-row">
                    <progress value={job.progress.percent} max={100} />
                    <span className="muted small">
                      {job.progress.stage} ({job.progress.percent}%)
                    </span>
                  </div>

                  {job.error_code && (
                    <p className="muted small">
                      Error: {job.error_code} — {job.error_message}
                    </p>
                  )}

                  <div className="inline-actions">
                    {canSubmitJobs && isActive && (
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => void handleCancel(job.id)}
                      >
                        Cancel
                      </button>
                    )}
                    {canSubmitJobs && canRetry && (
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => void handleRetry(job.id)}
                      >
                        Retry
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void handleToggleEvents(job.id)}
                    >
                      {evts ? 'Hide Events' : 'Event History'}
                    </button>
                    {job.state === 'succeeded' && job.result_id && (
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => void handleToggleResult(job.id, job.result_id!)}
                      >
                        {result ? 'Hide Result' : 'View Result'}
                      </button>
                    )}
                  </div>

                  {result && (
                    <div className="result-summary-box" data-testid={`job-result-${job.id}`}>
                      <div>
                        <strong>Result Status:</strong> {result.status} ·{' '}
                        <span className="muted small">{result.id}</span>
                      </div>
                      {typeof result.payload.detected_region_count === 'number' && (
                        <div className="muted small">
                          Regions detected: {String(result.payload.detected_region_count)} ·
                          Coordinate space: {String(result.payload.coordinate_space ?? 'pixel')}
                        </div>
                      )}
                      {typeof result.payload.visible_particle_count === 'number' && (
                        <div className="muted small">
                          <div>
                            <strong>AI Visible Particle Count:</strong>{' '}
                            {String(result.payload.visible_particle_count)} ·{' '}
                            <strong>Foreign Objects:</strong>{' '}
                            {String(result.payload.foreign_object_count ?? 0)} ·{' '}
                            <strong>Space:</strong>{' '}
                            {String(result.payload.coordinate_space ?? 'pixel')}
                            {result.payload.abstained === true ? ' · ABSTAINED' : ''}
                          </div>
                          {(() => {
                            const corrState = resultCorrectionsMap[result.id];
                            if (!corrState) return null;
                            const aiCount = Number(result.payload.visible_particle_count);
                            const aiForeign = Number(result.payload.foreign_object_count ?? 0);
                            return (
                              <div>
                                <strong>Human-Adjusted Count:</strong>{' '}
                                {aiCount + corrState.net_count_delta} (delta{' '}
                                {corrState.net_count_delta >= 0 ? '+' : ''}
                                {corrState.net_count_delta}) · <strong>Adjusted Foreign:</strong>{' '}
                                {aiForeign + corrState.net_foreign_count_delta} (AI original
                                preserved)
                              </div>
                            );
                          })()}
                        </div>
                      )}
                      {typeof result.payload.detected_region_count !== 'number' &&
                        typeof result.payload.visible_particle_count !== 'number' && (
                          <pre
                            className="muted small"
                            style={{
                              overflowX: 'auto',
                              margin: '0.25rem 0',
                              whiteSpace: 'pre-wrap'
                            }}
                          >
                            {JSON.stringify(result.payload, null, 2)}
                          </pre>
                        )}
                      <div className="muted small">
                        Quality flags:{' '}
                        {Array.isArray(result.quality.flags) && result.quality.flags.length > 0
                          ? result.quality.flags.join(', ')
                          : 'none'}
                      </div>
                      {result.limitations.length > 0 && (
                        <div className="muted small">
                          Limitations: {result.limitations.join(' ')}
                        </div>
                      )}
                      <div className="muted small">
                        Execution: {String(result.execution.algorithm_version ?? 'unknown')} ·{' '}
                        {String(result.execution.active_provider ?? 'CPU')} ·{' '}
                        {String(result.execution.elapsed_ms ?? '?')} ms
                        {typeof result.execution.manifest_sha256 === 'string'
                          ? ` · manifest_sha256:${result.execution.manifest_sha256.slice(0, 12)}`
                          : ''}
                      </div>
                      {(() => {
                        const corrState = resultCorrectionsMap[result.id];
                        return (
                          <div style={{ marginTop: '0.5rem' }}>
                            <strong className="small">
                              Human Corrections ({corrState?.corrections.length ?? 0})
                            </strong>
                            {corrState && corrState.corrections.length > 0 && (
                              <ul className="list small">
                                {corrState.corrections.map((c) => (
                                  <li key={c.id} className="project-item small">
                                    <span>
                                      [{c.correction_type}] count_delta:{c.count_delta}, foreign:
                                      {c.foreign_count_delta} — {c.rationale}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            )}
                            {canSubmitJobs && (
                              <form
                                className="inline-form"
                                style={{ marginTop: '0.35rem', flexWrap: 'wrap' }}
                                onSubmit={(e) => void handleSubmitCorrection(e, result.id)}
                              >
                                <label className="small">
                                  Correction Type
                                  <select
                                    value={correctionType}
                                    onChange={(e) =>
                                      setCorrectionType(e.target.value as CorrectionType)
                                    }
                                  >
                                    <option value="adjust_count_note">adjust_count_note</option>
                                    <option value="add_particle">add_particle</option>
                                    <option value="remove_particle">remove_particle</option>
                                    <option value="reclassify_foreign_object">
                                      reclassify_foreign_object
                                    </option>
                                  </select>
                                </label>
                                <label className="small">
                                  Count Delta
                                  <input
                                    type="number"
                                    value={countDeltaInput}
                                    onChange={(e) => setCountDeltaInput(e.target.value)}
                                    style={{ width: '4.5rem' }}
                                  />
                                </label>
                                <label className="small">
                                  Foreign Delta
                                  <input
                                    type="number"
                                    value={foreignDeltaInput}
                                    onChange={(e) => setForeignDeltaInput(e.target.value)}
                                    style={{ width: '4.5rem' }}
                                  />
                                </label>
                                <label className="small" style={{ flex: 1 }}>
                                  Correction Rationale
                                  <input
                                    type="text"
                                    value={correctionRationale}
                                    onChange={(e) => setCorrectionRationale(e.target.value)}
                                    placeholder="e.g. Missed 1 touching grain"
                                    required
                                  />
                                </label>
                                <button
                                  type="submit"
                                  className="btn-secondary"
                                  disabled={correctionRationale.trim().length < 3}
                                >
                                  Add Correction
                                </button>
                              </form>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {evts && (
                    <ul className="list" data-testid={`job-events-${job.id}`}>
                      {evts.map((ev) => (
                        <li key={ev.id} className="project-item small">
                          <span>
                            #{ev.sequence} {ev.event_type} ({ev.message_code})
                          </span>
                          <span className="muted">{ev.progress_percent ?? 0}%</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
