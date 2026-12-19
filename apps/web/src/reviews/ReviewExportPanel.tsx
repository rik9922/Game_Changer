import type {
  AnalysisJob,
  AnalysisResult,
  AnnotationKind,
  AnnotationRecord,
  ExportArtifact,
  ExportFormat,
  MediaAsset,
  ResultComparisonResponse,
  ResultProvenanceManifest,
  ReviewDecision,
  ReviewListResponse
} from '@camera-intel/api-contracts';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  type CanvasOverlayBox,
  VisualCanvasViewer,
  extractResultOverlayBoxes
} from '../components/VisualCanvasViewer.js';
import {
  Button,
  Card,
  EmptyState,
  ErrorAlert,
  PageHeader,
  SectionHeading,
  StatusPill,
  type StatusTone
} from '../components/ui/index.js';
import {
  ApiClientError,
  compareProjectResults,
  createExportArtifact,
  createResultAnnotation,
  createResultReview,
  downloadExportFile,
  getAnalysisResult,
  getResultProvenance,
  listProjectAnalysisJobs,
  listResultAnnotations,
  listResultExports,
  listResultReviews,
  patchResultAnnotation
} from '../lib/api.js';

export interface ReviewExportPanelProps {
  projectId: string;
  workspaceName?: string;
  initialResultId?: string;
  canAnnotate: boolean;
  canApprove: boolean;
  assets: MediaAsset[];
}

interface SucceededJobOption {
  job: AnalysisJob;
  result: AnalysisResult;
}

interface QueuePriority {
  label: 'HIGH' | 'MEDIUM' | 'LOW';
  tone: StatusTone;
}

export function getQueuePriority(result: AnalysisResult): QueuePriority {
  if (result.status !== 'complete') {
    return { label: 'HIGH', tone: 'warning' };
  }
  const payload = result.payload as Record<string, unknown>;
  if (payload.abstained === true || payload.human_review_required === true) {
    return { label: 'HIGH', tone: 'warning' };
  }
  if (typeof payload.foreign_object_count === 'number' && payload.foreign_object_count > 0) {
    return { label: 'MEDIUM', tone: 'info' };
  }
  if (typeof payload.defect_candidate_count === 'number' && payload.defect_candidate_count > 0) {
    return { label: 'MEDIUM', tone: 'info' };
  }
  return { label: 'LOW', tone: 'neutral' };
}

export interface ReviewPrimarySummary {
  label: string;
  count: number | null;
  unitLabel: string;
  queueText: string;
}

