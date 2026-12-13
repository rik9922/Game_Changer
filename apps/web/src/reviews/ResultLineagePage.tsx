import type {
  EndToEndLineageResponse,
  ResultProvenanceManifest,
  ReviewListResponse
} from '@camera-intel/api-contracts';
import { Link, useParams } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import {
  Button,
  Card,
  DarkHighlightCard,
  EmptyState,
  ErrorAlert,
  LoadingState,
  PageHeader,
  SectionHeading,
  StatusPill
} from '../components/ui/index.js';
import { getResultLineage, getResultProvenance, listResultReviews } from '../lib/api.js';
import { getStudioErrorMessage, useStudio } from '../studio/StudioContext.js';
import { ReviewExportPanel } from './ReviewExportPanel.js';

/** 18 · App / Result lineage (Figma node 17:1108). */
export function ResultLineagePage() {
  const { projectId, resultId } = useParams({ strict: false }) as {
    projectId?: string;
    resultId?: string;
  };
  const { selectedWorkspace, selectedProjectId, setSelectedProjectId, assets } = useStudio();

  const resolvedProjectId = projectId ?? selectedProjectId;

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const [lineage, setLineage] = useState<EndToEndLineageResponse | null>(null);
  const [provenance, setProvenance] = useState<ResultProvenanceManifest | null>(null);
  const [reviews, setReviews] = useState<ReviewListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showReviewTools, setShowReviewTools] = useState(false);

  useEffect(() => {
    if (!resultId) return;
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([
      getResultLineage(resultId),
      getResultProvenance(resultId, true).catch(() => null),
      listResultReviews(resultId).catch(() => null)
    ])
      .then(([lin, prov, rev]) => {
        if (!active) return;
        setLineage(lin);
        setProvenance(prov);
        setReviews(rev);
      })
      .catch((err) => {
        if (!active) return;
        setError(getStudioErrorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [resultId]);

  if (!resolvedProjectId || !resultId) {
    return (
      <EmptyState
        title="Result identifier missing"
        description="Select a completed result from Review queue or Inspection studio."
      />
    );
  }

  const primaryMedia = lineage?.source_media[0] ?? null;
  const provMedia = provenance?.source_media[0] ?? null;
  const latestReview = reviews?.reviews[0] ?? null;
  const officialStatus = reviews?.official_status ?? 'pending_review';
  const netDelta = provenance?.human_layer.net_count_delta ?? 0;

  return (
    <div className="cip-page-stack" data-testid="result-lineage-page">
      <PageHeader
        context={selectedWorkspace?.name ?? 'WORKSPACE'}
        title="Result lineage"
        subtitle={`${resultId} · Trace the output to its exact source, processing configuration and approval.`}
        actions={
          <div className="row">
            <Link
              to="/projects/$projectId/review"
              params={{ projectId: resolvedProjectId }}
              className="cip-btn cip-btn-secondary cip-btn-md"
            >
              ← Review queue
            </Link>
            <Button variant="primary" size="md" onClick={() => setShowReviewTools((open) => !open)}>
              {showReviewTools ? 'Hide review & export panel' : 'Open review & exports'}
            </Button>
          </div>
        }
      />

      {error && <ErrorAlert message={error} />}
      {loading && !lineage && <LoadingState message="Resolving cryptographic evidence chain..." />}

      {lineage && (
        <>
          <Card>
            <SectionHeading
              title="Evidence chain"
              action={
                <StatusPill tone={officialStatus === 'approved' ? 'success' : 'warning'}>
                  {officialStatus.replaceAll('_', ' ').toUpperCase()}
                </StatusPill>
              }
            />

            <div className="cip-lineage-chain">
              <div className="cip-lineage-step">
                <span className="cip-lineage-num">01</span>
                <div className="cip-eyebrow">ORIGINAL ASSET</div>
                <strong className="small">
                  {primaryMedia?.original_filename ?? 'Source unavailable'}
                </strong>
                <span className="small muted">
                  {primaryMedia ? `SHA ${primaryMedia.sha256.slice(0, 8)}…` : 'Unverified'}
                </span>
              </div>

              <div className="cip-lineage-step">
                <span className="cip-lineage-num">02</span>
                <div className="cip-eyebrow">QUALITY / DERIVATIVE</div>
                <strong className="small">
                  {primaryMedia?.restoration_run_id
                    ? `Run ${primaryMedia.restoration_run_id.slice(0, 10)}`
                    : primaryMedia?.quality_assessment_id
                      ? `QA ${primaryMedia.quality_assessment_id.slice(0, 10)}`
                      : 'Original bytes'}
                </strong>
                <span className="small muted">
                  {provMedia?.quality_assessment?.verdict
                    ? `Quality ${provMedia.quality_assessment.verdict}`
                    : 'No restoration alteration'}
                </span>
              </div>

              <div className="cip-lineage-step">
                <span className="cip-lineage-num">03</span>
                <div className="cip-eyebrow">TASK PACK</div>
                <strong className="small">
                  {lineage.task_pack.task_pack_id} v{lineage.task_pack.task_pack_version}
                </strong>
                <span className="small muted">
                  {lineage.task_pack.task_pack_manifest_sha256
                    ? `SHA ${lineage.task_pack.task_pack_manifest_sha256.slice(0, 8)}…`
                    : 'Manifest pinned'}
                </span>
              </div>

              <div className="cip-lineage-step">
                <span className="cip-lineage-num">04</span>
                <div className="cip-eyebrow">MODEL</div>
                <strong className="small">
                  {lineage.historical_model_snapshot?.model_name
                    ? `${lineage.historical_model_snapshot.model_name} v${lineage.historical_model_snapshot.model_version ?? '?'}`
                    : 'Built-in CV adapter'}
                </strong>
                <span className="small muted">
                  {lineage.historical_model_snapshot?.model_signature_status ??
                    'Classical pipeline'}
                </span>
              </div>

              <div className="cip-lineage-step active">
                <span className="cip-lineage-num">05</span>
                <div className="cip-eyebrow">REVIEW</div>
                <strong className="small">{officialStatus.replaceAll('_', ' ')}</strong>
                <span className="small muted">
                  {latestReview ? `Rev #${latestReview.revision}` : 'Awaiting human review'}
                </span>
              </div>
            </div>
          </Card>

          <div className="cip-detail-two-col">
            <Card>
              <SectionHeading title="Execution context" />
              <div className="stack" style={{ gap: 8 }}>
                <div className="row-between small">
                  <span className="muted">Source SHA-256</span>
                  <code className="mono">
                    {primaryMedia ? `${primaryMedia.sha256.slice(0, 16)}…` : '—'}
                  </code>
                </div>
                <div className="row-between small">
                  <span className="muted">Dataset snapshot</span>
                  <code className="mono">
                    {lineage.dataset_version?.snapshot_sha256
                      ? `v${lineage.dataset_version.version} · ${lineage.dataset_version.snapshot_sha256.slice(0, 12)}…`
                      : 'Built-in inference'}
                  </code>
                </div>
                <div className="row-between small">
                  <span className="muted">Calibration</span>
                  <span className="small">
                    {provenance?.calibrations[0]
                      ? `${provenance.calibrations[0].name} (v${provenance.calibrations[0].version})`
                      : 'Uncalibrated (pixel-only)'}
                  </span>
                </div>
                <div className="row-between small">
                  <span className="muted">Provenance SHA-256</span>
                  <code className="mono">{lineage.provenance_sha256.slice(0, 16)}…</code>
                </div>
              </div>
            </Card>

            <DarkHighlightCard>
              <div className="cip-eyebrow" style={{ color: 'var(--cip-brand-300)' }}>
                HUMAN DECISION
              </div>
              <h2 className="cip-h2" style={{ color: '#FFFFFF', margin: '8px 0 6px 0' }}>
                {officialStatus === 'approved'
                  ? 'Approved for report'
                  : officialStatus === 'rejected'
                    ? 'Rejected by reviewer'
                    : officialStatus === 'reanalysis_requested'
                      ? 'Correction requested'
                      : 'Pending human review'}
              </h2>
              {latestReview ? (
                <p className="small" style={{ color: 'var(--cip-ink-100)', margin: '0 0 8px 0' }}>
                  {latestReview.rationale} · {new Date(latestReview.created_at).toLocaleString()}
                </p>
              ) : (
                <p className="small" style={{ color: 'var(--cip-ink-100)', margin: '0 0 8px 0' }}>
                  AI predictions remain distinct from verified human approvals.
                </p>
              )}
              <p className="small" style={{ color: 'var(--cip-sage-300)', margin: 0 }}>
                {netDelta !== 0
                  ? `Human count delta: ${netDelta >= 0 ? `+${netDelta}` : netDelta}. Original model prediction preserved.`
                  : 'Original model prediction preserved without count overrides.'}
              </p>
            </DarkHighlightCard>
          </div>
        </>
      )}

      {showReviewTools && (
        <ReviewExportPanel
          projectId={resolvedProjectId}
          workspaceName={selectedWorkspace?.name}
          initialResultId={resultId}
          assets={assets}
          canAnnotate={selectedWorkspace?.role !== 'viewer'}
          canApprove={selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin'}
        />
      )}
    </div>
  );
}
