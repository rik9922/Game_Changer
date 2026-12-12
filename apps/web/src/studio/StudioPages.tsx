import type {
  AdminDiagnosticsTracesResponse,
  AssignableWorkspaceRole,
  AuditEvent,
  NodeDiagnosticsResponse,
  RetentionMode,
  WorkspaceMember
} from '@camera-intel/api-contracts';
import { Link, useParams } from '@tanstack/react-router';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { CalibrationPanel } from '../calibration/CalibrationPanel.js';
import { CameraCapturePanel } from '../camera/CameraCapturePanel.js';
import { CollaborationPanel } from '../collaboration/CollaborationPanel.js';
import {
  Button,
  EmptyState,
  ErrorAlert,
  Modal,
  PageHeader,
  StatusPill,
  Tabs
} from '../components/ui/index.js';
import { DatasetsCurationPanel } from '../datasets/DatasetsCurationPanel.js';
import { DeploymentsLineagePanel } from '../deployments/DeploymentsLineagePanel.js';
import { DevicePairingPanel } from '../devices/DevicePairingPanel.js';
import { JobsQueuePanel } from '../jobs/JobsQueuePanel.js';
import {
  addWorkspaceMember,
  getAdminDiagnosticsTraces,
  getNodeDiagnostics,
  listAuditEvents,
  listWorkspaceMembers,
  revokeWorkspaceMember
} from '../lib/api.js';
import { MediaLibraryPanel } from '../media/MediaLibraryPanel.js';
import { CreateWorkspacePage } from '../public/CreateWorkspacePage.js';
import { SignInPage } from '../public/SignInPage.js';
import { QualityRestorationPanel } from '../quality/QualityRestorationPanel.js';
import { ReviewExportPanel } from '../reviews/ReviewExportPanel.js';
import { TaskPacksPanel } from '../task-packs/TaskPacksPanel.js';
import { ModelStudioPanel } from '../training/ModelStudioPanel.js';
import { getStudioErrorMessage, useStudio } from './StudioContext.js';
export { AssetDetailPage } from '../media/AssetDetailPage.js';
export { ProjectDetailPage } from './ProjectDetailPage.js';
export { ProjectsPage } from './ProjectsPage.js';
export { WorkspaceOverviewPage as OverviewPage } from './WorkspaceOverviewPage.js';

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const gib = bytes / (1024 * 1024 * 1024);
  if (gib >= 1) return `${gib.toFixed(1)} GiB`;
  const mib = bytes / (1024 * 1024);
  return `${mib.toFixed(0)} MiB`;
}

export function AuthOrSetupGate() {
  const { setupStatus } = useStudio();
  return setupStatus?.needs_setup ? <CreateWorkspacePage /> : <SignInPage />;
}

export function CaptureDevicesPage() {
  const {
    selectedWorkspaceId,
    selectedWorkspace,
    selectedProjectId,
    selectedProject,
    refreshAssets
  } = useStudio();

  if (!selectedWorkspaceId) {
    return (
      <EmptyState
        title="No workspace selected"
        description="Select or create a workspace on Overview before capturing media."
      />
    );
  }

  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace?.name ?? 'WORKSPACE'}
        title="Live capture studio"
        subtitle={
          selectedProject
            ? `Project: ${selectedProject.name} · Browser camera & offline upload studio`
            : 'Select a project to ingest captured media into evidence'
        }
        badges={
          <StatusPill tone={selectedProject ? 'success' : 'warning'}>
            {selectedProject ? 'PROJECT READY' : 'SELECT PROJECT'}
          </StatusPill>
        }
        actions={
          <Link to="/devices" className="cip-btn cip-btn-secondary cip-btn-md">
            Device pairing →
          </Link>
        }
      />

      {selectedProjectId && selectedWorkspace?.role !== 'viewer' ? (
        <CameraCapturePanel
          projectId={selectedProjectId}
          onAssetSaved={() => void refreshAssets(selectedProjectId)}
        />
      ) : (
        <EmptyState
          title={
            selectedWorkspace?.role === 'viewer' ? 'Read-only role' : 'No active project selected'
          }
          description={
            selectedWorkspace?.role === 'viewer'
              ? 'Viewers have read-only access and cannot initiate camera captures.'
              : 'Select or create a project in Projects to save captures directly to evidence.'
          }
        />
      )}
    </div>
  );
}

