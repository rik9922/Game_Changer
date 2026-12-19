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
  TaskPackSummary,
  TaskPackVersion
} from '@camera-intel/api-contracts';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useCallback, useEffect, useId, useMemo, useState } from 'react';
import { VisualCanvasViewer, extractResultOverlayBoxes } from '../components/VisualCanvasViewer.js';
import {
  Button,
  Card,
  EmptyState,
  ErrorAlert,
  SectionHeading,
  StatusPill,
  type StatusTone
} from '../components/ui/index.js';
import {
  ApiClientError,
  cancelAnalysisJob,
  createAnalysisJob,
  createResultCorrection,
  generateAssetDerivative,
  getAnalysisResult,
  listAssetDerivatives,
  listAssetRestorationRuns,
  listCalibrationProfiles,
  listJobEvents,
  listProjectAnalysisJobs,
  listResultCorrections,
  listTaskPackVersions,
  retryAnalysisJob,
  verifyAssetStructure
} from '../lib/api.js';
import { TaskPackAdvisorPanel } from './TaskPackAdvisorPanel.js';
import {
  buildVideoSamplingConfig,
  getAssetVerificationBadge,
  packDeclaresVideoSampling,
  partitionAssetsByVerification,
  resolveTaskPackExecutionModes
} from './batchAnalysisHelpers.js';

