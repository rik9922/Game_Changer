import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import {
  Card,
  DataTable,
  EmptyState,
  MetricCard,
  PageHeader,
  SectionHeading,
  StatusPill,
  Tabs
} from '../components/ui/index.js';
import {
  listCalibrationProfiles,
  listProjectAnalysisJobs,
  listProjectTrainingAuthorizations,
  listWorkspaceMembers
} from '../lib/api.js';
import { useStudio } from './StudioContext.js';

/** 03 · App / Project detail (Figma node 13:327). */
export function ProjectDetailPage() {
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const {
    selectedWorkspaceId,
    selectedWorkspace,
    selectedProjectId,
    setSelectedProjectId,
    projects,
    assets,
    taskPacks
  } = useStudio();
  const [activeTab, setActiveTab] = useState('overview');

  const project = projects.find((p) => p.id === projectId) ?? null;

  useEffect(() => {
    if (project && selectedProjectId !== project.id) {
      setSelectedProjectId(project.id);
    }
  }, [project, selectedProjectId, setSelectedProjectId]);

  const jobsQuery = useQuery({
    queryKey: ['project-detail', 'jobs', projectId],
    queryFn: () => listProjectAnalysisJobs(projectId!),
    enabled: Boolean(projectId)
  });

  const calQuery = useQuery({
    queryKey: ['project-detail', 'calibration', selectedWorkspaceId],
    queryFn: () => listCalibrationProfiles(selectedWorkspaceId!),
    enabled: Boolean(selectedWorkspaceId)
  });

  const authzQuery = useQuery({
    queryKey: ['project-detail', 'authorizations', projectId],
    queryFn: () => listProjectTrainingAuthorizations(projectId!),
    enabled: Boolean(projectId)
  });

  const membersQuery = useQuery({
    queryKey: ['project-detail', 'members', selectedWorkspaceId],
    queryFn: () => listWorkspaceMembers(selectedWorkspaceId!),
    enabled: Boolean(selectedWorkspaceId)
  });

  if (!project) {
    return (
      <EmptyState
        title="Project not found in active workspace"
        description="Select a project from Projects or Workspace overview."
        action={
          <Link to="/projects" className="cip-btn cip-btn-primary cip-btn-md">
            Browse projects
          </Link>
        }
      />
    );
  }

  const jobs = jobsQuery.data ?? [];
  const calProfiles = calQuery.data ?? [];
  const authzs = authzQuery.data ?? [];
  const members = membersQuery.data ?? [];

  const verifiedCount = assets.filter(
    (a) =>
      (a.verification_status ?? (a.verified_probed_at ? 'verified' : 'legacy_unverified')) ===
      'verified'
  ).length;
  const succeededJobs = jobs.filter((j) => j.state === 'succeeded');
  const activeJobs = jobs.filter(
    (j) =>
      j.state === 'queued' ||
      j.state === 'leased' ||
      j.state === 'running' ||
      j.state === 'retry_wait'
  );
  const activeAuth = authzs.some((a) => a.status === 'active');

  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace?.name ?? 'WORKSPACE'}
        title={project.name}
        subtitle={`${project.id.slice(0, 16)} · Created ${new Date(project.created_at).toLocaleDateString()}`}
        badges={
          <>
            <StatusPill tone="success">{project.status.toUpperCase()}</StatusPill>
            <StatusPill tone="info">{assets.length} ASSETS</StatusPill>
          </>
        }
        actions={
          <Link
            to="/projects/$projectId/media"
            params={{ projectId: project.id }}
            className="cip-btn cip-btn-primary cip-btn-md"
          >
            Add media
          </Link>
        }
      />

      <Card padding="compact">
        <Tabs
          activeId={activeTab}
          onChange={setActiveTab}
          ariaLabel="Project sections"
          items={[
            { id: 'overview', label: 'Overview' },
            { id: 'assets', label: 'Assets', count: assets.length },
            { id: 'task-packs', label: 'Task Packs', count: taskPacks.length },
            { id: 'calibration', label: 'Calibration', count: calProfiles.length },
            { id: 'results', label: 'Results', count: succeededJobs.length },
            { id: 'team', label: 'Team & access', count: members.length }
          ]}
        />
      </Card>

      {activeTab === 'overview' && (
        <>
          <div className="cip-kpi-grid">
            <MetricCard
              label="Assets"
              value={assets.length}
              detail={`${verifiedCount} verified · in this project`}
              detailTone="success"
            />
            <MetricCard
              label="Analysed"
              value={succeededJobs.length}
              detail={`${jobs.length} total analysis runs`}
              detailTone="success"
            />
            <MetricCard
              label="Current run"
              value={String(activeJobs.length).padStart(2, '0')}
              detail={activeJobs.length > 0 ? 'Worker processing active' : 'Queue idle'}
              detailTone={activeJobs.length > 0 ? 'success' : 'muted'}
            />
            <MetricCard
              label="Training auths"
              value={authzs.length}
              detail={activeAuth ? 'Authorization active' : 'No active training grant'}
              detailTone={activeAuth ? 'success' : 'warning'}
            />
          </div>

          <div className="cip-detail-two-col">
            <Card>
              <SectionHeading title="Project workflow" />
              <div className="cip-pipeline-stages">
                <div className="cip-pipeline-stage">
                  <div className="cip-pipeline-val">{assets.length}</div>
                  <div className="small muted">Captured</div>
                </div>
                <div className="cip-pipeline-stage">
                  <div className="cip-pipeline-val">{verifiedCount}</div>
                  <div className="small muted">Verified</div>
                </div>
                <div className="cip-pipeline-stage">
                  <div className="cip-pipeline-val">{succeededJobs.length}</div>
                  <div className="small muted">Analysed</div>
                </div>
                <div className="cip-pipeline-stage">
                  <div className="cip-pipeline-val">
                    {jobs.filter((j) => j.state === 'failed').length}
                  </div>
                  <div className="small muted">Failed</div>
                </div>
              </div>
            </Card>

            <Card>
              <SectionHeading title="Readiness checks" />
              <div className="stack">
                <div className="row-between">
                  <span className="small muted">Project workspace</span>
                  <StatusPill tone="success">Configured</StatusPill>
                </div>
                <div className="row-between">
                  <span className="small muted">Calibration profiles</span>
                  <StatusPill tone={calProfiles.length > 0 ? 'success' : 'warning'}>
                    {calProfiles.length > 0
                      ? `${calProfiles.length} available`
                      : 'Uncalibrated (px)'}
                  </StatusPill>
                </div>
                <div className="row-between">
                  <span className="small muted">Task Packs</span>
                  <StatusPill tone="info">{taskPacks.length} active</StatusPill>
                </div>
                <div className="row-between">
                  <span className="small muted">Training consent</span>
                  <StatusPill tone={activeAuth ? 'success' : 'neutral'}>
                    {activeAuth ? 'Granted' : 'Not granted'}
                  </StatusPill>
                </div>
              </div>
            </Card>
          </div>

          <Card>
            <SectionHeading
              title="Recently added media"
              action={
                <Link
                  to="/projects/$projectId/media"
                  params={{ projectId: project.id }}
                  className="cip-text-link"
                >
                  Open Media Library →
                </Link>
              }
            />
            {assets.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>
                No media uploaded yet. Capture from camera or import media to get started.
              </p>
            ) : (
              <div className="cip-recent-media-strip">
                {assets.slice(0, 4).map((a) => (
                  <Link
                    key={a.id}
                    to="/projects/$projectId/media/$assetId"
                    params={{ projectId: project.id, assetId: a.id }}
                    className="cip-recent-media-tile"
                  >
                    <strong className="small">{a.original_filename}</strong>
                    <span className="small muted">
                      {a.verification_status ?? 'pending'} ·{' '}
                      {(a.byte_size / (1024 * 1024)).toFixed(2)} MB
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </Card>
        </>
      )}

      {activeTab === 'assets' && (
        <Card>
          <SectionHeading
            title="Project media inventory"
            action={
              <Link
                to="/projects/$projectId/media"
                params={{ projectId: project.id }}
                className="cip-btn cip-btn-primary cip-btn-sm"
              >
                Open Media &amp; Quality Studio
              </Link>
            }
          />
          <DataTable
            rows={assets.slice(0, 12)}
            getRowKey={(a) => a.id}
            emptyMessage="No media assets yet."
            columns={[
              {
                key: 'file',
                header: 'FILENAME',
                render: (a) => <strong>{a.original_filename}</strong>
              },
              {
                key: 'mime',
                header: 'TYPE',
                render: (a) => <span className="small muted">{a.mime_type}</span>
              },
              {
                key: 'state',
                header: 'VERIFICATION',
                render: (a) => (
                  <StatusPill tone={a.verification_status === 'verified' ? 'success' : 'warning'}>
                    {a.verification_status ?? a.state}
                  </StatusPill>
                )
              },
              {
                key: 'ret',
                header: 'RETENTION',
                render: (a) => (
                  <StatusPill tone="neutral">{a.retention_mode ?? 'standard'}</StatusPill>
                )
              }
            ]}
          />
        </Card>
      )}

      {activeTab === 'task-packs' && (
        <Card>
          <SectionHeading
            title="Available Task Packs"
            action={
              <Link
                to="/projects/$projectId/task-packs"
                params={{ projectId: project.id }}
                className="cip-btn cip-btn-primary cip-btn-sm"
              >
                Open Task Pack Catalogue
              </Link>
            }
          />
          <DataTable
            rows={taskPacks}
            getRowKey={(t) => t.id}
            columns={[
              {
                key: 'name',
                header: 'TASK PACK',
                render: (t) => <strong>{t.display_name}</strong>
              },
              {
                key: 'domain',
                header: 'DOMAIN',
                render: (t) => <StatusPill tone="info">{t.domain}</StatusPill>
              },
              {
                key: 'ver',
                header: 'LATEST',
                render: (t) => (
                  <span className="mono small">{t.latest_version?.version ?? '—'}</span>
                )
              },
              {
                key: 'st',
                header: 'STATUS',
                render: (t) => <StatusPill tone="success">{t.current_status}</StatusPill>
              }
            ]}
          />
        </Card>
      )}

      {activeTab === 'calibration' && (
        <Card>
          <SectionHeading
            title="Workspace Calibration Profiles"
            action={
              <Link
                to="/projects/$projectId/calibrate"
                params={{ projectId: project.id }}
                className="cip-btn cip-btn-primary cip-btn-sm"
              >
                Open Calibration Manager
              </Link>
            }
          />
          <DataTable
            rows={calProfiles}
            getRowKey={(c) => c.id}
            emptyMessage="No calibration profiles defined yet."
            columns={[
              { key: 'name', header: 'PROFILE', render: (c) => <strong>{c.name}</strong> },
              {
                key: 'method',
                header: 'METHOD',
                render: (c) => <span className="small">{c.method}</span>
              },
              {
                key: 'status',
                header: 'STATE',
                render: (c) => (
                  <StatusPill tone={c.status === 'active' ? 'success' : 'warning'}>
                    {c.status}
                  </StatusPill>
                )
              }
            ]}
          />
        </Card>
      )}

      {activeTab === 'results' && (
        <Card>
          <SectionHeading
            title="Completed Analysis Results"
            action={
              <Link
                to="/projects/$projectId/review"
                params={{ projectId: project.id }}
                className="cip-btn cip-btn-primary cip-btn-sm"
              >
                Open Review Queue
              </Link>
            }
          />
          <DataTable
            rows={succeededJobs}
            getRowKey={(j) => j.id}
            emptyMessage="No completed analysis results yet."
            columns={[
              {
                key: 'pack',
                header: 'TASK PACK',
                render: (j) => <strong>{j.task_pack_id}</strong>
              },
              {
                key: 'ver',
                header: 'VERSION',
                render: (j) => <span className="mono small">{j.task_pack_version}</span>
              },
              {
                key: 'res',
                header: 'RESULT',
                render: (j) =>
                  j.result_id ? (
                    <Link
                      to="/projects/$projectId/results/$resultId"
                      params={{ projectId: project.id, resultId: j.result_id }}
                      className="cip-text-link"
                    >
                      Inspect result →
                    </Link>
                  ) : (
                    '—'
                  )
              }
            ]}
          />
        </Card>
      )}

      {activeTab === 'team' && (
        <Card>
          <SectionHeading
            title="Workspace Access & Members"
            action={
              (selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin') && (
                <Link to="/admin" className="cip-btn cip-btn-secondary cip-btn-sm">
                  Manage members
                </Link>
              )
            }
          />
          <DataTable
            rows={members}
            getRowKey={(m) => m.user_id}
            columns={[
              { key: 'name', header: 'MEMBER', render: (m) => <strong>{m.display_name}</strong> },
              {
                key: 'email',
                header: 'EMAIL',
                render: (m) => <span className="small muted">{m.email}</span>
              },
              {
                key: 'role',
                header: 'ROLE',
                render: (m) => <StatusPill tone="forest">{m.role}</StatusPill>
              },
              {
                key: 'status',
                header: 'STATUS',
                render: (m) => <StatusPill tone="success">{m.status}</StatusPill>
              }
            ]}
          />
        </Card>
      )}
    </div>
  );
}