export function DevicesPage() {
  const {
    selectedWorkspaceId,
    selectedWorkspace,
    selectedProjectId,
    refreshAssets,
    bumpJobsRefresh
  } = useStudio();

  if (!selectedWorkspaceId) {
    return (
      <EmptyState
        title="No workspace selected"
        description="Select or create a workspace on Overview first."
      />
    );
  }

  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace?.name ?? 'WORKSPACE'}
        title="Device pairing"
        subtitle="Connect a mobile camera or transfer device over your trusted local network."
        actions={
          <Link to="/capture" className="cip-btn cip-btn-secondary cip-btn-md">
            Live capture studio →
          </Link>
        }
      />

      <DevicePairingPanel
        workspaceId={selectedWorkspaceId}
        projectId={selectedProjectId}
        canManageDevices={selectedWorkspace?.role !== 'viewer'}
        onTransferCompleted={() => void refreshAssets(selectedProjectId)}
        onJobEvent={bumpJobsRefresh}
      />
    </div>
  );
}

export function MediaQualityPage() {
  const {
    selectedWorkspaceId,
    selectedWorkspace,
    selectedProjectId,
    selectedProject,
    assets,
    mediaRefreshSignal,
    refreshAssets,
    uploadAssetAction
  } = useStudio();

  const [activeTab, setActiveTab] = useState<'library' | 'quality'>('library');
  const [importOpen, setImportOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [retentionMode, setRetentionMode] = useState<RetentionMode>('standard');
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);
  const [uploadErr, setUploadErr] = useState<string | null>(null);

  if (!selectedWorkspaceId || !selectedWorkspace || !selectedProjectId) {
    return (
      <EmptyState
        title="No project selected"
        description="Select a project from Projects to browse or ingest media."
      />
    );
  }

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    if (!selectedFile) return;
    setUploading(true);
    setUploadMsg(null);
    setUploadErr(null);
    try {
      await uploadAssetAction(selectedFile, retentionMode);
      setUploadMsg(`Uploaded ${selectedFile.name} with retention '${retentionMode}'.`);
      setSelectedFile(null);
      setImportOpen(false);
    } catch (err) {
      setUploadErr(getStudioErrorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace.name}
        title="Media library"
        subtitle={`Browse immutable originals, versioned derivatives and verification state for ${selectedProject?.name ?? 'project'}.`}
        actions={
          selectedWorkspace.role !== 'viewer' ? (
            <Button variant="primary" size="md" onClick={() => setImportOpen(true)}>
              Import media
            </Button>
          ) : undefined
        }
      />

      {uploadMsg && <div className="alert success">{uploadMsg}</div>}

      <div className="card" style={{ padding: '8px 16px' }}>
        <Tabs
          activeId={activeTab}
          onChange={(id) => setActiveTab(id as 'library' | 'quality')}
          ariaLabel="Media studio views"
          items={[
            { id: 'library', label: 'Media library', count: assets.length },
            { id: 'quality', label: 'Quality & restoration' }
          ]}
        />
      </div>

      {activeTab === 'library' ? (
        <MediaLibraryPanel
          projectId={selectedProjectId}
          userRole={selectedWorkspace.role}
          refreshSignal={mediaRefreshSignal}
          onAssetsChanged={() => void refreshAssets(selectedProjectId)}
        />
      ) : (
        <QualityRestorationPanel
          workspaceId={selectedWorkspaceId}
          projectId={selectedProjectId}
          userRole={selectedWorkspace.role}
          assets={assets}
          onDerivativesChanged={() => void refreshAssets(selectedProjectId)}
        />
      )}

      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import media evidence"
        subtitle="Uploads enter structural quarantine before verification unlocks viewing and analysis."
        footer={
          <>
            <Button variant="secondary" size="md" onClick={() => setImportOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="media-import-modal-form"
              variant="primary"
              size="md"
              disabled={uploading || !selectedFile}
            >
              {uploading ? 'Uploading...' : 'Upload Evidence'}
            </Button>
          </>
        }
      >
        <form id="media-import-modal-form" className="form" onSubmit={(e) => void handleUpload(e)}>
          <label htmlFor="media-import-file">
            Media file (JPEG, PNG, WebP, MP4, WebM, MOV)
            <input
              id="media-import-file"
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              required
            />
          </label>
          <label htmlFor="evidence-retention-mode">
            Retention policy
            <select
              id="evidence-retention-mode"
              value={retentionMode}
              onChange={(e) => setRetentionMode(e.target.value as RetentionMode)}
            >
              <option value="standard">standard</option>
              <option value="training_enabled">training_enabled</option>
              <option value="ephemeral">ephemeral</option>
            </select>
          </label>
          {uploadErr && <ErrorAlert message={uploadErr} />}
        </form>
      </Modal>
    </div>
  );
}

export function AssetQualityPage() {
  const { projectId, assetId } = useParams({ strict: false }) as {
    projectId?: string;
    assetId?: string;
  };
  const { selectedWorkspaceId, selectedWorkspace, selectedProjectId, assets, refreshAssets } =
    useStudio();

  const resolvedProjectId = projectId ?? selectedProjectId;
  if (!selectedWorkspaceId || !selectedWorkspace || !resolvedProjectId) {
    return (
      <EmptyState
        title="No active project selected"
        description="Select a project before opening Quality & restoration."
      />
    );
  }

  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace.name}
        title="Quality & restoration"
        subtitle="Review the verified source, diagnose image quality metrics and create controlled versioned derivatives."
        actions={
          assetId ? (
            <Link
              to="/projects/$projectId/media/$assetId"
              params={{ projectId: resolvedProjectId, assetId }}
              className="cip-btn cip-btn-secondary cip-btn-md"
            >
              ← Asset detail
            </Link>
          ) : (
            <Link
              to="/projects/$projectId/media"
              params={{ projectId: resolvedProjectId }}
              className="cip-btn cip-btn-secondary cip-btn-md"
            >
              ← Media library
            </Link>
          )
        }
      />

      <QualityRestorationPanel
        workspaceId={selectedWorkspaceId}
        projectId={resolvedProjectId}
        initialAssetId={assetId}
        userRole={selectedWorkspace.role}
        assets={assets}
        onDerivativesChanged={() => void refreshAssets(resolvedProjectId)}
      />
    </div>
  );
}

