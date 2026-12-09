import type {
  AnalysisJob,
  AnalysisResult,
  CalibrationProfile,
  CorrectionType,
  JobEvent,
  MediaAsset,
  MediaDerivative,
  RestorationRun,
  ResultCorrectionListResponse,
  TaskPackSummary
} from '@camera-intel/api-contracts';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  ApiClientError,
  cancelAnalysisJob,
  createAnalysisJob,
  createResultCorrection,
  getAnalysisResult,
  listAssetDerivatives,
  listAssetRestorationRuns,
  listCalibrationProfiles,
  listJobEvents,
  listProjectAnalysisJobs,
  listResultCorrections,
  retryAnalysisJob
} from '../lib/api.js';

export interface JobsQueuePanelProps {
  workspaceId?: string;
  projectId: string;
  assets: MediaAsset[];
  canSubmitJobs: boolean;
  refreshSignal?: number;
  taskPacks?: TaskPackSummary[];
}

interface SchemaPropertySpec {
  type?: string;
  minimum?: number;
  maximum?: number;
  enum?: string[];
  description?: string;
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
  workspaceId,
  projectId,
  assets,
  canSubmitJobs,
  refreshSignal = 0,
  taskPacks
}: JobsQueuePanelProps) {
  const packInputId = useId();
  const calibrationSelectId = useId();
  const derivativeSelectId = useId();
  const derivativeCautionId = useId();
  const [jobs, setJobs] = useState<AnalysisJob[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [taskPackId, setTaskPackId] = useState('baseline-inspection');
  const [paramValues, setParamValues] = useState<Record<string, string>>({});
  const [calibrationProfiles, setCalibrationProfiles] = useState<CalibrationProfile[]>([]);
  const [selectedCalibrationId, setSelectedCalibrationId] = useState('');
  const [assetDerivatives, setAssetDerivatives] = useState<MediaDerivative[]>([]);
  const [assetRestorations, setAssetRestorations] = useState<RestorationRun[]>([]);
  const [selectedDerivativeId, setSelectedDerivativeId] = useState('');
  const [derivativeCautionConfirmed, setDerivativeCautionConfirmed] = useState(false);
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

  useEffect(() => {
    if (!workspaceId) {
      setCalibrationProfiles([]);
      return;
    }
    let active = true;
    listCalibrationProfiles(workspaceId)
      .then((list) => {
        if (active) setCalibrationProfiles(list.filter((p) => p.status === 'active'));
      })
      .catch(() => {
        if (active) setCalibrationProfiles([]);
      });
    return () => {
      active = false;
    };
  }, [workspaceId]);

  const primaryAssetId = selectedAssetIds[0] ?? '';
  useEffect(() => {
    setSelectedDerivativeId('');
    setDerivativeCautionConfirmed(false);
    if (!primaryAssetId) {
      setAssetDerivatives([]);
      setAssetRestorations([]);
      return;
    }
    let active = true;
    Promise.all([
      listAssetDerivatives(primaryAssetId).catch(() => [] as MediaDerivative[]),
      listAssetRestorationRuns(primaryAssetId).catch(() => [] as RestorationRun[])
    ]).then(([derivs, runs]) => {
      if (!active) return;
      setAssetDerivatives(
        derivs.filter(
          (d) =>
            d.status === 'ready' &&
            d.derivative_kind !== 'thumbnail' &&
            d.derivative_kind !== 'preview'
        )
      );
      setAssetRestorations(runs);
    });
    return () => {
      active = false;
    };
  }, [primaryAssetId]);

  const selectedPack = useMemo(
    () => taskPacks?.find((p) => p.id === taskPackId) ?? null,
    [taskPacks, taskPackId]
  );

  const schemaFields = useMemo(() => {
    const rawSchema = selectedPack?.latest_version?.parameters_schema as
      | { properties?: Record<string, SchemaPropertySpec> }
      | undefined;
    const props = rawSchema?.properties ?? {};
    return Object.entries(props).filter(([key]) => key !== 'calibration');
  }, [selectedPack]);

  const supportsCalibration = useMemo(() => {
    const rawSchema = selectedPack?.latest_version?.parameters_schema as
      | { properties?: Record<string, unknown> }
      | undefined;
    if (!rawSchema?.properties) return true;
    return 'calibration' in rawSchema.properties;
  }, [selectedPack]);

  const matchingRestorationRun = useMemo(() => {
    if (!selectedDerivativeId) return null;
    return assetRestorations.find((r) => r.output_derivative_id === selectedDerivativeId) ?? null;
  }, [assetRestorations, selectedDerivativeId]);

  const toggleAssetSelection = (assetId: string) => {
    setSelectedAssetIds((prev) =>
      prev.includes(assetId) ? prev.filter((id) => id !== assetId) : [...prev, assetId]
    );
  };

  async function handleSubmitJob(e: FormEvent) {
    e.preventDefault();
    if (selectedAssetIds.length === 0 || !taskPackId.trim()) return;
    if (selectedDerivativeId && !derivativeCautionConfirmed) return;
    setSubmitting(true);
    setError(null);
    setStatusMessage(null);
    try {
      const builtParameters: Record<string, unknown> = {};
      for (const [key, spec] of schemaFields) {
        const raw = paramValues[key]?.trim();
        if (!raw) continue;
        if (spec.type === 'integer') {
          const parsed = Number.parseInt(raw, 10);
          if (Number.isFinite(parsed)) builtParameters[key] = parsed;
        } else if (spec.type === 'number') {
          const parsed = Number.parseFloat(raw);
          if (Number.isFinite(parsed)) builtParameters[key] = parsed;
        } else if (spec.type === 'boolean') {
          builtParameters[key] = raw === 'true';
        } else {
          builtParameters[key] = raw;
        }
      }

      const created = await createAnalysisJob(projectId, {
        task_pack_id: taskPackId.trim(),
        task_pack_version: selectedPack?.latest_version?.version ?? '0.1.0',
        input_asset_ids: selectedAssetIds,
        ...(selectedDerivativeId ? { input_derivative_id: selectedDerivativeId } : {}),
        ...(matchingRestorationRun ? { restoration_run_id: matchingRestorationRun.id } : {}),
        ...(supportsCalibration && selectedCalibrationId
          ? { calibration_profile_id: selectedCalibrationId }
          : {}),
        ...(Object.keys(builtParameters).length > 0 ? { parameters: builtParameters } : {}),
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
                data-testid="job-task-pack-select"
                value={taskPackId}
                onChange={(e) => {
                  setTaskPackId(e.target.value);
                  setParamValues({});
                }}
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

          {schemaFields.length > 0 && (
            <div data-testid="job-dynamic-parameters">
              <span className="muted small">Task Pack Parameters (from schema)</span>
              <div className="visual-schema-grid" style={{ marginTop: '0.35rem' }}>
                {schemaFields.map(([key, spec]) => {
                  const val = paramValues[key] ?? '';
                  const fieldId = `${packInputId}-param-${key}`;
                  return (
                    <label key={key} htmlFor={fieldId} className="small">
                      {key}
                      {Array.isArray(spec.enum) ? (
                        <select
                          id={fieldId}
                          data-testid={`job-param-${key}`}
                          value={val}
                          onChange={(e) =>
                            setParamValues((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                        >
                          <option value="">Default</option>
                          {spec.enum.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : spec.type === 'boolean' ? (
                        <select
                          id={fieldId}
                          data-testid={`job-param-${key}`}
                          value={val}
                          onChange={(e) =>
                            setParamValues((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                        >
                          <option value="">Default</option>
                          <option value="true">true</option>
                          <option value="false">false</option>
                        </select>
                      ) : (
                        <input
                          id={fieldId}
                          data-testid={`job-param-${key}`}
                          type={
                            spec.type === 'integer' || spec.type === 'number' ? 'number' : 'text'
                          }
                          min={spec.minimum}
                          max={spec.maximum}
                          step={spec.type === 'integer' ? 1 : 'any'}
                          placeholder={
                            spec.minimum !== undefined || spec.maximum !== undefined
                              ? `${spec.minimum ?? ''}..${spec.maximum ?? ''}`
                              : 'Optional'
                          }
                          value={val}
                          onChange={(e) =>
                            setParamValues((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                        />
                      )}
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="visual-schema-grid">
            {supportsCalibration && (
              <label htmlFor={calibrationSelectId} className="small">
                Calibration Profile
                <select
                  id={calibrationSelectId}
                  data-testid="job-calibration-select"
                  value={selectedCalibrationId}
                  onChange={(e) => setSelectedCalibrationId(e.target.value)}
                >
                  <option value="">Uncalibrated (pixel-only)</option>
                  {calibrationProfiles.map((cp) => (
                    <option key={cp.id} value={cp.id}>
                      {cp.name} (v{cp.version} · {cp.method})
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label htmlFor={derivativeSelectId} className="small">
              Input Asset / Restored Derivative
              <select
                id={derivativeSelectId}
                data-testid="job-derivative-select"
                value={selectedDerivativeId}
                onChange={(e) => {
                  setSelectedDerivativeId(e.target.value);
                  setDerivativeCautionConfirmed(false);
                }}
              >
                <option value="">Original Verified Source (Immutable)</option>
                {assetDerivatives.map((deriv) => {
                  const run = assetRestorations.find((r) => r.output_derivative_id === deriv.id);
                  return (
                    <option key={deriv.id} value={deriv.id}>
                      {deriv.derivative_kind} · {deriv.id.slice(0, 12)} (
                      {deriv.byte_size
                        ? `${Math.round(deriv.byte_size / 1024)} KB`
                        : deriv.mime_type}
                      {run
                        ? run.allowed_for_quantitative_measurement
                          ? ' · quantitative ok'
                          : ' · visual review only'
                        : ''}
                      )
                    </option>
                  );
                })}
              </select>
            </label>
          </div>

          {selectedDerivativeId && (
            <div className="visual-caution-box small" data-testid="job-derivative-caution">
              <p style={{ margin: '0 0 0.35rem 0' }}>
                <strong>Metrology Caution:</strong> You selected a processed derivative instead of
                the immutable original capture. Filtering/restoration may alter edges, small grains,
                or local intensity.
                {matchingRestorationRun &&
                  !matchingRestorationRun.allowed_for_quantitative_measurement &&
                  selectedCalibrationId &&
                  ' Calibrated runs on unvalidated restorations are rejected (422).'}
              </p>
              <label htmlFor={derivativeCautionId} className="checkbox-row">
                <input
                  id={derivativeCautionId}
                  data-testid="job-derivative-caution-confirm"
                  type="checkbox"
                  checked={derivativeCautionConfirmed}
                  onChange={(e) => setDerivativeCautionConfirmed(e.target.checked)}
                />
                <span>
                  I confirm this derived input should be used for analysis and provenance will link
                  the transformation.
                </span>
              </label>
            </div>
          )}

          {schemaFields.length > 0 && (
            <div data-testid="job-dynamic-parameters">
              <span className="muted small">Task Pack Parameters (from schema)</span>
              <div className="visual-schema-grid" style={{ marginTop: '0.35rem' }}>
                {schemaFields.map(([key, spec]) => {
                  const val = paramValues[key] ?? '';
                  const fieldId = `${packInputId}-param-${key}`;
                  return (
                    <label key={key} htmlFor={fieldId} className="small">
                      {key}
                      {Array.isArray(spec.enum) ? (
                        <select
                          id={fieldId}
                          data-testid={`job-param-${key}`}
                          value={val}
                          onChange={(e) =>
                            setParamValues((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                        >
                          <option value="">Default</option>
                          {spec.enum.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : spec.type === 'boolean' ? (
                        <select
                          id={fieldId}
                          data-testid={`job-param-${key}`}
                          value={val}
                          onChange={(e) =>
                            setParamValues((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                        >
                          <option value="">Default</option>
                          <option value="true">true</option>
                          <option value="false">false</option>
                        </select>
                      ) : (
                        <input
                          id={fieldId}
                          data-testid={`job-param-${key}`}
                          type={
                            spec.type === 'integer' || spec.type === 'number' ? 'number' : 'text'
                          }
                          min={spec.minimum}
                          max={spec.maximum}
                          step={spec.type === 'integer' ? 1 : 'any'}
                          placeholder={
                            spec.minimum !== undefined || spec.maximum !== undefined
                              ? `${spec.minimum ?? ''}..${spec.maximum ?? ''}`
                              : 'Optional'
                          }
                          value={val}
                          onChange={(e) =>
                            setParamValues((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                        />
                      )}
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="visual-schema-grid">
            {supportsCalibration && (
              <label htmlFor={calibrationSelectId} className="small">
                Calibration Profile
                <select
                  id={calibrationSelectId}
                  data-testid="job-calibration-select"
                  value={selectedCalibrationId}
                  onChange={(e) => setSelectedCalibrationId(e.target.value)}
                >
                  <option value="">Uncalibrated (pixel-only)</option>
                  {calibrationProfiles.map((cp) => (
                    <option key={cp.id} value={cp.id}>
                      {cp.name} (v{cp.version} · {cp.method})
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label htmlFor={derivativeSelectId} className="small">
              Input Asset / Restored Derivative
              <select
                id={derivativeSelectId}
                data-testid="job-derivative-select"
                value={selectedDerivativeId}
                onChange={(e) => {
                  setSelectedDerivativeId(e.target.value);
                  setDerivativeCautionConfirmed(false);
                }}
              >
                <option value="">Original Verified Source (Immutable)</option>
                {assetDerivatives.map((deriv) => {
                  const run = assetRestorations.find((r) => r.output_derivative_id === deriv.id);
                  return (
                    <option key={deriv.id} value={deriv.id}>
                      {deriv.derivative_kind} · {deriv.id.slice(0, 12)} (
                      {deriv.byte_size
                        ? `${Math.round(deriv.byte_size / 1024)} KB`
                        : deriv.mime_type}
                      {run
                        ? run.allowed_for_quantitative_measurement
                          ? ' · quantitative ok'
                          : ' · visual review only'
                        : ''}
                      )
                    </option>
                  );
                })}
              </select>
            </label>
          </div>

          {selectedDerivativeId && (
            <div className="visual-caution-box small" data-testid="job-derivative-caution">
              <p style={{ margin: '0 0 0.35rem 0' }}>
                <strong>Metrology Caution:</strong> You selected a processed derivative instead of
                the immutable original capture. Filtering/restoration may alter edges, small grains,
                or local intensity.
                {matchingRestorationRun &&
                  !matchingRestorationRun.allowed_for_quantitative_measurement &&
                  selectedCalibrationId &&
                  ' Calibrated runs on unvalidated restorations are rejected (422).'}
              </p>
              <label htmlFor={derivativeCautionId} className="checkbox-row">
                <input
                  id={derivativeCautionId}
                  data-testid="job-derivative-caution-confirm"
                  type="checkbox"
                  checked={derivativeCautionConfirmed}
                  onChange={(e) => setDerivativeCautionConfirmed(e.target.checked)}
                />
                <span>
                  I confirm this derived input should be used for analysis and provenance will link
                  the transformation.
                </span>
              </label>
            </div>
          )}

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
              disabled={
                submitting ||
                selectedAssetIds.length === 0 ||
                !taskPackId.trim() ||
                (Boolean(selectedDerivativeId) && !derivativeCautionConfirmed)
              }
              data-testid="submit-analysis-job"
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
                      <>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => void handleToggleResult(job.id, job.result_id!)}
                        >
                          {result ? 'Hide Result' : 'View Result'}
                        </button>
                        <Link
                          to="/projects/$projectId/results/$resultId"
                          params={{ projectId, resultId: job.result_id }}
                          className="studio-quick-link"
                        >
                          Open Visual Review
                        </Link>
                      </>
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