export function getReviewPrimarySummary(result: AnalysisResult): ReviewPrimarySummary {
  const payload = result.payload as Record<string, unknown>;
  if (typeof payload.visible_particle_count === 'number') {
    return {
      label: 'Visible particles',
      count: payload.visible_particle_count,
      unitLabel: 'particles',
      queueText: `${payload.visible_particle_count} particles`
    };
  }
  if (typeof payload.defect_candidate_count === 'number') {
    return {
      label: 'Surface anomaly candidates',
      count: payload.defect_candidate_count,
      unitLabel: 'candidates',
      queueText: `${payload.defect_candidate_count} candidates`
    };
  }
  if (typeof payload.feature_count === 'number') {
    return {
      label: 'Morphology features',
      count: payload.feature_count,
      unitLabel: 'features',
      queueText: `${payload.feature_count} features`
    };
  }
  if (typeof payload.detected_region_count === 'number') {
    return {
      label: 'Detected regions',
      count: payload.detected_region_count,
      unitLabel: 'regions',
      queueText: `${payload.detected_region_count} regions`
    };
  }
  return {
    label: 'Primary count',
    count: null,
    unitLabel: '',
    queueText: 'result ready'
  };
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

export function extractReviewOverlayBoxes(
  resultPayload: Record<string, unknown> | undefined,
  annotations: AnnotationRecord[]
): CanvasOverlayBox[] {
  const boxes = extractResultOverlayBoxes(resultPayload);

  for (const ann of annotations) {
    const geom = ann.geometry as Record<string, unknown>;
    if (
      typeof geom.x === 'number' &&
      typeof geom.y === 'number' &&
      typeof geom.width === 'number' &&
      typeof geom.height === 'number'
    ) {
      boxes.push({
        id: ann.id,
        bbox: {
          x: Number(geom.x),
          y: Number(geom.y),
          width: Number(geom.width),
          height: Number(geom.height)
        },
        label: `${ann.kind}: ${ann.body.slice(0, 18)}`,
        tone: 'annotation'
      });
    }
  }
  return boxes;
}

export function ReviewExportPanel({
  projectId,
  workspaceName,
  initialResultId,
  canAnnotate,
  canApprove,
  assets
}: ReviewExportPanelProps) {
  const annKindId = useId();
  const annBodyId = useId();
  const reviewNoteId = useId();
  const reviewDecisionId = useId();
  const reviewRationaleId = useId();
  const exportFormatId = useId();
  const redactCheckId = useId();
  const compareRightId = useId();

  const [options, setOptions] = useState<SucceededJobOption[]>([]);
  const [selectedResultId, setSelectedResultId] = useState<string>('');
  const [compareTargetId, setCompareTargetId] = useState<string>('');
  const [loadingResults, setLoadingResults] = useState(false);

  const [provenance, setProvenance] = useState<ResultProvenanceManifest | null>(null);
  const [annotationsList, setAnnotationsList] = useState<AnnotationRecord[]>([]);
  const [reviewsData, setReviewsData] = useState<ReviewListResponse | null>(null);
  const [exportsList, setExportsList] = useState<ExportArtifact[]>([]);
  const [comparison, setComparison] = useState<ResultComparisonResponse | null>(null);

  const [annKind, setAnnKind] = useState<AnnotationKind>('comment');
  const [annBody, setAnnBody] = useState('');
  const [reviewDecision, setReviewDecision] = useState<ReviewDecision>('approved');
  const [reviewRationale, setReviewRationale] = useState('');
  const [exportFormat, setExportFormat] = useState<ExportFormat>('json');
  const [redactSensitive, setRedactSensitive] = useState(true);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const refreshProjectResults = useCallback(async () => {
    setLoadingResults(true);
    setError(null);
    try {
      const jobs = await listProjectAnalysisJobs(projectId);
      const succeeded = jobs.filter((job) => job.state === 'succeeded' && job.result_id);
      const loaded: SucceededJobOption[] = [];
      for (const job of succeeded.slice(0, 12)) {
        if (!job.result_id) continue;
        try {
          const result = await getAnalysisResult(job.result_id);
          loaded.push({ job, result });
        } catch {
          // Skip jobs without readable results
        }
      }
      setOptions(loaded);
      setSelectedResultId((prev) => {
        if (initialResultId && loaded.some((item) => item.result.id === initialResultId)) {
          return initialResultId;
        }
        if (prev && loaded.some((item) => item.result.id === prev)) {
          return prev;
        }
        return loaded[0]?.result.id ?? '';
      });
      setCompareTargetId((prev) => {
        if (prev && loaded.some((item) => item.result.id === prev)) {
          return prev;
        }
        return loaded[1]?.result.id ?? loaded[0]?.result.id ?? '';
      });
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setLoadingResults(false);
    }
  }, [projectId, initialResultId]);

  const loadSelectedDetails = useCallback(async (resultId: string, redact: boolean) => {
    if (!resultId) {
      setProvenance(null);
      setAnnotationsList([]);
      setReviewsData(null);
      setExportsList([]);
      return;
    }
    setError(null);
    try {
      const [prov, anns, revs, exps] = await Promise.all([
        getResultProvenance(resultId, redact),
        listResultAnnotations(resultId),
        listResultReviews(resultId),
        listResultExports(resultId)
      ]);
      setProvenance(prov);
      setAnnotationsList(anns);
      setReviewsData(revs);
      setExportsList(exps);
    } catch (err) {
      setError(getErrorText(err));
    }
  }, []);

  useEffect(() => {
    setComparison(null);
    void refreshProjectResults();
  }, [refreshProjectResults]);

  useEffect(() => {
    void loadSelectedDetails(selectedResultId, redactSensitive);
  }, [selectedResultId, redactSensitive, loadSelectedDetails]);

  useEffect(() => {
    if (initialResultId && options.some((opt) => opt.result.id === initialResultId)) {
      setSelectedResultId(initialResultId);
    }
  }, [initialResultId, options]);

  const activeOption = useMemo(
    () => options.find((opt) => opt.result.id === selectedResultId) ?? null,
    [options, selectedResultId]
  );

  const canvasOverlays = useMemo(
    () => extractReviewOverlayBoxes(activeOption?.result.payload, annotationsList),
    [activeOption, annotationsList]
  );

  const primaryImageUrl = useMemo(() => {
    const src = provenance?.source_media[0];
    if (!src || !src.mime_type.startsWith('image/')) return null;
    if (src.verification_status && src.verification_status !== 'verified') return null;
    const derivId = activeOption?.job.input_manifest[0]?.input_derivative_id;
    if (typeof derivId === 'string' && derivId.length > 0) {
      return `/api/v1/assets/${encodeURIComponent(src.media_asset_id)}/derivatives/${encodeURIComponent(derivId)}/content`;
    }
    return `/api/v1/assets/${encodeURIComponent(src.media_asset_id)}/content`;
  }, [provenance, activeOption]);

  const activeAssetId = activeOption?.job.input_manifest[0]?.asset_id;
  const activeAsset = assets.find((asset) => asset.id === activeAssetId) ?? null;
  const activeFilename =
    provenance?.source_media[0]?.original_filename ??
    activeAsset?.original_filename ??
    activeOption?.job.id ??
    'Selected result';
  const activePriority = activeOption ? getQueuePriority(activeOption.result) : null;
  const officialStatus = reviewsData?.official_status ?? 'pending_review';
  const modelPayload = (activeOption?.result.payload ?? {}) as Record<string, unknown>;

  async function handleCreateAnnotation(e: FormEvent) {
    e.preventDefault();
    if (!selectedResultId || !annBody.trim()) return;
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const created = await createResultAnnotation(selectedResultId, {
        kind: annKind,
        body: annBody.trim()
      });
      setAnnBody('');
      setStatusMessage(`Annotation ${created.id} saved (rev ${created.revision}).`);
      await loadSelectedDetails(selectedResultId, redactSensitive);
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleAnnotationStatus(ann: AnnotationRecord) {
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const nextStatus = ann.status === 'open' ? 'resolved' : 'open';
      const updated = await patchResultAnnotation(ann.id, {
        expected_revision: ann.revision,
        status: nextStatus
      });
      setStatusMessage(
        `Annotation ${updated.id} marked ${updated.status} (rev ${updated.revision}).`
      );
      await loadSelectedDetails(selectedResultId, redactSensitive);
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitReview(e: FormEvent) {
    e.preventDefault();
    if (!selectedResultId || !reviewRationale.trim()) return;
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const created = await createResultReview(selectedResultId, {
        decision: reviewDecision,
        rationale: reviewRationale.trim(),
        evidence_refs: [{ result_id: selectedResultId }]
      });
      setReviewRationale('');
      setStatusMessage(`Official review #${created.revision} recorded: ${created.decision}.`);
      await loadSelectedDetails(selectedResultId, redactSensitive);
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickReview(decision: ReviewDecision) {
    if (!selectedResultId || reviewRationale.trim().length < 3) return;
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const created = await createResultReview(selectedResultId, {
        decision,
        rationale: reviewRationale.trim(),
        evidence_refs: [{ result_id: selectedResultId }]
      });
      setReviewDecision(decision);
      setReviewRationale('');
      setStatusMessage(`Official review #${created.revision} recorded: ${created.decision}.`);
      await loadSelectedDetails(selectedResultId, redactSensitive);
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCompare() {
    if (!selectedResultId || !compareTargetId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await compareProjectResults(projectId, selectedResultId, compareTargetId);
      setComparison(res);
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateExport(e: FormEvent) {
    e.preventDefault();
    if (!selectedResultId) return;
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const created = await createExportArtifact({
        result_id: selectedResultId,
        format: exportFormat,
        redact_sensitive_metadata: redactSensitive,
        include_annotations: true,
        include_corrections: true,
        include_reviews: true
      });
      setStatusMessage(
        `Export ${created.id} (${created.format}) created · sha256:${created.sha256.slice(0, 12)}`
      );
      await loadSelectedDetails(selectedResultId, redactSensitive);
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDownload(artifact: ExportArtifact) {
    setBusy(true);
    setError(null);
    try {
      const file = await downloadExportFile(artifact.id);
      const url = URL.createObjectURL(file.blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = file.filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setStatusMessage(
        `Downloaded ${file.filename} (verified sha256:${(file.sha256 ?? artifact.sha256).slice(0, 12)})`
      );
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="cip-page-stack"
      aria-label="Review, Provenance and Export"
      data-testid="review-export-panel"
    >
      <PageHeader
        context={workspaceName ?? 'WORKSPACE'}
        title="Review queue"
        subtitle="Human sign-off separates model predictions from approved findings."
        actions={
          <div className="row">
            {activeOption && (
              <Link
                to="/projects/$projectId/results/$resultId"
                params={{ projectId, resultId: activeOption.result.id }}
                className="cip-btn cip-btn-secondary cip-btn-md"
              >
                Result lineage →
              </Link>
            )}
            <Button
              type="button"
              variant="secondary"
              disabled={loadingResults}
              onClick={() => void refreshProjectResults()}
            >
              {loadingResults ? 'Refreshing...' : 'Refresh completed results'}
            </Button>
          </div>
        }
      />

      {error && (
        <div data-testid="review-error">
          <ErrorAlert message={error} />
        </div>
      )}
      {statusMessage && (
        <p className="alert success" data-testid="review-status-message">
          {statusMessage}
        </p>
      )}

      {options.length === 0 ? (
        <Card>
          <EmptyState
            title="No completed results"
            description="Run an analysis job first, then refresh the queue."
          />
        </Card>
      ) : (
        <>
          <div className="rv-layout">
            <Card>
              <SectionHeading
                title="Items awaiting review"
                action={<StatusPill tone="warning">{options.length} RESULTS</StatusPill>}
              />
              <div className="rv-queue-list" aria-label="Completed analysis results">
                {options.map((opt) => {
                  const asset = assets.find(
                    (item) => item.id === opt.job.input_manifest[0]?.asset_id
                  );
                  const priority = getQueuePriority(opt.result);
                  const summary = getReviewPrimarySummary(opt.result);
                  const isActive = opt.result.id === selectedResultId;
                  return (
                    <button
                      key={opt.result.id}
                      type="button"
                      aria-pressed={isActive}
                      className={`rv-queue-item${isActive ? ' active' : ''}`}
                      onClick={() => setSelectedResultId(opt.result.id)}
                    >
                      <span className="rv-queue-thumb" aria-hidden="true">
                        {asset &&
                        asset.state === 'ready' &&
                        asset.verification_status === 'verified' &&
                        asset.mime_type.startsWith('image/') ? (
                          <img
                            src={`/api/v1/assets/${encodeURIComponent(asset.id)}/content`}
                            alt=""
                            loading="lazy"
                          />
                        ) : (
                          <span>{summary.count ?? '—'}</span>
                        )}
                      </span>
                      <span className="rv-queue-main">
                        <strong>{asset?.original_filename ?? opt.job.task_pack_id}</strong>
                        <span className="small muted">
                          {opt.job.task_pack_id} · {opt.result.status} · {summary.queueText}
                        </span>
                      </span>
                      <StatusPill tone={priority.tone}>{priority.label}</StatusPill>
                    </button>
                  );
                })}
              </div>
            </Card>

            <Card className="rv-focus">
              {activeOption ? (
                <>
                  <div className="rv-focus-head">
                    <div>
                      <p className="cip-eyebrow">ACTIVE RESULT</p>
                      <h2 className="cip-h2">{activeFilename}</h2>
                      <p className="small muted">
                        {activeOption.job.task_pack_id}@{activeOption.job.task_pack_version} ·{' '}
                        <code>{activeOption.result.id}</code>
                      </p>
                    </div>
                    {activePriority && (
                      <StatusPill tone={activePriority.tone}>{activePriority.label}</StatusPill>
                    )}
                  </div>

                  <VisualCanvasViewer
                    title="Visual Overlay & Inspection Review"
                    imageUrl={primaryImageUrl}
                    emptyMessage="Source image preview unavailable for this result."
                    overlays={canvasOverlays}
                    pickMode="none"
                    footerNote={
                      activeOption
                        ? `Showing ${canvasOverlays.length} overlay(s) from ${activeOption.job.task_pack_id} (${String(activeOption.result.payload.coordinate_space ?? 'pixel')}).`
                        : undefined
                    }
                  />

                  <div className="rv-model-block">
                    <p className="cip-eyebrow">MODEL OUTPUT</p>
                    <div className="rv-model-facts">
                      {(() => {
                        const primary = getReviewPrimarySummary(activeOption.result);
                        return (
                          <div>
                            <span className="small muted">{primary.label}</span>
                            <strong>{primary.count ?? 'Not reported'}</strong>
                          </div>
                        );
                      })()}
                      {typeof modelPayload.defect_candidate_count === 'number' ? (
                        <div>
                          <span className="small muted">Capture quality verdict</span>
                          <strong>
                            {String(modelPayload.capture_quality_verdict ?? 'unknown')}
                          </strong>
                        </div>
                      ) : (
                        <div>
                          <span className="small muted">Foreign objects</span>
                          <strong>
                            {typeof modelPayload.foreign_object_count === 'number'
                              ? modelPayload.foreign_object_count
                              : 'Not reported'}
                          </strong>
                        </div>
                      )}
                      {(() => {
                        const primary = getReviewPrimarySummary(activeOption.result);
                        return (
                          <div>
                            <span className="small muted">{primary.label}</span>
                            <strong>{primary.count ?? 'Not reported'}</strong>
                          </div>
                        );
                      })()}
                      {typeof modelPayload.defect_candidate_count === 'number' ? (
                        <div>
                          <span className="small muted">Capture quality verdict</span>
                          <strong>
                            {String(modelPayload.capture_quality_verdict ?? 'unknown')}
                          </strong>
                        </div>
                      ) : (
                        <div>
                          <span className="small muted">Foreign objects</span>
                          <strong>
                            {typeof modelPayload.foreign_object_count === 'number'
                              ? modelPayload.foreign_object_count
                              : 'Not reported'}
                          </strong>
                        </div>
                      )}
                      <div>
                        <span className="small muted">Coordinate space</span>
                        <strong>{String(modelPayload.coordinate_space ?? 'pixel')}</strong>
                      </div>
                      <div>
                        <span className="small muted">Result status</span>
                        <strong>{activeOption.result.status}</strong>
                      </div>
                      {modelPayload.morphology_summary &&
                      typeof modelPayload.morphology_summary === 'object'
                        ? (() => {
                            const ms = modelPayload.morphology_summary as Record<string, unknown>;
                            const d50Text =
                              typeof ms.d50_um === 'number'
                                ? `${String(ms.d50_um)} um`
                                : `${String(ms.d50_px ?? 0)} px`;
                            return (
                              <>
                                <div>
                                  <span className="small muted">Median eq. diameter (D50)</span>
                                  <strong>{d50Text}</strong>
                                </div>
                                <div>
                                  <span className="small muted">Circularity / Solidity</span>
                                  <strong>
                                    {String(ms.mean_circularity ?? 0)} /{' '}
                                    {String(ms.mean_solidity ?? 0)}
                                  </strong>
                                </div>
                              </>
                            );
                          })()
                        : null}
                      {modelPayload.benchmark_status ===
                      'tier1_public_visa_benchmark_not_factory_qualified' ? (
                        <div>
                          <span className="small muted">Qualification status</span>
                          <StatusPill tone="warning">
                            VisA benchmark ·{' '}
                            {modelPayload.human_review_required === true
                              ? 'Human review required'
                              : 'Not factory qualified'}
                          </StatusPill>
                        </div>
                      ) : null}
                      {modelPayload.benchmark_status ===
                      'tier1_public_zenodo_benchmark_not_lab_qualified' ? (
                        <div>
                          <span className="small muted">Qualification status</span>
                          <StatusPill tone="info">
                            Zenodo non-clinical benchmark · Not lab qualified
                          </StatusPill>
                        </div>
                      ) : null}
                      {modelPayload.shape_statistics &&
                      typeof modelPayload.shape_statistics === 'object' ? (
                        <div>
                          <span className="small muted">Mean circularity</span>
                          <strong>
                            {String(
                              (
                                (modelPayload.shape_statistics as Record<string, unknown>)
                                  .circularity as Record<string, unknown> | undefined
                              )?.mean ?? 'n/a'
                            )}
                          </strong>
                        </div>
                      ) : null}
                      {provenance?.sample_identification?.batch_id ||
                      provenance?.sample_identification?.material_name ? (
                        <div>
                          <span className="small muted">Sample / Batch</span>
                          <strong>
                            {provenance.sample_identification.material_name ?? 'Material'} ·{' '}
                            {provenance.sample_identification.batch_id ?? 'No batch'}
                          </strong>
                        </div>
                      ) : null}
                    </div>
                    {Array.isArray(modelPayload.abstention_reasons) &&
                    modelPayload.abstention_reasons.length > 0 ? (
                      <p className="small muted">
                        Abstention reasons:{' '}
                        {(modelPayload.abstention_reasons as unknown[])
                          .map((r) => String(r))
                          .join(' | ')}
                      </p>
                    ) : null}
                  </div>

                  <div className="rv-human-decision">
                    <p className="cip-eyebrow">HUMAN-APPROVED RESULT</p>
                    <div className="rv-human-status">
                      <strong data-testid="official-review-status">
                        {officialStatus.replaceAll('_', ' ').toUpperCase()}
                      </strong>
                      <span className="small muted">
                        {reviewsData?.reviews.length ?? 0} recorded decision(s)
                      </span>
                    </div>
                    <label className="rv-note-field" htmlFor={reviewNoteId}>
                      <span className="small">Reviewer note</span>
                      <input
                        id={reviewNoteId}
                        type="text"
                        value={reviewRationale}
                        onChange={(e) => setReviewRationale(e.target.value)}
                        placeholder="Add the evidence basis for this decision"
                        data-testid="review-quick-note"
                      />
                    </label>
                    <div className="rv-actions">
                      {canApprove && (
                        <Button
                          type="button"
                          disabled={busy || reviewRationale.trim().length < 3}
                          onClick={() => void handleQuickReview('approved')}
                        >
                          Approve result
                        </Button>
                      )}
                      {canAnnotate && (
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={busy || reviewRationale.trim().length < 3}
                          onClick={() => void handleQuickReview('reanalysis_requested')}
                        >
                          Request correction
                        </Button>
                      )}
                    </div>
                    <p className="small muted">
                      A note of at least 3 characters is required. Decision, actor and timestamp are
                      recorded and cannot be overwritten.
                    </p>
                  </div>
                </>
              ) : (
                <EmptyState
                  title="Select a result"
                  description="Choose an item from the review queue to inspect its evidence."
                />
              )}
            </Card>
          </div>

          {provenance && (
            <Card data-testid="provenance-summary">
              <SectionHeading title="Cryptographic provenance" />
              <p className="small">
                <strong data-testid="provenance-media-badge">
                  {provenance.all_source_media_verified
                    ? 'ALL SOURCE MEDIA VERIFIED'
                    : 'SOURCE MEDIA INTEGRITY WARNING'}
                </strong>{' '}
                · Official status:{' '}
                <strong>{reviewsData?.official_status ?? 'pending_review'}</strong> · Measurements:{' '}
                {provenance.measurement_summary.count} (validated:{' '}
                {provenance.measurement_summary.validated_count})
              </p>
              <p className="muted small">
                Provenance SHA-256: <code>{provenance.provenance_sha256}</code>
                {provenance.job.manifest_sha256 && (
                  <>
                    {' '}
                    · Task Pack SHA-256: <code>{provenance.job.manifest_sha256.slice(0, 16)}</code>
                  </>
                )}
                {provenance.sample_identification?.batch_id && (
                  <> · Batch: {provenance.sample_identification.batch_id}</>
                )}
                {provenance.sample_identification?.material_name && (
                  <> · Material: {provenance.sample_identification.material_name}</>
                )}
              </p>
              <ul className="list">
                {provenance.source_media.map((src) => (
                  <li key={src.media_asset_id} className="small">
                    <strong>{src.original_filename}</strong> · integrity:{' '}
                    <strong>{src.integrity_status}</strong> · sha256:{' '}
                    <code>{src.recorded_sha256.slice(0, 16)}</code>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <div className="cip-card cip-card-pad-default" data-testid="annotations-section">
            <h3>Annotations ({annotationsList.length})</h3>
            {canAnnotate && (
              <form className="inline-form" onSubmit={(e) => void handleCreateAnnotation(e)}>
                <label htmlFor={annKindId}>
                  Kind{' '}
                  <select
                    id={annKindId}
                    value={annKind}
                    onChange={(e) => setAnnKind(e.target.value as AnnotationKind)}
                  >
                    <option value="comment">comment</option>
                    <option value="region">region</option>
                    <option value="finding_note">finding_note</option>
                  </select>
                </label>
                <label htmlFor={annBodyId}>
                  Note{' '}
                  <input
                    id={annBodyId}
                    type="text"
                    value={annBody}
                    onChange={(e) => setAnnBody(e.target.value)}
                    placeholder="Record review observation or region note"
                    required
                  />
                </label>
                <button
                  type="submit"
                  className="cip-btn cip-btn-primary cip-btn-sm"
                  disabled={busy || !annBody.trim()}
                >
                  Add Annotation
                </button>
              </form>
            )}
            {annotationsList.length === 0 ? (
              <p className="muted small">No annotations recorded for this result yet.</p>
            ) : (
              <ul className="list">
                {annotationsList.map((ann) => (
                  <li key={ann.id} className="project-item small">
                    <div>
                      <strong>[{ann.kind}]</strong> {ann.body}{' '}
                      <span className="muted">
                        ({ann.status}, rev {ann.revision})
                      </span>
                    </div>
                    {canAnnotate && (
                      <button
                        type="button"
                        className="cip-btn cip-btn-secondary cip-btn-sm"
                        disabled={busy}
                        onClick={() => void handleToggleAnnotationStatus(ann)}
                      >
                        {ann.status === 'open' ? 'Resolve' : 'Reopen'}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="cip-card cip-card-pad-default" data-testid="official-reviews-section">
            <h3>Official Review Decisions ({reviewsData?.reviews.length ?? 0})</h3>
            {canApprove ? (
              <form className="inline-form" onSubmit={(e) => void handleSubmitReview(e)}>
                <label htmlFor={reviewDecisionId}>
                  Decision{' '}
                  <select
                    id={reviewDecisionId}
                    value={reviewDecision}
                    onChange={(e) => setReviewDecision(e.target.value as ReviewDecision)}
                  >
                    <option value="approved">approved</option>
                    <option value="rejected">rejected</option>
                    <option value="reanalysis_requested">reanalysis_requested</option>
                  </select>
                </label>
                <label htmlFor={reviewRationaleId}>
                  Rationale{' '}
                  <input
                    id={reviewRationaleId}
                    type="text"
                    value={reviewRationale}
                    onChange={(e) => setReviewRationale(e.target.value)}
                    placeholder="Evidence basis for official decision"
                    required
                  />
                </label>
                <button
                  type="submit"
                  className="cip-btn cip-btn-primary cip-btn-sm"
                  disabled={busy || reviewRationale.trim().length < 3}
                >
                  Submit Official Review
                </button>
              </form>
            ) : (
              <p className="muted small">
                Official review sign-off requires workspace owner or admin role.
              </p>
            )}
            {reviewsData && reviewsData.reviews.length > 0 && (
              <ul className="list">
                {reviewsData.reviews.map((rev) => (
                  <li key={rev.id} className="small">
                    <strong>
                      #{rev.revision} {rev.decision}
                    </strong>{' '}
                    — {rev.rationale}{' '}
                    <span className="muted">
                      (snapshot:{rev.provenance_snapshot_sha256.slice(0, 12)})
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {options.length >= 2 && (
            <div className="cip-card cip-card-pad-default" data-testid="comparison-section">
              <h3>Compare Results</h3>
              <div className="inline-form">
                <label htmlFor={compareRightId}>
                  Compare against{' '}
                  <select
                    id={compareRightId}
                    value={compareTargetId}
                    onChange={(e) => setCompareTargetId(e.target.value)}
                  >
                    {options.map((opt) => (
                      <option key={opt.result.id} value={opt.result.id}>
                        {opt.job.task_pack_id} · {opt.result.id}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="cip-btn cip-btn-secondary cip-btn-sm"
                  disabled={busy}
                  onClick={() => void handleCompare()}
                >
                  Compare Results
                </button>
              </div>
              {comparison && (
                <p className="small">
                  Same Task Pack: <strong>{String(comparison.diff.same_task_pack)}</strong> · Same
                  Source Media: <strong>{String(comparison.diff.same_source_media)}</strong> ·
                  Particle Count Delta:{' '}
                  <strong>{String(comparison.diff.particle_count_delta ?? 'n/a')}</strong> ·
                  Adjusted Delta:{' '}
                  <strong>{String(comparison.diff.adjusted_particle_count_delta ?? 'n/a')}</strong>
                </p>
              )}
            </div>
          )}

          <div className="cip-card cip-card-pad-default" data-testid="exports-section">
            <h3>Verifiable Exports ({exportsList.length})</h3>
            {canAnnotate && (
              <form className="inline-form" onSubmit={(e) => void handleGenerateExport(e)}>
                <label htmlFor={exportFormatId}>
                  Format{' '}
                  <select
                    id={exportFormatId}
                    data-testid="export-format-select"
                    value={exportFormat}
                    onChange={(e) => setExportFormat(e.target.value as ExportFormat)}
                  >
                    <option value="json">json</option>
                    <option value="csv">csv</option>
                    <option value="html">html</option>
                    <option value="pdf">pdf (Verifiable Report)</option>
                    <option value="overlay_png">overlay_png (Rendered Visual Overlays)</option>
                  </select>
                </label>
                <label htmlFor={redactCheckId}>
                  <input
                    id={redactCheckId}
                    type="checkbox"
                    checked={redactSensitive}
                    onChange={(e) => setRedactSensitive(e.target.checked)}
                  />{' '}
                  Redact GPS/EXIF &amp; PII
                </label>
                <button
                  type="submit"
                  className="cip-btn cip-btn-primary cip-btn-sm"
                  disabled={busy}
                >
                  Generate Export
                </button>
              </form>
            )}
            {exportsList.length > 0 && (
              <ul className="list">
                {exportsList.map((exp) => (
                  <li key={exp.id} className="project-item small">
                    <div>
                      <strong>
                        {exp.id}.{exp.format}
                      </strong>{' '}
                      ({exp.byte_size} B, {exp.redacted ? 'redacted' : 'unredacted'}) · sha256:{' '}
                      <code>{exp.sha256.slice(0, 14)}</code>
                    </div>
                    <button
                      type="button"
                      className="cip-btn cip-btn-secondary cip-btn-sm"
                      data-testid={`download-export-${exp.id}`}
                      disabled={busy}
                      onClick={() => void handleDownload(exp)}
                    >
                      Download
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