export function TaskPacksPage() {
  const { selectedWorkspaceId, selectedWorkspace, selectedProjectId, refreshTaskPacks } =
    useStudio();
  const [registerModalOpen, setRegisterModalOpen] = useState(false);

  if (!selectedWorkspaceId) {
    return (
      <EmptyState
        title="No workspace selected"
        description="Select a workspace before browsing the Task Pack catalogue."
      />
    );
  }

  const canManage = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';

  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace?.name ?? 'WORKSPACE'}
        title="Task Pack catalogue"
        subtitle="Specialist workflows define inputs, quality gates, processing and qualified outputs."
        actions={
          <>
            {selectedProjectId && (
              <Link
                to="/projects/$projectId/analyze"
                params={{ projectId: selectedProjectId }}
                className="cip-btn cip-btn-secondary cip-btn-md"
              >
                Inspection studio →
              </Link>
            )}
            {canManage && (
              <Button variant="primary" size="md" onClick={() => setRegisterModalOpen(true)}>
                Register manifest
              </Button>
            )}
          </>
        }
      />

      <TaskPacksPanel
        workspaceId={selectedWorkspaceId}
        projectId={selectedProjectId ?? undefined}
        canManage={canManage}
        onPacksChanged={() => void refreshTaskPacks()}
        registerModalOpen={registerModalOpen}
        onCloseRegisterModal={() => setRegisterModalOpen(false)}
      />
    </div>
  );
}

export function AnalyzeJobsPage() {
  const {
    selectedWorkspaceId,
    selectedWorkspace,
    selectedProjectId,
    selectedProject,
    assets,
    jobsRefreshSignal,
    taskPacks
  } = useStudio();
  if (!selectedWorkspaceId || !selectedProjectId) {
    return (
      <EmptyState
        title="No active project"
        description="Select a project before opening Inspection studio."
      />
    );
  }
  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace?.name ?? 'WORKSPACE'}
        title="Inspection studio"
        subtitle={
          selectedProject
            ? `Project: ${selectedProject.name} · Classical CV & model inference pipeline`
            : 'Run visual Task Packs against verified project media'
        }
        actions={
          <>
            <Link
              to="/projects/$projectId/task-packs"
              params={{ projectId: selectedProjectId }}
              className="cip-btn cip-btn-secondary cip-btn-md"
            >
              Task Pack catalogue
            </Link>
            <Link
              to="/projects/$projectId/calibrate"
              params={{ projectId: selectedProjectId }}
              className="cip-btn cip-btn-secondary cip-btn-md"
            >
              Calibration manager →
            </Link>
          </>
        }
      />

      <JobsQueuePanel
        workspaceId={selectedWorkspaceId}
        projectId={selectedProjectId}
        assets={assets}
        canSubmitJobs={selectedWorkspace?.role !== 'viewer'}
        refreshSignal={jobsRefreshSignal}
        taskPacks={taskPacks}
      />
    </div>
  );
}

