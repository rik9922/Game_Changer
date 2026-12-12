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
import { QualityRestorationPanel } from '../quality/QualityRestorationPanel.js';
import { ReviewExportPanel } from '../reviews/ReviewExportPanel.js';
import { TaskPacksPanel } from '../task-packs/TaskPacksPanel.js';
import { ModelStudioPanel } from '../training/ModelStudioPanel.js';
import { getStudioErrorMessage, useStudio } from './StudioContext.js';

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const gib = bytes / (1024 * 1024 * 1024);
  if (gib >= 1) return `${gib.toFixed(1)} GiB`;
  const mib = bytes / (1024 * 1024);
  return `${mib.toFixed(0)} MiB`;
}

export function AuthOrSetupGate() {
  const {
    setupStatus,
    authLoading,
    authError,
    loginUser,
    bootstrapOwner,
    healthError,
    refreshHealth
  } = useStudio();

  const [email, setEmail] = useState('operator@local.dev');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('Local Owner');
  const [workspaceName, setWorkspaceName] = useState('Local Lab');
  const [submitting, setSubmitting] = useState(false);

  async function handleLoginSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await loginUser(email, password);
      setPassword('');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSetupSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await bootstrapOwner({
        email,
        display_name: displayName,
        password,
        workspace_name: workspaceName
      });
      setPassword('');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="container" style={{ maxWidth: '520px', margin: '2rem auto' }}>
      <header className="header">
        <div>
          <h1>Camera Intelligence — Local Node</h1>
          <p className="subtitle">Local-first visual intelligence platform</p>
        </div>
      </header>

      {healthError && (
        <div className="alert error" role="alert" style={{ marginBottom: '1rem' }}>
          <span>Node offline or unreachable: {healthError}</span>
          <button type="button" onClick={() => void refreshHealth()}>
            Retry
          </button>
        </div>
      )}

      <section className="card" aria-label="Authentication">
        {authLoading ? (
          <p className="muted">Checking local session and node status...</p>
        ) : setupStatus?.needs_setup ? (
          <form
            className="form"
            onSubmit={(e) => void handleSetupSubmit(e)}
            data-testid="setup-form"
          >
            <h2>First-Run Node Setup</h2>
            <p className="muted small">
              Create your initial local owner account and first workspace on loopback.
            </p>
            <label>
              Display Name
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
              />
            </label>
            <label>
              Initial Workspace
              <input
                type="text"
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                required
              />
            </label>
            <label>
              Owner Email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="username"
              />
            </label>
            <label>
              Password
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
              />
            </label>
            <button type="submit" disabled={submitting}>
              {submitting ? 'Bootstrapping...' : 'Complete Setup & Sign In'}
            </button>
          </form>
        ) : (
          <form
            className="form"
            onSubmit={(e) => void handleLoginSubmit(e)}
            data-testid="login-form"
          >
            <h2>Local Operator Sign In</h2>
            <label>
              Email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="username"
              />
            </label>
            <label>
              Password
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
              />
            </label>
            <button type="submit" disabled={submitting}>
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>
        )}

        {authError && (
          <div className="alert error" role="alert">
            {authError}
          </div>
        )}
      </section>
    </div>
  );
}