export interface JobsQueuePanelProps {
  workspaceId?: string;
  projectId: string;
  assets: MediaAsset[];
  canSubmitJobs: boolean;
  refreshSignal?: number;
  taskPacks?: TaskPackSummary[];
  onAssetsChanged?: () => void;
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

function jobTone(state: AnalysisJob['state']): StatusTone {
  if (state === 'succeeded') return 'success';
  if (state === 'failed') return 'danger';
  if (state === 'cancelled') return 'neutral';
  if (state === 'running' || state === 'leased') return 'info';
  return 'warning';
}

const STUDIO_STAGES = [
  { id: '01', title: 'Input validation', minPct: 10 },
  { id: '02', title: 'Quality gates', minPct: 25 },
  { id: '03', title: 'Pre-processing', minPct: 45 },
  { id: '04', title: 'Analysis execution', minPct: 80 },
  { id: '05', title: 'Result packaging', minPct: 100 }
];

/** 10 · App / Inspection studio (Figma node 15:649). */
export function JobsQueuePanel({
  workspaceId,
  projectId,
  assets,
  canSubmitJobs,
  refreshSignal = 0,
  taskPacks,
  onAssetsChanged
}: JobsQueuePanelProps) {
  const packInputId = useId();
  const sampleIdInputId = useId();
  const batchIdInputId = useId();
  const materialNameInputId = useId();
  const calibrationSelectId = useId();
  const derivativeSelectId = useId();
  const derivativeCautionId = useId();
  const [jobs, setJobs] = useState<AnalysisJob[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [spotlightJobId, setSpotlightJobId] = useState<string>('');
  const [spotlightResult, setSpotlightResult] = useState<AnalysisResult | null>(null);

  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [taskPackId, setTaskPackId] = useState('baseline-inspection');
  const [packVersions, setPackVersions] = useState<TaskPackVersion[]>([]);
  const [selectedPackVersion, setSelectedPackVersion] = useState('');
  const [sampleIdInput, setSampleIdInput] = useState('');
  const [batchIdInput, setBatchIdInput] = useState('');
  const [materialNameInput, setMaterialNameInput] = useState('');
  const [paramValues, setParamValues] = useState<Record<string, string>>({});
  const [calibrationProfiles, setCalibrationProfiles] = useState<CalibrationProfile[]>([]);
  const [selectedCalibrationId, setSelectedCalibrationId] = useState('');
  const [assetDerivatives, setAssetDerivatives] = useState<MediaDerivative[]>([]);
  const [assetRestorations, setAssetRestorations] = useState<RestorationRun[]>([]);
  const [selectedDerivativeId, setSelectedDerivativeId] = useState('');
  const [derivativeCautionConfirmed, setDerivativeCautionConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [verifyingAssetId, setVerifyingAssetId] = useState<string | null>(null);
  const [extractingVideoId, setExtractingVideoId] = useState<string | null>(null);
  const [videoSampleFps, setVideoSampleFps] = useState(1);
  const [videoMaxFrames, setVideoMaxFrames] = useState(12);
  const [videoStrategy, setVideoStrategy] = useState<'uniform' | 'keyframe_hint'>('uniform');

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
    setSpotlightJobId('');
    setSpotlightResult(null);
    void loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    if (refreshSignal > 0) {
      void loadJobs();
    }
  }, [loadJobs, refreshSignal]);

  const hasActiveJobs = useMemo(() => jobs.some((j) => ACTIVE_STATES.has(j.state)), [jobs]);

  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = window.setInterval(() => {
      void loadJobs();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveJobs, loadJobs]);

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

  const spotlightJob = useMemo(() => {
    if (spotlightJobId) {
      const explicit = jobs.find((j) => j.id === spotlightJobId);
      if (explicit) return explicit;
    }
    return jobs[0] ?? null;
  }, [jobs, spotlightJobId]);

  useEffect(() => {
    const resultId = spotlightJob?.result_id;
    if (!resultId) {
      setSpotlightResult(null);
      return;
    }
    let active = true;
    getAnalysisResult(resultId)
      .then((res) => {
        if (active) setSpotlightResult(res);
      })
      .catch(() => {
        if (active) setSpotlightResult(null);
      });
    return () => {
      active = false;
    };
  }, [spotlightJob?.result_id]);

  const spotlightAsset = useMemo(() => {
    const targetId = spotlightJob?.input_manifest[0]?.asset_id ?? selectedAssetIds[0] ?? '';
    return assets.find((a) => a.id === targetId) ?? null;
  }, [assets, selectedAssetIds, spotlightJob?.input_manifest]);

  const spotlightOverlays = useMemo(
    () =>
      extractResultOverlayBoxes(spotlightResult?.payload as Record<string, unknown> | undefined),
    [spotlightResult]
  );

  const selectedPack = useMemo(
    () => taskPacks?.find((p) => p.id === taskPackId) ?? null,
    [taskPacks, taskPackId]
  );

  useEffect(() => {
    let active = true;
    const fallbackVer = selectedPack?.latest_version?.version ?? '';
    setSelectedPackVersion(fallbackVer);
    if (!taskPackId.trim()) {
      setPackVersions([]);
      return;
    }
    void listTaskPackVersions(taskPackId)
      .then((list) => {
        if (!active) return;
        setPackVersions(list);
        if (list.length > 0 && !list.some((v) => v.version === fallbackVer)) {
          setSelectedPackVersion(list[0]?.version ?? fallbackVer);
        }
      })
      .catch(() => {
        if (!active) return;
        setPackVersions([]);
      });
    return () => {
      active = false;
    };
  }, [taskPackId, selectedPack?.latest_version?.version]);

  const activePackVersion = useMemo(() => {
    if (selectedPackVersion) {
      const matched = packVersions.find((v) => v.version === selectedPackVersion);
      if (matched) return matched;
    }
    return selectedPack?.latest_version ?? packVersions[0] ?? null;
  }, [packVersions, selectedPack?.latest_version, selectedPackVersion]);

  const effectiveVersionString =
    activePackVersion?.version ?? selectedPack?.latest_version?.version ?? '0.1.0';

  const verificationPartition = useMemo(() => partitionAssetsByVerification(assets), [assets]);
  const packExecutionModes = useMemo(
    () => resolveTaskPackExecutionModes(selectedPack ?? undefined, taskPackId),
    [selectedPack, taskPackId]
  );
  const selectedAssets = useMemo(
    () => assets.filter((a) => selectedAssetIds.includes(a.id)),
    [assets, selectedAssetIds]
  );
  const selectedVideos = useMemo(
    () => selectedAssets.filter((a) => a.asset_kind === 'video'),
    [selectedAssets]
  );
  const videoSampling = useMemo(
    () =>
      buildVideoSamplingConfig({
        enabled: selectedVideos.length > 0,
        sampleFps: videoSampleFps,
        maxFrames: videoMaxFrames,
        strategy: videoStrategy
      }),
    [selectedVideos.length, videoMaxFrames, videoSampleFps, videoStrategy]
  );

  const schemaFields = useMemo(() => {
    const rawSchema = activePackVersion?.parameters_schema as
      | { properties?: Record<string, SchemaPropertySpec> }
      | undefined;
    const props = rawSchema?.properties ?? {};
    return Object.entries(props).filter(([key]) => key !== 'calibration');
  }, [activePackVersion]);

  const supportsCalibration = useMemo(() => {
    const rawSchema = activePackVersion?.parameters_schema as
      | { properties?: Record<string, unknown> }
      | undefined;
    if (!rawSchema?.properties) return true;
    return 'calibration' in rawSchema.properties;
  }, [activePackVersion]);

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

      if (selectedVideos.length > 0 && packDeclaresVideoSampling(selectedPack ?? undefined)) {
        builtParameters.video_sampling = videoSampling;
      }

      const sampleMetadataPayload =
        sampleIdInput.trim() || batchIdInput.trim() || materialNameInput.trim()
          ? {
              ...(sampleIdInput.trim() ? { sample_id: sampleIdInput.trim() } : {}),
              ...(batchIdInput.trim() ? { batch_id: batchIdInput.trim() } : {}),
              ...(materialNameInput.trim() ? { material_name: materialNameInput.trim() } : {})
            }
          : undefined;

      const created = await createAnalysisJob(projectId, {
        task_pack_id: taskPackId.trim(),
        task_pack_version: effectiveVersionString,
        input_asset_ids: selectedAssetIds,
        ...(selectedDerivativeId ? { input_derivative_id: selectedDerivativeId } : {}),
        ...(matchingRestorationRun ? { restoration_run_id: matchingRestorationRun.id } : {}),
        ...(supportsCalibration && selectedCalibrationId
          ? { calibration_profile_id: selectedCalibrationId }
          : {}),
        ...(sampleMetadataPayload ? { sample_metadata: sampleMetadataPayload } : {}),
        ...(Object.keys(builtParameters).length > 0 ? { parameters: builtParameters } : {}),
        client_request_id: makeClientRequestId()
      });
      setSpotlightJobId(created.id);
      setStatusMessage(`Queued job ${created.id} (${created.state})`);
      await loadJobs();
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyAsset(assetId: string) {
    setVerifyingAssetId(assetId);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await verifyAssetStructure(assetId);
      setStatusMessage(
        `Queued structural verification job ${res.job.id} (${res.asset.verification_status}).`
      );
      onAssetsChanged?.();
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setVerifyingAssetId(null);
    }
  }