export function CalibrateMeasurePage() {
  const { selectedWorkspaceId, selectedWorkspace, selectedProjectId, assets } = useStudio();
  if (!selectedWorkspaceId || !selectedProjectId) {
    return (
      <section className="card">
        <h2>Calibration &amp; Measurement</h2>
        <p className="muted">Select a project first.</p>
      </section>
    );
  }
  return (
    <CalibrationPanel
      workspaceId={selectedWorkspaceId}
      projectId={selectedProjectId}
      assets={assets}
      canManage={selectedWorkspace?.role !== 'viewer'}
    />
  );
}

export function ReviewResultsPage() {
  const { selectedWorkspaceId, selectedWorkspace, selectedProjectId } = useStudio();
  const routeParams = useParams({ strict: false }) as { resultId?: string };
  if (!selectedWorkspaceId || !selectedProjectId) {
    return (
      <section className="card">
        <h2>Review &amp; Exports</h2>
        <p className="muted">Select a project first.</p>
      </section>
    );
  }
  return (
    <div className="stack">
      <ReviewExportPanel
        projectId={selectedProjectId}
        initialResultId={routeParams.resultId}
        canAnnotate={selectedWorkspace?.role !== 'viewer'}
        canApprove={selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin'}
      />
      <CollaborationPanel
        workspaceId={selectedWorkspaceId}
        projectId={selectedProjectId}
        canEdit={selectedWorkspace?.role !== 'viewer'}
      />
    </div>
  );
}

export function DatasetsPage() {
  const { selectedWorkspace, selectedProjectId, assets } = useStudio();
  if (!selectedWorkspace || !selectedProjectId) {
    return (
      <section className="card">
        <h2>Dataset Studio</h2>
        <p className="muted">Select a project first.</p>
      </section>
    );
  }
  return (
    <DatasetsCurationPanel
      projectId={selectedProjectId}
      userRole={selectedWorkspace.role}
      assets={assets}
    />
  );
}

export function ModelsDeploymentsPage() {
  const { selectedWorkspaceId, selectedWorkspace, selectedProjectId, assets, taskPacks } =
    useStudio();
  if (!selectedWorkspaceId || !selectedWorkspace || !selectedProjectId) {
    return (
      <section className="card">
        <h2>Models &amp; Deployments</h2>
        <p className="muted">Select a project first.</p>
      </section>
    );
  }
  return (
    <div className="stack">
      <ModelStudioPanel projectId={selectedProjectId} userRole={selectedWorkspace.role} />
      <DeploymentsLineagePanel
        workspaceId={selectedWorkspaceId}
        projectId={selectedProjectId}
        userRole={selectedWorkspace.role}
        assets={assets}
        taskPacks={taskPacks}
      />
    </div>
  );
}

export function AdminDiagnosticsPage() {
  const {
    selectedWorkspaceId,
    selectedWorkspace,
    readyState,
    nodeInfo,
    healthError,
    refreshHealth
  } = useStudio();

  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [auditFilter, setAuditFilter] = useState('');
  const [nodeDiagnostics, setNodeDiagnostics] = useState<NodeDiagnosticsResponse | null>(null);
  const [traceData, setTraceData] = useState<AdminDiagnosticsTracesResponse | null>(null);
  const [traceQuery, setTraceQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<AssignableWorkspaceRole>('member');
  const [adding, setAdding] = useState(false);

  const canManage = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';

  const loadTraces = useCallback(async (queryText: string) => {
    const q = queryText.trim();
    const isReq = q.startsWith('req_');
    const resp = await getAdminDiagnosticsTraces({
      ...(q ? (isReq ? { correlationId: q } : { jobId: q }) : {}),
      limit: 60
    });
    setTraceData(resp);
  }, []);

  const loadAdminData = useCallback(async () => {
    if (!selectedWorkspaceId || !canManage) return;
    setLoading(true);
    setError(null);
    try {
      const [memList, auditList, diagResp] = await Promise.all([
        listWorkspaceMembers(selectedWorkspaceId),
        listAuditEvents(selectedWorkspaceId),
        getNodeDiagnostics()
      ]);
      setMembers(memList);
      setAuditEvents(auditList);
      setNodeDiagnostics(diagResp);
      await loadTraces(traceQuery);
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [selectedWorkspaceId, canManage, loadTraces, traceQuery]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  if (!selectedWorkspaceId || !selectedWorkspace) {
    return (
      <section className="card">
        <h2>Admin &amp; Diagnostics</h2>
        <p className="muted">Select a workspace first.</p>
      </section>
    );
  }

  if (!canManage) {
    return (
      <section className="card" data-testid="admin-forbidden">
        <h2>Admin &amp; Diagnostics</h2>
        <div className="alert error" role="alert">
          Access restricted: only workspace owners or admins can manage members or inspect audit
          logs.
        </div>
      </section>
    );
  }

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    if (!selectedWorkspaceId || !newEmail.trim()) return;
    setAdding(true);
    setError(null);
    try {
      await addWorkspaceMember(selectedWorkspaceId, newEmail.trim(), newRole);
      setNewEmail('');
      await loadAdminData();
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setAdding(false);
    }
  }

  async function handleRevoke(userId: string) {
    if (!selectedWorkspaceId) return;
    setError(null);
    try {
      await revokeWorkspaceMember(selectedWorkspaceId, userId);
      await loadAdminData();
    } catch (err) {
      setError(getStudioErrorMessage(err));
    }
  }

  const filteredAudit = auditEvents.filter((ev) => {
    if (!auditFilter.trim()) return true;
    const q = auditFilter.trim().toLowerCase();
    return (
      ev.action.toLowerCase().includes(q) ||
      ev.resource_type.toLowerCase().includes(q) ||
      ev.resource_id.toLowerCase().includes(q)
    );
  });

  function handleDownloadDiagnosticsBundle() {
    const bundle = {
      exported_at: new Date().toISOString(),
      workspace_id: selectedWorkspaceId,
      ready_state: readyState,
      node_summary: nodeInfo,
      node_diagnostics: nodeDiagnostics,
      trace_retention: traceData?.retention_policy ?? null,
      recent_traces: traceData?.spans ?? [],
      recent_audit_events: auditEvents.slice(0, 50)
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `camera-intel-diagnostics-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="stack" data-testid="admin-diagnostics-page">
      <section className="card" aria-label="Node Diagnostics">
        <div className="row-between">
          <h2>Node Health &amp; Capabilities Diagnostics</h2>
          <div className="row" style={{ gap: '0.5rem' }}>
            <button
              type="button"
              className="secondary"
              data-testid="export-diagnostics-bundle-btn"
              onClick={handleDownloadDiagnosticsBundle}
            >
              Download Health Bundle
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                void refreshHealth();
                void loadAdminData();
              }}
            >
              Refresh Health
            </button>
          </div>
        </div>
        {healthError && (
          <div className="alert error" role="alert">
            {healthError}
          </div>
        )}
        {readyState && nodeInfo && (
          <div className="status-grid" style={{ marginTop: '0.6rem' }}>
            <div className="badge">Node: {nodeInfo.node_name}</div>
            <div className="badge">API Status: {readyState.status}</div>
            <div className="badge">DB: {readyState.checks.database.status}</div>
            <div className="badge">Migrations: {readyState.checks.migrations.status}</div>
            <div className="badge">Storage: {readyState.checks.media_storage.status}</div>
            <div className="badge">Free Disk: {formatBytes(nodeInfo.storage.free_bytes)}</div>
            <div className="badge">
              Vision Worker:{' '}
              {nodeInfo.capabilities.vision_worker_connected ? 'Online' : 'Offline/Idle'}
            </div>
            <div className="badge" data-testid="admin-signed-policy-badge">
              Signed Deployments:{' '}
              {nodeDiagnostics?.security_policy?.require_signed_model_deployments
                ? 'Strict Ed25519'
                : 'Optional (Dev)'}
            </div>
          </div>
        )}
      </section>

      <section className="card" aria-label="Trace Explorer" data-testid="admin-trace-explorer">
        <div className="row-between">
          <div>
            <h2>End-to-End Trace Explorer (OpenTelemetry Ring Buffer)</h2>
            <p className="muted small">
              Correlates API requests and Python worker execution via <code>job_id</code> and{' '}
              <code>correlation_id</code> (
              {traceData
                ? `${traceData.retention_policy.span_count} spans · ${formatBytes(traceData.retention_policy.current_bytes)} / ${formatBytes(traceData.retention_policy.max_bytes)} max · ${traceData.retention_policy.max_days}d retention`
                : 'loading...'}
              ).
            </p>
          </div>
          <button type="button" className="secondary" onClick={() => void loadTraces(traceQuery)}>
            Refresh Traces
          </button>
        </div>
        <form
          className="inline-form"
          style={{ margin: '0.5rem 0' }}
          onSubmit={(e) => {
            e.preventDefault();
            void loadTraces(traceQuery);
          }}
        >
          <input
            type="search"
            placeholder="Filter by job_id (job_...) or correlation_id (req_...)"
            value={traceQuery}
            onChange={(e) => setTraceQuery(e.target.value)}
            style={{ minWidth: '280px' }}
            data-testid="trace-search-input"
          />
          <button type="submit" className="btn-secondary">
            Search Traces
          </button>
        </form>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Service</th>
                <th>Span</th>
                <th>Job / Correlation</th>
                <th>Duration</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {(traceData?.spans ?? []).slice(0, 30).map((sp) => (
                <tr key={`${sp.trace_id}-${sp.span_id}`}>
                  <td className="small">{sp.timestamp}</td>
                  <td>
                    <code>{sp.service}</code>
                  </td>
                  <td className="small">
                    <code>{sp.span_name}</code>
                  </td>
                  <td className="small">
                    {sp.job_id ? <code>{sp.job_id}</code> : null}{' '}
                    {sp.correlation_id ? <code>{sp.correlation_id.slice(0, 14)}</code> : null}
                  </td>
                  <td className="small">{sp.duration_ms.toFixed(1)} ms</td>
                  <td>
                    <span className={`badge ${sp.status === 'ok' ? 'ok' : 'warn'}`}>
                      {sp.status}
                    </span>
                  </td>
                </tr>
              ))}
              {(!traceData || traceData.spans.length === 0) && (
                <tr>
                  <td colSpan={6} className="muted small">
                    No matching spans found in local ring buffer.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card" aria-label="Workspace Members">
        <h2>Workspace Members ({selectedWorkspace.name})</h2>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        {loading ? (
          <p className="muted">Loading members...</p>
        ) : (
          <ul className="list">
            {members.map((m) => (
              <li key={m.user_id} className="project-item">
                <div>
                  <strong>{m.display_name}</strong> <span className="muted small">({m.email})</span>
                </div>
                <div className="inline-actions">
                  <span className="pill">{m.role}</span>
                  {m.role !== 'owner' && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void handleRevoke(m.user_id)}
                    >
                      Revoke
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <form className="inline-form" onSubmit={(e) => void handleAdd(e)}>
          <input
            type="email"
            placeholder="Member email"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            required
          />
          <select
            value={newRole}
            onChange={(e) => setNewRole(e.target.value as AssignableWorkspaceRole)}
            aria-label="Member role"
          >
            <option value="viewer">viewer</option>
            <option value="member">member</option>
            <option value="admin">admin</option>
          </select>
          <button type="submit" disabled={adding}>
            {adding ? 'Adding...' : 'Add Member'}
          </button>
        </form>
      </section>

      <section className="card" aria-label="Workspace Audit Events">
        <div className="row-between">
          <h2>Workspace Audit Trail</h2>
          <button type="button" className="secondary" onClick={() => void loadAdminData()}>
            Refresh Audit
          </button>
        </div>
        <div className="row" style={{ margin: '0.5rem 0' }}>
          <input
            type="search"
            placeholder="Filter by action or resource..."
            value={auditFilter}
            onChange={(e) => setAuditFilter(e.target.value)}
            style={{ minWidth: '240px' }}
          />
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Action</th>
                <th>Resource</th>
                <th>Actor</th>
              </tr>
            </thead>
            <tbody>
              {filteredAudit.slice(0, 50).map((ev) => (
                <tr key={ev.id}>
                  <td className="small">{ev.created_at}</td>
                  <td>
                    <code>{ev.action}</code>
                  </td>
                  <td className="small">
                    <code>{ev.resource_type}</code> · {ev.resource_id}
                  </td>
                  <td className="small">{ev.actor_user_id ?? 'system'}</td>
                </tr>
              ))}
              {filteredAudit.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted small">
                    No matching audit events found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
