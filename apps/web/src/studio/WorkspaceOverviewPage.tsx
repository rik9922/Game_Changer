import type { AnalysisJob, AuditEvent } from '@camera-intel/api-contracts';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { type FormEvent, useMemo, useState } from 'react';
import {
  Button,
  Card,
  DarkHighlightCard,
  DataTable,
  EmptyState,
  ErrorAlert,
  LoadingState,
  MetricCard,
  Modal,
  PageHeader,
  SectionHeading,
  StatusPill,
  type StatusTone,
  TextField
} from '../components/ui/index.js';
import { listAuditEvents, listProjectAnalysisJobs, listProjectDatasets } from '../lib/api.js';
import { getStudioErrorMessage, useStudio } from './StudioContext.js';

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const gib = bytes / (1024 * 1024 * 1024);
  if (gib >= 1) return `${gib.toFixed(1)} GiB`;
  const mib = bytes / (1024 * 1024);
  return `${mib.toFixed(0)} MiB`;
}

function formatRelativeDate(iso: string): string {
  const diffMs = Date.now() - Date.parse(iso);
  if (!Number.isFinite(diffMs) || diffMs < 0) return iso.slice(0, 10);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${Math.max(1, mins)} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function projectTone(status: string): StatusTone {
  const norm = status.toLowerCase();
  if (norm === 'active') return 'success';
  if (norm === 'review') return 'warning';
  if (norm === 'ready') return 'info';
  return 'neutral';
}

/** 01 · App / Workspace overview (Figma node 13:49). */
export function WorkspaceOverviewPage() {
  const {
    readyState,
    nodeInfo,
    healthLoading,
    healthError,
    refreshHealth,
    workspaces,
    selectedWorkspaceId,
    selectedWorkspace,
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

  const navigate = useNavigate();

  const [wsModalOpen, setWsModalOpen] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const [wsFormError, setWsFormError] = useState<string | null>(null);

  const [prjModalOpen, setPrjModalOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectDescription, setNewProjectDescription] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);
  const [prjFormError, setPrjFormError] = useState<string | null>(null);

  const canWrite = selectedWorkspace?.role !== 'viewer';
  const isAdminOrOwner = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';

  const jobsQuery = useQuery({
    queryKey: ['overview', 'jobs', selectedProjectId],
    queryFn: () => listProjectAnalysisJobs(selectedProjectId!),
    enabled: Boolean(selectedProjectId)
  });

  const datasetsQuery = useQuery({
    queryKey: ['overview', 'datasets', selectedProjectId],
    queryFn: () => listProjectDatasets(selectedProjectId!),
    enabled: Boolean(selectedProjectId)
  });

  const auditQuery = useQuery({
    queryKey: ['overview', 'audit', selectedWorkspaceId],
    queryFn: () => listAuditEvents(selectedWorkspaceId!),
    enabled: Boolean(selectedWorkspaceId && isAdminOrOwner)
  });

  const jobs: AnalysisJob[] = jobsQuery.data ?? [];
  const datasets = datasetsQuery.data ?? [];
  const auditEvents: AuditEvent[] = auditQuery.data ?? [];

  const activeJobsCount = jobs.filter(
    (j) =>
      j.state === 'queued' ||
      j.state === 'leased' ||
      j.state === 'running' ||
      j.state === 'retry_wait'
  ).length;
  const completedResultsCount = jobs.filter((j) => j.state === 'succeeded' && j.result_id).length;
  const verifiedAssetsCount = assets.filter(
    (a) =>
      (a.verification_status ?? (a.verified_probed_at ? 'verified' : 'legacy_unverified')) ===
      'verified'
  ).length;

  const throughputBars = useMemo(() => {
    const now = Date.now();
    const bins = Array.from({ length: 18 }, (_, i) => ({
      hourOffset: 17 - i,
      count: 0
    }));
    for (const job of jobs) {
      const t = Date.parse(job.finished_at ?? job.created_at);
      if (!Number.isFinite(t)) continue;
      const hrsAgo = Math.floor((now - t) / 3600000);
      if (hrsAgo >= 0 && hrsAgo < 18) {
        const bin = bins[17 - hrsAgo];
        if (bin) bin.count += 1;
      }
    }
    const maxCount = Math.max(1, ...bins.map((b) => b.count));
    return bins.map((b, idx) => ({
      id: `bin-${b.hourOffset}`,
      count: b.count,
      heightPct: b.count === 0 ? 12 : Math.max(22, Math.round((b.count / maxCount) * 100)),
      highlight: idx === bins.length - 1 && b.count > 0
    }));
  }, [jobs]);

  const workerConnected = Boolean(nodeInfo?.capabilities.vision_worker_connected);

  async function handleCreateWorkspace(e: FormEvent) {
    e.preventDefault();
    if (!newWorkspaceName.trim()) return;
    setCreatingWorkspace(true);
    setWsFormError(null);
    try {
      await createWorkspaceAction(newWorkspaceName.trim());
      setNewWorkspaceName('');
      setWsModalOpen(false);
    } catch (err) {
      setWsFormError(getStudioErrorMessage(err));
    } finally {
      setCreatingWorkspace(false);
    }
  }

  async function handleCreateProject(e: FormEvent) {
    e.preventDefault();
    if (!newProjectName.trim()) return;
    setCreatingProject(true);
    setPrjFormError(null);
    try {
      await createProjectAction(newProjectName.trim(), newProjectDescription.trim() || null);
      setNewProjectName('');
      setNewProjectDescription('');
      setPrjModalOpen(false);
    } catch (err) {
      setPrjFormError(getStudioErrorMessage(err));
    } finally {
      setCreatingProject(false);
    }
  }

  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace?.name ?? 'LOCAL WORKSPACE'}
        title="Workspace overview"
        subtitle="Real-time local telemetry across active projects, media evidence, jobs, and processing node health."
        actions={
          <>
            <Button variant="secondary" size="md" onClick={() => setWsModalOpen(true)}>
              New workspace
            </Button>
            {canWrite && selectedWorkspaceId && (
              <Button variant="primary" size="md" onClick={() => setPrjModalOpen(true)}>
                New project
              </Button>
            )}
          </>
        }
      />

      {healthError && (
        <ErrorAlert
          title="Node offline or unreachable"
          message={healthError}
          onRetry={() => void refreshHealth()}
        />
      )}

      {/* Row 1: 4 Metric Cards matching Figma 13:105..13:117 */}
      <div className="cip-kpi-grid">
        <MetricCard
          label="Media assets"
          value={assets.length}
          detail={`${verifiedAssetsCount} verified · selected project`}
          detailTone={verifiedAssetsCount === assets.length ? 'success' : 'warning'}
        />
        <MetricCard
          label="Active jobs"
          value={activeJobsCount}
          detail={`${jobs.length} total runs · selected project`}
          detailTone={activeJobsCount > 0 ? 'success' : 'muted'}
        />
        <MetricCard
          label="Analysis results"
          value={completedResultsCount}
          detail={`${taskPacks.length} Task Packs available`}
          detailTone="success"
        />
        <MetricCard
          label="Datasets"
          value={String(datasets.length).padStart(2, '0')}
          detail={`${projects.length} projects in workspace`}
          detailTone="muted"
        />
      </div>

      {/* Row 2 & 3: Asymmetric 720 / 370 Figma Grid */}
      <div className="cip-overview-grid">
        <div className="cip-overview-left">
          <Card>
            <SectionHeading
              title="Recent projects"
              action={
                <Link to="/projects" className="cip-text-link">
                  View all →
                </Link>
              }
            />

            {projectsError && <ErrorAlert message={projectsError} />}
            {projectsLoading ? (
              <LoadingState message="Loading workspace projects..." />
            ) : !selectedWorkspaceId ? (
              <EmptyState
                title="No workspace selected"
                description="Create a workspace to begin organising camera captures and analysis."
                action={
                  <Button variant="primary" size="md" onClick={() => setWsModalOpen(true)}>
                    Create workspace
                  </Button>
                }
              />
            ) : projects.length === 0 ? (
              <EmptyState
                title="No projects in this workspace"
                description="Create your first inspection project to ingest media and configure Task Packs."
                action={
                  canWrite ? (
                    <Button variant="primary" size="md" onClick={() => setPrjModalOpen(true)}>
                      New project
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <DataTable
                rows={projects.slice(0, 5)}
                getRowKey={(p) => p.id}
                onRowClick={(p) => {
                  setSelectedProjectId(p.id);
                  void navigate({ to: '/projects/$projectId', params: { projectId: p.id } });
                }}
                columns={[
                  {
                    key: 'name',
                    header: 'PROJECT',
                    render: (p) => (
                      <div>
                        <strong style={{ color: 'var(--cip-ink-900)' }}>{p.name}</strong>
                        <div className="small muted mono">{p.id.slice(0, 14)}…</div>
                      </div>
                    )
                  },
                  {
                    key: 'description',
                    header: 'SCOPE',
                    render: (p) => (
                      <span className="small muted">{p.description || 'General visual work'}</span>
                    )
                  },
                  {
                    key: 'created_at',
                    header: 'CREATED',
                    render: (p) => (
                      <span className="small muted">{formatRelativeDate(p.created_at)}</span>
                    )
                  },
                  {
                    key: 'status',
                    header: 'STATUS',
                    render: (p) => <StatusPill tone={projectTone(p.status)}>{p.status}</StatusPill>
                  }
                ]}
              />
            )}
          </Card>

          <Card>
            <SectionHeading
              title="Processing throughput"
              meta={<span className="cip-eyebrow">LAST 18 HOURS</span>}
            />
            <div className="cip-throughput-chart" aria-label="Hourly analysis job histogram">
              {throughputBars.map((bar) => (
                <div
                  key={bar.id}
                  className={`cip-throughput-bar ${bar.highlight ? 'highlight' : ''}`.trim()}
                  style={{ height: `${bar.heightPct}%` }}
                  title={`${bar.count} job(s)`}
                />
              ))}
            </div>
            <div className="cip-throughput-caption">
              Jobs recorded by hour in the active project ({jobs.length} total runs)
            </div>
          </Card>
        </div>

        <div className="cip-overview-right">
          <DarkHighlightCard>
            <div className="cip-eyebrow" style={{ color: 'var(--cip-brand-300)' }}>
              LOCAL PROCESSING NODE
            </div>
            <div className="cip-node-hero-name">{nodeInfo?.node_name ?? 'CIP-LOCAL-01'}</div>
            <div style={{ marginTop: 12 }}>
              <StatusPill tone="dark">
                {healthError ? 'OFFLINE' : readyState?.status === 'ready' ? 'ONLINE' : 'DEGRADED'}
              </StatusPill>
            </div>
            <p className="small" style={{ color: 'var(--cip-dark-text)', margin: '16px 0 0 0' }}>
              {workerConnected ? 'Vision worker connected' : 'Vision worker idle'} ·{' '}
              {nodeInfo ? `${formatBytes(nodeInfo.storage.free_bytes)} free` : 'Checking storage'} ·
              Env: {nodeInfo?.environment ?? 'local'}
            </p>
            <div style={{ marginTop: 14 }}>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void refreshHealth()}
                disabled={healthLoading}
              >
                {healthLoading ? 'Checking...' : 'Refresh Health'}
              </Button>
            </div>
          </DarkHighlightCard>

          <Card>
            <SectionHeading title="Recent activity" />
            {!isAdminOrOwner ? (
              <div className="stack">
                {jobs.length === 0 ? (
                  <p className="small muted" style={{ margin: 0 }}>
                    No recent jobs in the selected project. Audit logs are restricted to admins and
                    owners.
                  </p>
                ) : (
                  jobs.slice(0, 5).map((job) => (
                    <div key={job.id} className="cip-activity-row">
                      <span className="small muted mono">
                        {new Date(job.created_at).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit'
                        })}
                      </span>
                      <span className="small">
                        {job.task_pack_id} · {job.state}
                      </span>
                    </div>
                  ))
                )}
              </div>
            ) : auditEvents.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>
                No workspace activity events recorded yet ({workspaces.length} workspace(s)).
              </p>
            ) : (
              <div className="stack">
                {auditEvents.slice(0, 5).map((ev) => (
                  <div key={ev.id} className="cip-activity-row">
                    <span className="small muted mono">
                      {new Date(ev.created_at).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                    </span>
                    <span className="small">
                      <code>{ev.action}</code> · {ev.resource_type}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      <Modal
        open={wsModalOpen}
        onClose={() => setWsModalOpen(false)}
        title="Create workspace"
        subtitle="Workspaces isolate projects, media evidence, devices, and RBAC memberships."
        footer={
          <>
            <Button variant="secondary" size="md" onClick={() => setWsModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="overview-create-ws-form"
              variant="primary"
              size="md"
              disabled={creatingWorkspace}
            >
              {creatingWorkspace ? 'Creating...' : 'Create workspace'}
            </Button>
          </>
        }
      >
        <form
          id="overview-create-ws-form"
          className="form"
          onSubmit={(e) => void handleCreateWorkspace(e)}
        >
          <TextField
            name="workspace_name"
            label="Workspace name"
            placeholder="e.g. Materials Research Lab"
            value={newWorkspaceName}
            onChange={(e) => setNewWorkspaceName(e.target.value)}
            required
          />
          {wsFormError && <ErrorAlert message={wsFormError} />}
        </form>
      </Modal>

      <Modal
        open={prjModalOpen}
        onClose={() => setPrjModalOpen(false)}
        title="New project"
        subtitle={`Create an inspection project inside ${selectedWorkspace?.name ?? 'workspace'}.`}
        footer={
          <>
            <Button variant="secondary" size="md" onClick={() => setPrjModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="overview-create-prj-form"
              variant="primary"
              size="md"
              disabled={creatingProject}
            >
              {creatingProject ? 'Creating...' : 'Create project'}
            </Button>
          </>
        }
      >
        <form
          id="overview-create-prj-form"
          className="form"
          onSubmit={(e) => void handleCreateProject(e)}
        >
          <TextField
            name="project_name"
            label="Project name"
            placeholder="e.g. Grain purity study"
            value={newProjectName}
            onChange={(e) => setNewProjectName(e.target.value)}
            required
          />
          <TextField
            name="project_description"
            label="Description (optional)"
            placeholder="Inspection objectives, specimen type, or capture notes"
            value={newProjectDescription}
            onChange={(e) => setNewProjectDescription(e.target.value)}
          />
          {prjFormError && <ErrorAlert message={prjFormError} />}
        </form>
      </Modal>
    </div>
  );
}