  async function handleExtractVideoDerivative(assetId: string) {
    setExtractingVideoId(assetId);
    setError(null);
    setStatusMessage(null);
    try {
      const deriv = await generateAssetDerivative(assetId, { derivative_kind: 'normalized' });
      setStatusMessage(
        `Queued bounded ffmpeg representative frame extraction (${deriv.id.slice(0, 12)}).`
      );
      if (primaryAssetId === assetId) {
        const updated = await listAssetDerivatives(assetId).catch(() => [] as MediaDerivative[]);
        setAssetDerivatives(
          updated.filter(
            (d) =>
              d.status === 'ready' &&
              d.derivative_kind !== 'thumbnail' &&
              d.derivative_kind !== 'preview'
          )
        );
      }
      onAssetsChanged?.();
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setExtractingVideoId(null);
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

  const spotlightImageUrl =
    spotlightAsset &&
    spotlightAsset.verification_status === 'verified' &&
    spotlightAsset.state !== 'purged'
      ? `/api/v1/assets/${encodeURIComponent(spotlightAsset.id)}/content`
      : null;

  return (
    <div className="cip-page-stack" aria-label="Inspection Studio">
      {error && <ErrorAlert message={error} />}
      {statusMessage && (
        <div className="alert success" data-testid="jobs-status-message">
          {statusMessage}
        </div>
      )}

      {/* P15 Verification & Media Mix Readiness Strip */}
      <Card>
        <div className="cip-batch-readiness-strip" data-testid="batch-p15-readiness-strip">
          <div className="row-between" style={{ gap: 12, flexWrap: 'wrap' }}>
            <div>
              <div className="cip-eyebrow">P15 EVIDENCE READINESS · SECONDARY BATCH QUEUE</div>
              <div className="small muted" style={{ marginTop: 2 }}>
                <strong className="mono">{verificationPartition.verified.length}</strong> /{' '}
                <strong className="mono">{verificationPartition.totalCount}</strong> assets
                structurally verified ({verificationPartition.imageCount} images ·{' '}
                {verificationPartition.videoCount} videos)
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <StatusPill tone="success">
                {verificationPartition.verified.length} Verified
              </StatusPill>
              {verificationPartition.verifyingOrQuarantined.length > 0 && (
                <StatusPill tone="warning">
                  {verificationPartition.verifyingOrQuarantined.length} Quarantined
                </StatusPill>
              )}
              {verificationPartition.legacyUnverified.length > 0 && (
                <StatusPill tone="warning">
                  {verificationPartition.legacyUnverified.length} Legacy Unverified
                </StatusPill>
              )}
              {verificationPartition.failedOrBlocked.length > 0 && (
                <StatusPill tone="danger">
                  {verificationPartition.failedOrBlocked.length} Failed / Purged
                </StatusPill>
              )}
            </div>
          </div>
          <div className="cip-batch-progress-track" aria-hidden="true">
            <div
              className="cip-batch-progress-fill"
              style={{ width: `${verificationPartition.readinessPercent}%` }}
            />
          </div>
        </div>
      </Card>

      {/* Active / Selected Inspection Spotlight matching Figma 15:649 */}
      <div className="cip-inspection-grid">
        <Card>
          <SectionHeading
            title="SOURCE WITH PREDICTION OVERLAY"
            action={
              spotlightJob ? (
                <div className="row">
                  <StatusPill tone={jobTone(spotlightJob.state)}>
                    {spotlightJob.state.toUpperCase()}
                  </StatusPill>
                  {ACTIVE_STATES.has(spotlightJob.state) && canSubmitJobs && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleCancel(spotlightJob.id)}
                    >
                      Stop run
                    </Button>
                  )}
                </div>
              ) : undefined
            }
          />

          <VisualCanvasViewer
            title={
              spotlightAsset
                ? `${spotlightAsset.original_filename} · ${spotlightJob?.task_pack_id ?? 'preview'}`
                : 'Source evidence viewport'
            }
            imageUrl={spotlightImageUrl}
            overlays={spotlightOverlays}
            emptyMessage={
              spotlightAsset && spotlightAsset.verification_status !== 'verified'
                ? 'Selected asset requires structural verification before image pixels can be rendered.'
                : 'Select a verified project asset or inspect a completed run to view detection overlays.'
            }
          />

          <div className="row" style={{ marginTop: 12 }}>
            <StatusPill tone="info">MODEL OUTPUT</StatusPill>
            <StatusPill tone="neutral">VISUAL OVERLAY ONLY</StatusPill>
          </div>
        </Card>

        <Card>
          <SectionHeading
            title="Analysis summary"
            action={
              <StatusPill tone="info">
                {String(spotlightResult?.execution.active_provider ?? 'CLASSICAL CV').toUpperCase()}
              </StatusPill>
            }
          />

          {spotlightResult ? (
            <div className="stack" style={{ gap: 10 }}>
              {typeof spotlightResult.payload.visible_particle_count === 'number' && (
                <div className="row-between">
                  <span className="small muted">Visible particle count</span>
                  <strong className="mono">
                    {String(spotlightResult.payload.visible_particle_count)}
                  </strong>
                </div>
              )}
              {typeof spotlightResult.payload.detected_region_count === 'number' && (
                <div className="row-between">
                  <span className="small muted">Detected regions</span>
                  <strong className="mono">
                    {String(spotlightResult.payload.detected_region_count)}
                  </strong>
                </div>
              )}
              {typeof spotlightResult.payload.foreign_object_count === 'number' && (
                <div className="row-between">
                  <span className="small muted">Foreign objects</span>
                  <strong className="mono">
                    {String(spotlightResult.payload.foreign_object_count)}
                  </strong>
                </div>
              )}
              {typeof spotlightResult.payload.defect_candidate_count === 'number' && (
                <div className="row-between">
                  <span className="small muted">Surface anomaly candidates</span>
                  <strong className="mono">
                    {String(spotlightResult.payload.defect_candidate_count)}
                  </strong>
                </div>
              )}
              {typeof spotlightResult.payload.feature_count === 'number' &&
                Boolean(spotlightResult.payload.morphology_summary) && (
                  <>
                    <div className="row-between">
                      <span className="small muted">Morphology features</span>
                      <strong className="mono">
                        {String(spotlightResult.payload.feature_count)}
                      </strong>
                    </div>
                    {(() => {
                      const ms = spotlightResult.payload.morphology_summary as Record<
                        string,
                        unknown
                      >;
                      return (
                        <>
                          <div className="row-between">
                            <span className="small muted">D10 / D50 / D90</span>
                            <strong className="mono">
                              {typeof ms.d50_um === 'number'
                                ? `${String(ms.d10_um)} / ${String(ms.d50_um)} / ${String(ms.d90_um)} um`
                                : `${String(ms.d10_px ?? 0)} / ${String(ms.d50_px ?? 0)} / ${String(ms.d90_px ?? 0)} px`}
                            </strong>
                          </div>
                          <div className="row-between">
                            <span className="small muted">Mean circularity / solidity</span>
                            <strong className="mono">
                              {String(ms.mean_circularity ?? 0)} / {String(ms.mean_solidity ?? 0)}
                            </strong>
                          </div>
                        </>
                      );
                    })()}
                  </>
                )}
              {typeof spotlightResult.payload.capture_quality_verdict === 'string' && (
                <div className="row-between">
                  <span className="small muted">Capture quality verdict</span>
                  <StatusPill
                    tone={
                      spotlightResult.payload.capture_quality_verdict === 'pass'
                        ? 'success'
                        : 'warning'
                    }
                  >
                    {String(spotlightResult.payload.capture_quality_verdict)}
                  </StatusPill>
                </div>
              )}
              {spotlightResult.payload.benchmark_status ===
                'tier1_public_visa_benchmark_not_factory_qualified' && (
                <div className="row-between">
                  <span className="small muted">Qualification status</span>
                  <StatusPill tone="warning">
                    VisA benchmark only · Human review required
                  </StatusPill>
                </div>
              )}
              {spotlightResult.payload.benchmark_status ===
                'tier1_public_zenodo_benchmark_not_lab_qualified' && (
                <div className="row-between">
                  <span className="small muted">Qualification status</span>
                  <StatusPill tone="info">
                    Zenodo non-clinical benchmark · Not lab qualified
                  </StatusPill>
                </div>
              )}
              <div className="row-between">
                <span className="small muted">Coordinate space</span>
                <strong className="mono">
                  {String(spotlightResult.payload.coordinate_space ?? 'pixel')}
                </strong>
              </div>
              <div className="row-between">
                <span className="small muted">Execution duration</span>
                <span className="small mono">
                  {String(spotlightResult.execution.elapsed_ms ?? '?')} ms
                </span>
              </div>
              <div className="row-between">
                <span className="small muted">Result status</span>
                <StatusPill tone={spotlightResult.status === 'complete' ? 'success' : 'warning'}>
                  {spotlightResult.status}
                </StatusPill>
              </div>
              {spotlightJob?.result_id && (
                <Link
                  to="/projects/$projectId/results/$resultId"
                  params={{ projectId, resultId: spotlightJob.result_id }}
                  className="cip-btn cip-btn-secondary cip-btn-sm"
                >
                  Open Review &amp; Lineage →
                </Link>
              )}
            </div>
          ) : spotlightJob ? (
            <p className="small muted" style={{ margin: 0 }}>
              Run <code>{spotlightJob.id}</code> is currently <strong>{spotlightJob.state}</strong>{' '}
              ({spotlightJob.progress.stage} · {spotlightJob.progress.percent}%).
            </p>
          ) : (
            <p className="small muted" style={{ margin: 0 }}>
              No inspection runs recorded yet. Select one or more verified assets below to queue a
              Task Pack run.
            </p>
          )}

          <div className="cip-hairline" style={{ margin: '16px 0' }} />

          <p className="small" style={{ color: 'var(--cip-warning)', fontWeight: 600, margin: 0 }}>
            Detection confidence is not measurement uncertainty.
          </p>
          <p className="small muted" style={{ margin: '6px 0 0 0' }}>
            Physical units require a verified planar or reference-scale calibration profile.
          </p>
        </Card>
      </div>

      {/* Run stages horizontal progress strip matching Figma 15:649 */}
      <Card>
        <SectionHeading
          title="Run stages"
          action={
            spotlightJob ? (
              <span className="small muted mono">
                {spotlightJob.task_pack_id} · {spotlightJob.progress.percent}%
              </span>
            ) : undefined
          }
        />
        <div className="cip-run-stages-grid">
          {STUDIO_STAGES.map((stg) => {
            const pct = spotlightJob?.progress.percent ?? 0;
            const st = spotlightJob?.state;
            const done = st === 'succeeded' || pct >= stg.minPct;
            const active =
              Boolean(spotlightJob) &&
              ACTIVE_STATES.has(spotlightJob!.state) &&
              !done &&
              pct >= stg.minPct - 25;
            return (
              <div
                key={stg.id}
                className={`cip-run-stage-tile ${done ? 'done' : active ? 'active' : ''}`.trim()}
              >
                <span className="cip-run-stage-num">{stg.id}</span>
                <div className="cip-run-stage-title">{stg.title}</div>
                <div className="small muted">
                  {!spotlightJob
                    ? 'Idle'
                    : st === 'failed' && !done
                      ? 'Halted'
                      : done
                        ? 'Complete'
                        : active
                          ? 'Running'
                          : 'Queued'}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Task Pack Launcher + Durable Job Queue */}
      {canSubmitJobs && (
        <Card>
          <SectionHeading title="Queue inspection run" />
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

            {packVersions.length > 0 && (
              <div className="camera-select-group">
                <label htmlFor={`${packInputId}-version`}>
                  Task Pack Version (immutable pin / rollback)
                </label>
                <select
                  id={`${packInputId}-version`}
                  data-testid="batch-pack-version-select"
                  value={effectiveVersionString}
                  onChange={(e) => {
                    setSelectedPackVersion(e.target.value);
                    setParamValues({});
                  }}
                >
                  {packVersions.map((ver) => {
                    const isLatest = ver.version === selectedPack?.latest_version?.version;
                    return (
                      <option key={ver.id} value={ver.version}>
                        v{ver.version}
                        {isLatest ? ' (latest)' : ' (rollback)'}
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

            <div className="cip-batch-mode-banner" data-testid="batch-pack-contract-banner">
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <StatusPill tone={packExecutionModes.supportsLive ? 'info' : 'neutral'}>
                  {packExecutionModes.modeBadge}
                </StatusPill>
                <span className="small mono">
                  {taskPackId}@{effectiveVersionString}
                </span>
                <span className="small muted">
                  Inputs: {packExecutionModes.supportedInputKinds.join(', ')} ·{' '}
                  {packExecutionModes.supportsCalibration
                    ? 'Planar Calibration Supported'
                    : 'Pixel-Only Geometry'}
                </span>
              </div>
              {packExecutionModes.supportsLive && (
                <Link to="/live/setup" className="cip-btn cip-btn-secondary cip-btn-sm">
                  Open in Live Analysis →
                </Link>
              )}
            </div>

            <TaskPackAdvisorPanel
              projectId={projectId}
              assetId={primaryAssetId}
              assetName={selectedAssets[0]?.original_filename}
              taskPackId={taskPackId}
              versions={packVersions}
              onPinVersion={(ver) => {
                setSelectedPackVersion(ver);
                setParamValues({});
              }}
            />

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
              <label htmlFor={materialNameInputId} className="small">
                Material Name (optional)
                <input
                  id={materialNameInputId}
                  data-testid="job-sample-material"
                  type="text"
                  placeholder="e.g. Dry Silica Sand 0.4-1.2mm"
                  value={materialNameInput}
                  onChange={(e) => setMaterialNameInput(e.target.value)}
                />
              </label>
              <label htmlFor={batchIdInputId} className="small">
                Batch ID (optional)
                <input
                  id={batchIdInputId}
                  data-testid="job-sample-batch"
                  type="text"
                  placeholder="e.g. BATCH-2026-Q4"
                  value={batchIdInput}
                  onChange={(e) => setBatchIdInput(e.target.value)}
                />
              </label>
              <label htmlFor={sampleIdInputId} className="small">
                Sample / Specimen ID (optional)
                <input
                  id={sampleIdInputId}
                  data-testid="job-sample-id"
                  type="text"
                  placeholder="e.g. SPEC-TRAY-001"
                  value={sampleIdInput}
                  onChange={(e) => setSampleIdInput(e.target.value)}
                />
              </label>
            </div>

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
                  the immutable original capture. Filtering/restoration may alter edges, small
                  grains, or local intensity.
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
                    I confirm this derived input should be used for analysis and provenance will
                    link the transformation.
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
                    const vBadge = getAssetVerificationBadge(asset);
                    return (
                      <li key={asset.id} className="project-item">
                        <div className="row-between" style={{ gap: 8, width: '100%' }}>
                          <label className="checkbox-row">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleAssetSelection(asset.id)}
                            />
                            <span>
                              <strong>{asset.original_filename}</strong>{' '}
                              <span className="muted small mono">
                                ({asset.sha256.slice(0, 12)})
                              </span>
                            </span>
                          </label>
                          <div className="cip-batch-asset-meta">
                            <StatusPill tone="neutral">
                              {asset.asset_kind === 'video' ? 'VIDEO' : 'IMAGE'}
                            </StatusPill>
                            <StatusPill tone={vBadge.tone}>{vBadge.label}</StatusPill>
                            {vBadge.canVerify && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={verifyingAssetId === asset.id}
                                onClick={() => void handleVerifyAsset(asset.id)}
                              >
                                {verifyingAssetId === asset.id ? 'Verifying...' : 'Verify P15'}
                              </Button>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {selectedVideos.length > 0 && (
              <div className="cip-batch-video-box" data-testid="batch-video-sampling-panel">
                <div className="row-between" style={{ gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                  <div>
                    <strong style={{ fontSize: 13 }}>
                      Bounded Video Frame Sampling ({selectedVideos.length} video selected)
                    </strong>
                    <div className="small muted">
                      16 GB M5 guard: bounded 0.5–5 FPS sampling, max 60 frames (~
                      {videoSampling.estimatedWindowSec}s window).
                    </div>
                  </div>
                  <StatusPill tone="info">STILL / DERIVATIVE EXTRACTION</StatusPill>
                </div>

                <div className="visual-schema-grid">
                  <label className="small">
                    Sample FPS (0.5–5)
                    <input
                      type="number"
                      min={0.5}
                      max={5}
                      step={0.5}
                      value={videoSampleFps}
                      onChange={(e) => setVideoSampleFps(Number(e.target.value))}
                    />
                  </label>
                  <label className="small">
                    Max Frames (1–60)
                    <input
                      type="number"
                      min={1}
                      max={60}
                      step={1}
                      value={videoMaxFrames}
                      onChange={(e) => setVideoMaxFrames(Number(e.target.value))}
                    />
                  </label>
                  <label className="small">
                    Sampling Strategy
                    <select
                      value={videoStrategy}
                      onChange={(e) =>
                        setVideoStrategy(e.target.value as 'uniform' | 'keyframe_hint')
                      }
                    >
                      <option value="uniform">Uniform time interval</option>
                      <option value="keyframe_hint">Keyframe hint priority</option>
                    </select>
                  </label>
                </div>

                <div
                  style={{
                    display: 'flex',
                    gap: 8,
                    marginTop: 10,
                    alignItems: 'center',
                    flexWrap: 'wrap'
                  }}
                >
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={extractingVideoId === selectedVideos[0]!.id}
                    onClick={() => void handleExtractVideoDerivative(selectedVideos[0]!.id)}
                  >
                    {extractingVideoId === selectedVideos[0]!.id
                      ? 'Extracting frame...'
                      : 'Extract Verified Frame Derivative (ffmpeg)'}
                  </Button>
                  <Link to="/live/setup" className="cip-btn cip-btn-secondary cip-btn-sm">
                    Use Live Analysis for Continuous Stream →
                  </Link>
                </div>
                {!packDeclaresVideoSampling(selectedPack ?? undefined) && (
                  <p className="small muted" style={{ margin: '8px 0 0 0' }}>
                    Note: Current built-in pack{' '}
                    <code className="cip-inline-code">{taskPackId}</code> analyzes verified still
                    frames or extracted derivatives cleanly without passing extra schema keys.
                  </p>
                )}
              </div>
            )}

            {selectedVideos.length > 0 && (
              <div className="cip-batch-video-box" data-testid="batch-video-sampling-panel">
                <div className="row-between" style={{ gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                  <div>
                    <strong style={{ fontSize: 13 }}>
                      Bounded Video Frame Sampling ({selectedVideos.length} video selected)
                    </strong>
                    <div className="small muted">
                      16 GB M5 guard: bounded 0.5–5 FPS sampling, max 60 frames (~
                      {videoSampling.estimatedWindowSec}s window).
                    </div>
                  </div>
                  <StatusPill tone="info">STILL / DERIVATIVE EXTRACTION</StatusPill>
                </div>

                <div className="visual-schema-grid">
                  <label className="small">
                    Sample FPS (0.5–5)
                    <input
                      type="number"
                      min={0.5}
                      max={5}
                      step={0.5}
                      value={videoSampleFps}
                      onChange={(e) => setVideoSampleFps(Number(e.target.value))}
                    />
                  </label>
                  <label className="small">
                    Max Frames (1–60)
                    <input
                      type="number"
                      min={1}
                      max={60}
                      step={1}
                      value={videoMaxFrames}
                      onChange={(e) => setVideoMaxFrames(Number(e.target.value))}
                    />
                  </label>
                  <label className="small">
                    Sampling Strategy
                    <select
                      value={videoStrategy}
                      onChange={(e) =>
                        setVideoStrategy(e.target.value as 'uniform' | 'keyframe_hint')
                      }
                    >
                      <option value="uniform">Uniform time interval</option>
                      <option value="keyframe_hint">Keyframe hint priority</option>
                    </select>
                  </label>
                </div>

                <div
                  style={{
                    display: 'flex',
                    gap: 8,
                    marginTop: 10,
                    alignItems: 'center',
                    flexWrap: 'wrap'
                  }}
                >
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={extractingVideoId === selectedVideos[0]!.id}
                    onClick={() => void handleExtractVideoDerivative(selectedVideos[0]!.id)}
                  >
                    {extractingVideoId === selectedVideos[0]!.id
                      ? 'Extracting frame...'
                      : 'Extract Verified Frame Derivative (ffmpeg)'}
                  </Button>
                  <Link to="/live/setup" className="cip-btn cip-btn-secondary cip-btn-sm">
                    Use Live Analysis for Continuous Stream →
                  </Link>
                </div>
                {!packDeclaresVideoSampling(selectedPack ?? undefined) && (
                  <p className="small muted" style={{ margin: '8px 0 0 0' }}>
                    Note: Current built-in pack{' '}
                    <code className="cip-inline-code">{taskPackId}</code> analyzes verified still
                    frames or extracted derivatives cleanly without passing extra schema keys.
                  </p>
                )}
              </div>
            )}

            <div>
              <button
                type="submit"
                className="cip-btn cip-btn-primary cip-btn-md"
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
        </Card>
      )}

      <Card>
        <SectionHeading
          title={`Durable Jobs (${jobs.length})`}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadJobs()}
              disabled={loading}
            >
              {loading ? 'Refreshing...' : 'Refresh Jobs'}
            </Button>
          }
        />

        {jobs.length === 0 ? (
          <EmptyState
            title="No analysis jobs queued"
            description="Submit an inspection run above to process verified project media through the worker pipeline."
          />
        ) : (
          <ul className="list" data-testid="jobs-list">
            {jobs.map((job) => {
              const isActive = ACTIVE_STATES.has(job.state);
              const canRetry = job.state === 'failed' || job.state === 'cancelled';
              const evts = expandedEvents[job.id];
              const result = expandedResults[job.id];
              const isSpotlit = spotlightJob?.id === job.id;
              return (
                <li
                  key={job.id}
                  className="job-card"
                  style={
                    isSpotlit
                      ? { borderColor: 'var(--cip-brand-700)', background: '#FAFBF8' }
                      : undefined
                  }
                >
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
                      <StatusPill tone={jobTone(job.state)}>{job.state}</StatusPill>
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
                    <Button variant="secondary" size="sm" onClick={() => setSpotlightJobId(job.id)}>
                      {isSpotlit ? 'Viewing in Studio' : 'Inspect Run'}
                    </Button>
                    {canSubmitJobs && isActive && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleCancel(job.id)}
                      >
                        Cancel
                      </Button>
                    )}
                    {canSubmitJobs && canRetry && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleRetry(job.id)}
                      >
                        Retry
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleToggleEvents(job.id)}
                    >
                      {evts ? 'Hide Events' : 'Event History'}
                    </Button>
                    {job.state === 'succeeded' && job.result_id && (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleToggleResult(job.id, job.result_id!)}
                        >
                          {result ? 'Hide Result' : 'View Result'}
                        </Button>
                        <Link
                          to="/projects/$projectId/results/$resultId"
                          params={{ projectId, resultId: job.result_id }}
                          className="cip-btn cip-btn-primary cip-btn-sm"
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
                      {typeof result.payload.defect_candidate_count === 'number' && (
                        <div className="muted small">
                          <div>
                            <strong>Surface Anomaly Candidates:</strong>{' '}
                            {String(result.payload.defect_candidate_count)} ·{' '}
                            <strong>Quality Verdict:</strong>{' '}
                            {String(result.payload.capture_quality_verdict ?? 'unknown')} ·{' '}
                            <strong>Space:</strong>{' '}
                            {String(result.payload.coordinate_space ?? 'pixel')}
                            {result.payload.abstained === true ? ' · ABSTAINED' : ''}
                          </div>
                          {result.payload.benchmark_status ===
                            'tier1_public_visa_benchmark_not_factory_qualified' && (
                            <div>
                              <strong>Status:</strong> Tier 1 VisA benchmark only (not factory
                              qualified) ·{' '}
                              {result.payload.human_review_required === true
                                ? 'Human review required'
                                : 'Review optional'}
                            </div>
                          )}
                        </div>
                      )}
                      {typeof result.payload.feature_count === 'number' &&
                        Boolean(result.payload.morphology_summary) && (
                          <div className="muted small">
                            <div>
                              <strong>Morphology Features:</strong>{' '}
                              {String(result.payload.feature_count)} ·{' '}
                              <strong>Coordinate Space:</strong>{' '}
                              {String(result.payload.coordinate_space ?? 'pixel')}
                              {result.payload.abstained === true ? ' · ABSTAINED' : ''}
                            </div>
                            {(() => {
                              const ms = result.payload.morphology_summary as Record<
                                string,
                                unknown
                              >;
                              return (
                                <div>
                                  <strong>D50:</strong>{' '}
                                  {typeof ms.d50_um === 'number'
                                    ? `${String(ms.d50_um)} um`
                                    : `${String(ms.d50_px ?? 0)} px`}{' '}
                                  · <strong>Circularity:</strong> {String(ms.mean_circularity ?? 0)}{' '}
                                  · <strong>Solidity:</strong> {String(ms.mean_solidity ?? 0)}
                                </div>
                              );
                            })()}
                            {result.payload.benchmark_status ===
                              'tier1_public_zenodo_benchmark_not_lab_qualified' && (
                              <div>
                                <strong>Qualification status:</strong> Zenodo non-clinical benchmark
                                · Not lab qualified
                              </div>
                            )}
                          </div>
                        )}
                      {typeof result.payload.detected_region_count !== 'number' &&
                        typeof result.payload.visible_particle_count !== 'number' &&
                        typeof result.payload.defect_candidate_count !== 'number' &&
                        typeof result.payload.feature_count !== 'number' && (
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
                                  className="cip-btn cip-btn-secondary cip-btn-sm"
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
      </Card>
    </div>
  );
}
