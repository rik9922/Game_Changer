import type {
  AnalysisJob,
  AnalysisResult,
  AnnotationKind,
  AnnotationRecord,
  ExportArtifact,
  ExportFormat,
  ResultComparisonResponse,
  ResultProvenanceManifest,
  ReviewDecision,
  ReviewListResponse
} from '@camera-intel/api-contracts';
import { type FormEvent, useCallback, useEffect, useId, useMemo, useState } from 'react';
import { type CanvasOverlayBox, VisualCanvasViewer } from '../components/VisualCanvasViewer.js';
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
  initialResultId?: string;
  canAnnotate: boolean;
  canApprove: boolean;
}

interface SucceededJobOption {
  job: AnalysisJob;
  result: AnalysisResult;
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
  const boxes: CanvasOverlayBox[] = [];
  const items = Array.isArray(resultPayload?.items) ? resultPayload.items : [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const itemRec = item as Record<string, unknown>;
    const regions = Array.isArray(itemRec.regions) ? itemRec.regions : [];
    regions.forEach((reg, idx) => {
      if (!reg || typeof reg !== 'object') return;
      const r = reg as Record<string, unknown>;
      const bbox = r.bbox_px as Record<string, unknown> | undefined;
      if (!bbox || typeof bbox.x !== 'number' || typeof bbox.y !== 'number') return;
      const centroid = r.centroid_px as Record<string, unknown> | undefined;
      boxes.push({
        id: `reg_${idx + 1}`,
        bbox: {
          x: Number(bbox.x),
          y: Number(bbox.y),
          width: Number(bbox.width ?? 10),
          height: Number(bbox.height ?? 10)
        },
        ...(centroid && typeof centroid.x === 'number' && typeof centroid.y === 'number'
          ? { centroid: { x: Number(centroid.x), y: Number(centroid.y) } }
          : {}),
        label:
          typeof r.area_px === 'number'
            ? `R${idx + 1} (${Math.round(r.area_px)}px)`
            : `R${idx + 1}`,
        tone: 'region'
      });
    });

    const instances = Array.isArray(itemRec.instances) ? itemRec.instances : [];
    for (const inst of instances) {
      if (!inst || typeof inst !== 'object') continue;
      const i = inst as Record<string, unknown>;
      const bbox = i.bbox_px as Record<string, unknown> | undefined;
      if (!bbox || typeof bbox.x !== 'number' || typeof bbox.y !== 'number') continue;
      const centroid = i.centroid_px as Record<string, unknown> | undefined;
      const classLabel = typeof i.class_label === 'string' ? i.class_label : 'granular_particle';
      const instId = typeof i.instance_id === 'string' ? i.instance_id : `pt_${boxes.length + 1}`;
      boxes.push({
        id: instId,
        bbox: {
          x: Number(bbox.x),
          y: Number(bbox.y),
          width: Number(bbox.width ?? 10),
          height: Number(bbox.height ?? 10)
        },
        ...(centroid && typeof centroid.x === 'number' && typeof centroid.y === 'number'
          ? { centroid: { x: Number(centroid.x), y: Number(centroid.y) } }
          : {}),
        label: `${instId} · ${classLabel}`,
        tone: classLabel === 'foreign_object' ? 'foreign' : 'particle'
      });
    }
  }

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
  initialResultId,
  canAnnotate,
  canApprove
}: ReviewExportPanelProps) {
  const resultSelectId = useId();
  const annKindId = useId();
  const annBodyId = useId();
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
    const derivId = activeOption?.job.input_manifest[0]?.input_derivative_id;
    if (typeof derivId === 'string' && derivId.length > 0) {
      return `/api/v1/assets/${encodeURIComponent(src.media_asset_id)}/derivatives/${encodeURIComponent(derivId)}/content`;
    }
    return `/api/v1/assets/${encodeURIComponent(src.media_asset_id)}/content`;
  }, [provenance, activeOption]);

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
    <section
      className="card"
      aria-label="Review, Provenance and Export"
      data-testid="review-export-panel"
    >
      <div className="project-item">
        <h2>Review, Provenance &amp; Export</h2>
        <button
          type="button"
          className="btn-secondary"
          disabled={loadingResults}
          onClick={() => void refreshProjectResults()}
        >
          {loadingResults ? 'Refreshing...' : 'Refresh Completed Results'}
        </button>
      </div>

      {error && (
        <div className="alert error" role="alert" data-testid="review-error">
          {error}
        </div>
      )}
      {statusMessage && (
        <p className="muted small" data-testid="review-status-message">
          {statusMessage}
        </p>
      )}

      {options.length === 0 ? (
        <p className="muted">
          No completed analysis results in this project yet. Run an analysis job first, then click
          Refresh Completed Results.
        </p>
      ) : (
        <>
          <div className="inline-form">
            <label htmlFor={resultSelectId}>
              Active Result{' '}
              <select
                id={resultSelectId}
                data-testid="review-result-select"
                value={selectedResultId}
                onChange={(e) => setSelectedResultId(e.target.value)}
              >
                {options.map((opt) => (
                  <option key={opt.result.id} value={opt.result.id}>
                    {opt.job.task_pack_id}@{opt.job.task_pack_version} · {opt.result.id} ·{' '}
                    {opt.job.id}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {provenance && (
            <div className="card" data-testid="provenance-summary">
              <h3>Cryptographic Provenance</h3>
              <p className="small">
                <strong data-testid="provenance-media-badge">
                  {provenance.all_source_media_verified
                    ? 'ALL SOURCE MEDIA VERIFIED'
                    : 'SOURCE MEDIA INTEGRITY WARNING'}
                </strong>{' '}
                · Official status:{' '}
                <strong data-testid="official-review-status">
                  {reviewsData?.official_status ?? 'pending_review'}
                </strong>{' '}
                · Measurements: {provenance.measurement_summary.count} (validated:{' '}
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
            </div>
          )}

          <div style={{ marginTop: '0.75rem' }}>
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
          </div>

          <div className="card" data-testid="annotations-section">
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
                <button type="submit" disabled={busy || !annBody.trim()}>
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
                        className="btn-secondary"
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

          <div className="card" data-testid="official-reviews-section">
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
                <button type="submit" disabled={busy || reviewRationale.trim().length < 3}>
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
            <div className="card" data-testid="comparison-section">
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
                  className="btn-secondary"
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

          <div className="card" data-testid="exports-section">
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
                <button type="submit" disabled={busy}>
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
                      className="btn-secondary"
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
    </section>
  );
}
