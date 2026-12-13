import type {
  AnalysisJob,
  AnalysisResult,
  ExportArtifact,
  ExportFormat,
  ReviewListResponse
} from '@camera-intel/api-contracts';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  Button,
  Card,
  DarkHighlightCard,
  EmptyState,
  ErrorAlert,
  LoadingState,
  Modal,
  PageHeader,
  SectionHeading,
  StatusPill
} from '../components/ui/index.js';
import {
  createExportArtifact,
  downloadExportFile,
  getAnalysisResult,
  listProjectAnalysisJobs,
  listResultExports,
  listResultReviews
} from '../lib/api.js';
import { getStudioErrorMessage, useStudio } from '../studio/StudioContext.js';

interface ReportCandidate {
  job: AnalysisJob;
  result: AnalysisResult;
  reviews: ReviewListResponse;
  exportsList: ExportArtifact[];
}

/** 19 · App / Reports & export (Figma node 18:728). */
export function ReportsExportPage() {
  const { selectedWorkspace, selectedProjectId, selectedProject, assets } = useStudio();
  const formatSelectId = useId();
  const redactId = useId();
  const resultSelectId = useId();

  const [candidates, setCandidates] = useState<ReportCandidate[]>([]);
  const [selectedResultId, setSelectedResultId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('pdf');
  const [redactSensitive, setRedactSensitive] = useState(true);

  const canWrite = selectedWorkspace?.role !== 'viewer';

  const loadReports = useCallback(async () => {
    if (!selectedProjectId) {
      setCandidates([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const jobs = await listProjectAnalysisJobs(selectedProjectId);
      const succeeded = jobs.filter((j) => j.state === 'succeeded' && j.result_id);
      const resolved = await Promise.all(
        succeeded.slice(0, 20).map(async (job) => {
          const rid = job.result_id!;
          const [result, reviews, exportsList] = await Promise.all([
            getAnalysisResult(rid),
            listResultReviews(rid),
            listResultExports(rid)
          ]);
          return { job, result, reviews, exportsList };
        })
      );
      setCandidates(resolved);
      setSelectedResultId((prev) => {
        if (prev && resolved.some((c) => c.result.id === prev)) return prev;
        return resolved[0]?.result.id ?? '';
      });
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [selectedProjectId]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const activeCandidate = useMemo(
    () => candidates.find((c) => c.result.id === selectedResultId) ?? null,
    [candidates, selectedResultId]
  );

  const activeAsset = useMemo(() => {
    if (!activeCandidate) return null;
    const aid = activeCandidate.job.input_manifest[0]?.asset_id;
    return assets.find((a) => a.id === aid) ?? null;
  }, [activeCandidate, assets]);

  async function handleCreateReport(e: FormEvent) {
    e.preventDefault();
    if (!selectedResultId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const artifact = await createExportArtifact({
        result_id: selectedResultId,
        format: exportFormat,
        redact_sensitive_metadata: redactSensitive,
        include_annotations: true,
        include_corrections: true,
        include_reviews: true
      });
      setNotice(`Generated ${artifact.format.toUpperCase()} package (${artifact.id.slice(0, 12)})`);
      setCreateOpen(false);
      await loadReports();
    } catch (err) {
      setError(getStudioErrorMessage(err));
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
      const a = document.createElement('a');
      a.href = url;
      a.download = file.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice(
        `Downloaded ${file.filename} (sha256:${(file.sha256 ?? artifact.sha256).slice(0, 12)})`
      );
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (!selectedProjectId) {
    return (
      <EmptyState
        title="No active project selected"
        description="Select a project to browse or export verifiable evidence reports."
      />
    );
  }

  const totalArtifacts = candidates.reduce((acc, c) => acc + c.exportsList.length, 0);

  return (
    <div className="cip-page-stack" data-testid="reports-export-page">
      <PageHeader
        context={selectedWorkspace?.name ?? 'WORKSPACE'}
        title="Reports & export"
        subtitle={`Generate clear, reviewable evidence packages from approved results and processing lineage for ${selectedProject?.name ?? 'project'}.`}
        actions={
          <div className="row">
            <Button
              variant="secondary"
              size="md"
              onClick={() => void loadReports()}
              disabled={loading}
            >
              {loading ? 'Refreshing...' : 'Refresh'}
            </Button>
            {canWrite && candidates.length > 0 && (
              <Button variant="primary" size="md" onClick={() => setCreateOpen(true)}>
                Create report
              </Button>
            )}
          </div>
        }
      />

      {error && <ErrorAlert message={error} />}
      {notice && <div className="alert success">{notice}</div>}

      {loading && candidates.length === 0 ? (
        <LoadingState message="Loading project results and export packages..." />
      ) : candidates.length === 0 ? (
        <EmptyState
          title="No completed analysis results"
          description="Complete an inspection run in Inspection studio before generating export reports."
          action={
            <Link
              to="/projects/$projectId/analyze"
              params={{ projectId: selectedProjectId }}
              className="cip-btn cip-btn-primary cip-btn-md"
            >
              Open Inspection studio
            </Link>
          }
        />
      ) : (
        <>
          <div className="cip-detail-two-col">
            <Card>
              <SectionHeading
                title="Recent reports"
                action={
                  <StatusPill tone="success">
                    {totalArtifacts} PACKAGES · {candidates.length} RESULTS
                  </StatusPill>
                }
              />

              <div className="stack">
                {candidates.map((item) => {
                  const isSelected = item.result.id === selectedResultId;
                  const aid = item.job.input_manifest[0]?.asset_id;
                  const asset = assets.find((a) => a.id === aid);
                  const approved = item.reviews.official_status === 'approved';
                  return (
                    <div
                      key={item.result.id}
                      className={`cip-dataset-row ${isSelected ? 'active' : ''}`.trim()}
                    >
                      <button
                        type="button"
                        className="cip-dataset-row-btn"
                        onClick={() => setSelectedResultId(item.result.id)}
                      >
                        <strong>{asset?.original_filename ?? item.job.task_pack_id}</strong>
                        <span className="small muted mono">
                          {item.result.id.slice(0, 12)} ·{' '}
                          {item.exportsList.length > 0
                            ? item.exportsList.map((e) => e.format.toUpperCase()).join(' · ')
                            : 'No files generated yet'}
                        </span>
                      </button>

                      <div className="row">
                        <StatusPill tone={approved ? 'success' : 'warning'}>
                          {approved
                            ? 'APPROVED'
                            : item.reviews.official_status.replaceAll('_', ' ').toUpperCase()}
                        </StatusPill>
                        <Link
                          to="/projects/$projectId/results/$resultId"
                          params={{ projectId: selectedProjectId, resultId: item.result.id }}
                          className="cip-text-link small"
                        >
                          Lineage →
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>

            <Card>
              {activeCandidate ? (
                <div className="stack">
                  <div className="row-between">
                    <strong>
                      {activeAsset?.original_filename ?? activeCandidate.job.task_pack_id}
                    </strong>
                    <StatusPill
                      tone={
                        activeCandidate.reviews.official_status === 'approved'
                          ? 'success'
                          : 'warning'
                      }
                    >
                      {activeCandidate.reviews.official_status === 'approved'
                        ? 'APPROVED RESULT'
                        : 'DRAFT / PENDING REVIEW'}
                    </StatusPill>
                  </div>

                  <div className="ml-subcard">
                    <div className="cip-eyebrow">INSPECTION SUMMARY</div>
                    <div style={{ fontSize: 22, fontWeight: 700, margin: '4px 0' }}>
                      {typeof activeCandidate.result.payload.visible_particle_count === 'number'
                        ? `${activeCandidate.result.payload.visible_particle_count} particles`
                        : typeof activeCandidate.result.payload.detected_region_count === 'number'
                          ? `${activeCandidate.result.payload.detected_region_count} regions`
                          : activeCandidate.job.task_pack_id}
                    </div>
                    <div className="row-between small muted">
                      <span>Coordinate space</span>
                      <strong className="mono">
                        {String(activeCandidate.result.payload.coordinate_space ?? 'pixel')}
                      </strong>
                    </div>
                    <div className="row-between small muted">
                      <span>Source SHA-256</span>
                      <code className="mono">
                        {activeAsset ? `${activeAsset.sha256.slice(0, 14)}…` : 'Recorded'}
                      </code>
                    </div>
                  </div>

                  <SectionHeading
                    title={`Generated packages (${activeCandidate.exportsList.length})`}
                  />
                  {activeCandidate.exportsList.length === 0 ? (
                    <p className="small muted" style={{ margin: 0 }}>
                      Click &ldquo;Create report&rdquo; to package PDF, HTML, CSV, JSON, or overlay
                      PNG evidence.
                    </p>
                  ) : (
                    <ul className="ml-list">
                      {activeCandidate.exportsList.map((exp) => (
                        <li key={exp.id} className="ml-list-row small">
                          <span>
                            <strong>{exp.format.toUpperCase()}</strong> ·{' '}
                            {Math.max(1, Math.round(exp.byte_size / 1024))} KB ·{' '}
                            <code>{exp.sha256.slice(0, 10)}…</code>
                          </span>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busy}
                            onClick={() => void handleDownload(exp)}
                          >
                            Download
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <p className="small muted">Select a result to inspect its report preview.</p>
              )}
            </Card>
          </div>

          <DarkHighlightCard>
            <span className="small mono" style={{ color: '#FFFFFF' }}>
              PDF · HTML · CSV · JSON · OVERLAY_PNG &nbsp;|&nbsp; Include provenance, input SHA-256
              hashes, calibration context and human review decisions
            </span>
          </DarkHighlightCard>
        </>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create verifiable export package"
        subtitle="Generates an immutable export bundle with SHA-256 digest and optional PII/EXIF redaction."
        footer={
          <>
            <Button variant="secondary" size="md" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="create-report-modal-form"
              variant="primary"
              size="md"
              disabled={busy || !selectedResultId}
            >
              {busy ? 'Generating...' : 'Generate package'}
            </Button>
          </>
        }
      >
        <form
          id="create-report-modal-form"
          className="form"
          onSubmit={(e) => void handleCreateReport(e)}
        >
          <label htmlFor={resultSelectId} className="small">
            Result
            <select
              id={resultSelectId}
              value={selectedResultId}
              onChange={(e) => setSelectedResultId(e.target.value)}
            >
              {candidates.map((c) => (
                <option key={c.result.id} value={c.result.id}>
                  {c.job.task_pack_id} · {c.result.id.slice(0, 14)} ({c.reviews.official_status})
                </option>
              ))}
            </select>
          </label>

          <label htmlFor={formatSelectId} className="small">
            Package Format
            <select
              id={formatSelectId}
              value={exportFormat}
              onChange={(e) => setExportFormat(e.target.value as ExportFormat)}
            >
              <option value="pdf">PDF (Verifiable Report)</option>
              <option value="html">HTML</option>
              <option value="csv">CSV</option>
              <option value="json">JSON</option>
              <option value="overlay_png">Overlay PNG</option>
            </select>
          </label>

          <label htmlFor={redactId} className="checkbox-row small">
            <input
              id={redactId}
              type="checkbox"
              checked={redactSensitive}
              onChange={(e) => setRedactSensitive(e.target.checked)}
            />
            <span>Redact GPS/EXIF &amp; sensitive metadata</span>
          </label>
        </form>
      </Modal>
    </div>
  );
}