export function OverviewPage() {
  const {
    readyState,
    nodeInfo,
    healthLoading,
    healthError,
    refreshHealth,
    workspaces,
    workspacesLoading,
    workspacesError,
    selectedWorkspaceId,
    setSelectedWorkspaceId,
    createWorkspaceAction,
    projects,
    projectsLoading,
    projectsError,
    selectedProjectId,
    setSelectedProjectId,
    createProjectAction,
    assets,
    taskPacks
  } = useStudio();

  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const [wsFormError, setWsFormError] = useState<string | null>(null);

  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectDescription, setNewProjectDescription] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);
  const [prjFormError, setPrjFormError] = useState<string | null>(null);

  async function onCreateWorkspace(e: FormEvent) {
    e.preventDefault();
    if (!newWorkspaceName.trim()) return;
    setCreatingWorkspace(true);
    setWsFormError(null);
    try {
      await createWorkspaceAction(newWorkspaceName.trim());
      setNewWorkspaceName('');
    } catch (err) {
      setWsFormError(getStudioErrorMessage(err));
    } finally {
      setCreatingWorkspace(false);
    }
  }

  async function onCreateProject(e: FormEvent) {
    e.preventDefault();
    if (!newProjectName.trim()) return;
    setCreatingProject(true);
    setPrjFormError(null);
    try {
      await createProjectAction(newProjectName.trim(), newProjectDescription.trim() || null);
      setNewProjectName('');
      setNewProjectDescription('');
    } catch (err) {
      setPrjFormError(getStudioErrorMessage(err));
    } finally {
      setCreatingProject(false);
    }
  }

  return (
    <div className="stack">
      <section className="card" aria-label="Node Status">
        <div className="row-between">
          <h2>Node Readiness &amp; Studio Overview</h2>
          <button type="button" onClick={() => void refreshHealth()} disabled={healthLoading}>
            {healthLoading ? 'Checking...' : 'Refresh Health'}
          </button>
        </div>
        {healthError && (
          <div className="alert error" role="alert">
            <span>Node offline or unreachable: {healthError}</span>
          </div>
        )}
        {readyState && nodeInfo && (
          <div className="status-grid" style={{ marginTop: '0.6rem' }}>
            <div className={`badge ${readyState.status === 'ready' ? 'ok' : 'warn'}`}>
              Node: {readyState.status.toUpperCase()} ({nodeInfo.node_name})
            </div>
            <div className="badge">Environment: {nodeInfo.environment}</div>
            <div className="badge">Storage Free: {formatBytes(nodeInfo.storage.free_bytes)}</div>
            <div className={`badge ${nodeInfo.capabilities.vision_worker_connected ? 'ok' : ''}`}>
              Vision Worker: {nodeInfo.capabilities.vision_worker_connected ? 'Connected' : 'Idle'}
            </div>
          </div>
        )}
      </section>

      <div className="two-col">
        <section className="card" aria-label="Workspaces">
          <h2>Workspaces</h2>
          {(workspacesError || wsFormError) && (
            <div className="alert error" role="alert">
              {workspacesError ?? wsFormError}
            </div>
          )}
          {workspacesLoading ? (
            <p className="muted">Loading workspaces...</p>
          ) : workspaces.length === 0 ? (
            <p className="muted">No workspaces yet. Create one below.</p>
          ) : (
            <ul className="list">
              {workspaces.map((ws) => (
                <li key={ws.id}>
                  <button
                    type="button"
                    className={ws.id === selectedWorkspaceId ? 'list-item active' : 'list-item'}
                    onClick={() => setSelectedWorkspaceId(ws.id)}
                  >
                    <span>{ws.name}</span>
                    <span className="pill">{ws.role}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <form className="inline-form" onSubmit={(e) => void onCreateWorkspace(e)}>
            <input
              type="text"
              placeholder="New workspace name"
              value={newWorkspaceName}
              onChange={(e) => setNewWorkspaceName(e.target.value)}
              required
            />
            <button type="submit" disabled={creatingWorkspace}>
              {creatingWorkspace ? 'Creating...' : 'Create'}
            </button>
          </form>
        </section>

        <section className="card" aria-label="Projects">
          <h2>Projects</h2>
          {!selectedWorkspaceId ? (
            <p className="muted">Select a workspace to inspect projects.</p>
          ) : (
            <>
              {(projectsError || prjFormError) && (
                <div className="alert error" role="alert">
                  {projectsError ?? prjFormError}
                </div>
              )}
              {projectsLoading ? (
                <p className="muted">Loading projects...</p>
              ) : projects.length === 0 ? (
                <p className="muted">No projects in this workspace yet.</p>
              ) : (
                <ul className="list">
                  {projects.map((proj) => (
                    <li key={proj.id}>
                      <button
                        type="button"
                        className={proj.id === selectedProjectId ? 'list-item active' : 'list-item'}
                        onClick={() => setSelectedProjectId(proj.id)}
                      >
                        <div>
                          <strong>{proj.name}</strong>
                          {proj.description && <p className="muted small">{proj.description}</p>}
                        </div>
                        <span className="pill">{proj.status}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <form className="form" onSubmit={(e) => void onCreateProject(e)}>
                <input
                  type="text"
                  placeholder="New project name"
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  required
                />
                <input
                  type="text"
                  placeholder="Description (optional)"
                  value={newProjectDescription}
                  onChange={(e) => setNewProjectDescription(e.target.value)}
                />
                <button type="submit" disabled={creatingProject}>
                  {creatingProject ? 'Creating...' : 'Create Project'}
                </button>
              </form>
            </>
          )}
        </section>
      </div>

      {selectedProjectId && (
        <section className="card" aria-label="Studio Quick Launch">
          <h2>Active Project Studio Summary</h2>
          <p className="muted small">
            Evidence Assets: <strong>{assets.length}</strong> · Registered Task Packs:{' '}
            <strong>{taskPacks.length}</strong>
          </p>
          <div className="row" style={{ marginTop: '0.6rem' }}>
            <Link
              to="/projects/$projectId/media"
              params={{ projectId: selectedProjectId }}
              className="studio-quick-link"
            >
              Open Media &amp; Quality
            </Link>
            <Link
              to="/projects/$projectId/analyze"
              params={{ projectId: selectedProjectId }}
              className="studio-quick-link"
            >
              Open Analysis Queue
            </Link>
            <Link
              to="/projects/$projectId/datasets"
              params={{ projectId: selectedProjectId }}
              className="studio-quick-link"
            >
              Open Dataset Studio
            </Link>
            <Link
              to="/projects/$projectId/models"
              params={{ projectId: selectedProjectId }}
              className="studio-quick-link"
            >
              Open Model &amp; Lineage Studio
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}

export function CaptureDevicesPage() {
  const {
    selectedWorkspaceId,
    selectedWorkspace,
    selectedProjectId,
    refreshAssets,
    bumpJobsRefresh
  } = useStudio();

  if (!selectedWorkspaceId) {
    return (
      <section className="card">
        <h2>Capture &amp; Devices</h2>
        <p className="muted">Select or create a workspace on Overview first.</p>
      </section>
    );
  }

  return (
    <div className="stack">
      <DevicePairingPanel
        workspaceId={selectedWorkspaceId}
        projectId={selectedProjectId}
        canManageDevices={selectedWorkspace?.role !== 'viewer'}
        onTransferCompleted={() => void refreshAssets(selectedProjectId)}
        onJobEvent={bumpJobsRefresh}
      />
      {selectedProjectId && selectedWorkspace?.role !== 'viewer' ? (
        <CameraCapturePanel
          projectId={selectedProjectId}
          onAssetSaved={() => void refreshAssets(selectedProjectId)}
        />
      ) : (
        <section className="card">
          <h2>Camera Capture</h2>
          <p className="muted small">
            {selectedWorkspace?.role === 'viewer'
              ? 'Viewers have read-only access and cannot initiate camera captures.'
              : 'Select or create a project to save captures directly to evidence.'}
          </p>
        </section>
      )}
    </div>
  );
}

export function MediaQualityPage() {
  const {
    selectedWorkspaceId,
    selectedWorkspace,
    selectedProjectId,
    assets,
    mediaRefreshSignal,
    refreshAssets,
    uploadAssetAction
  } = useStudio();

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [retentionMode, setRetentionMode] = useState<RetentionMode>('standard');
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);
  const [uploadErr, setUploadErr] = useState<string | null>(null);

  if (!selectedWorkspaceId || !selectedWorkspace || !selectedProjectId) {
    return (
      <section className="card">
        <h2>Media &amp; Quality Studio</h2>
        <p className="muted">Select a project first.</p>
      </section>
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
    } catch (err) {
      setUploadErr(getStudioErrorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="stack">
      {selectedWorkspace.role !== 'viewer' && (
        <section className="card" aria-label="Upload Media Evidence">
          <h2>Ingest Media Asset</h2>
          <form className="inline-form" onSubmit={(e) => void handleUpload(e)}>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
            />
            <label htmlFor="evidence-retention-mode">
              Retention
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
            <button type="submit" disabled={uploading || !selectedFile}>
              {uploading ? 'Uploading...' : 'Upload Evidence'}
            </button>
          </form>
          {uploadMsg && <p className="small muted">{uploadMsg}</p>}
          {uploadErr && (
            <div className="alert error" role="alert">
              {uploadErr}
            </div>
          )}
        </section>
      )}

      <MediaLibraryPanel
        projectId={selectedProjectId}
        userRole={selectedWorkspace.role}
        refreshSignal={mediaRefreshSignal}
        onAssetsChanged={() => void refreshAssets(selectedProjectId)}
      />

      <QualityRestorationPanel
        workspaceId={selectedWorkspaceId}
        userRole={selectedWorkspace.role}
        assets={assets}
        onDerivativesChanged={() => void refreshAssets(selectedProjectId)}
      />
    </div>
  );
}

export function TaskPacksPage() {
  const { selectedWorkspaceId, selectedWorkspace, refreshTaskPacks } = useStudio();
  if (!selectedWorkspaceId) {
    return (
      <section className="card">
        <h2>Task Packs</h2>
        <p className="muted">Select a workspace first.</p>
      </section>
    );
  }
  return (
    <TaskPacksPanel
      workspaceId={selectedWorkspaceId}
      canManage={selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin'}
      onPacksChanged={() => void refreshTaskPacks()}
    />
  );
}

export function AnalyzeJobsPage() {
  const {
    selectedWorkspaceId,
    selectedWorkspace,
    selectedProjectId,
    assets,
    jobsRefreshSignal,
    taskPacks
  } = useStudio();
  if (!selectedWorkspaceId || !selectedProjectId) {
    return (
      <section className="card">
        <h2>Analysis Queue</h2>
        <p className="muted">Select a project first.</p>
      </section>
    );
  }
  return (
    <JobsQueuePanel
      workspaceId={selectedWorkspaceId}
      projectId={selectedProjectId}
      assets={assets}
      canSubmitJobs={selectedWorkspace?.role !== 'viewer'}
      refreshSignal={jobsRefreshSignal}
      taskPacks={taskPacks}
    />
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
