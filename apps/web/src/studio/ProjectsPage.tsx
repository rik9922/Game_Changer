import type { Project } from '@camera-intel/api-contracts';
import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useMemo, useState } from 'react';
import {
  Button,
  Card,
  DataTable,
  EmptyState,
  ErrorAlert,
  LoadingState,
  Modal,
  PageHeader,
  SearchInput,
  StatusPill,
  type StatusTone,
  TextField
} from '../components/ui/index.js';
import { getStudioErrorMessage, useStudio } from './StudioContext.js';

const STATUS_FILTERS = ['all', 'active', 'review', 'ready', 'paused', 'archived'] as const;

function statusTone(status: string): StatusTone {
  const s = status.toLowerCase();
  if (s === 'active') return 'success';
  if (s === 'review') return 'warning';
  if (s === 'ready') return 'info';
  return 'neutral';
}

/** 02 · App / Projects (Figma node 13:196). */
export function ProjectsPage() {
  const {
    selectedWorkspaceId,
    selectedWorkspace,
    projects,
    projectsLoading,
    projectsError,
    setSelectedProjectId,
    createProjectAction
  } = useStudio();

  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_FILTERS)[number]>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);

  const canWrite = selectedWorkspace?.role !== 'viewer';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => {
      if (statusFilter !== 'all' && p.status.toLowerCase() !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (p.description ?? '').toLowerCase().includes(q)
      );
    });
  }, [projects, query, statusFilter]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    setCreateErr(null);
    try {
      const created = await createProjectAction(newName.trim(), newDescription.trim() || null);
      setNewName('');
      setNewDescription('');
      setModalOpen(false);
      setSelectedProjectId(created.id);
      void navigate({ to: '/projects/$projectId', params: { projectId: created.id } });
    } catch (err) {
      setCreateErr(getStudioErrorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace?.name ?? 'WORKSPACE'}
        title="Projects"
        subtitle="Organise work by study, inspection programme or research initiative."
        actions={
          canWrite && selectedWorkspaceId ? (
            <Button variant="primary" size="md" onClick={() => setModalOpen(true)}>
              New project
            </Button>
          ) : undefined
        }
      />

      <Card padding="compact">
        <div className="cip-filter-bar-inner">
          <SearchInput
            aria-label="Search projects"
            placeholder="Search projects..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <fieldset
            className="cip-filter-pills"
            aria-label="Filter projects by state"
            style={{ border: 'none', padding: 0, margin: 0 }}
          >
            {STATUS_FILTERS.map((st) => (
              <button
                key={st}
                type="button"
                className={`cip-filter-pill ${statusFilter === st ? 'active' : ''}`.trim()}
                onClick={() => setStatusFilter(st)}
              >
                {st === 'all' ? 'All projects' : st[0]!.toUpperCase() + st.slice(1)}
              </button>
            ))}
          </fieldset>
        </div>
      </Card>

      {projectsError && <ErrorAlert message={projectsError} />}

      {!selectedWorkspaceId ? (
        <EmptyState
          title="No active workspace"
          description="Select or create a workspace on Overview first."
        />
      ) : projectsLoading ? (
        <LoadingState message="Loading projects..." />
      ) : (
        <Card>
          <DataTable<Project>
            rows={filtered}
            getRowKey={(p) => p.id}
            onRowClick={(p) => {
              setSelectedProjectId(p.id);
              void navigate({ to: '/projects/$projectId', params: { projectId: p.id } });
            }}
            emptyMessage={
              projects.length === 0
                ? 'No projects in this workspace yet.'
                : 'No projects match the current search or filter.'
            }
            columns={[
              {
                key: 'name',
                header: 'PROJECT',
                render: (p) => (
                  <div>
                    <strong>{p.name}</strong>
                    {p.description && <div className="small muted">{p.description}</div>}
                  </div>
                )
              },
              {
                key: 'id',
                header: 'PROJECT ID',
                render: (p) => (
                  <span className="mono small muted" title={p.id}>
                    {p.id.slice(0, 16)}…
                  </span>
                )
              },
              {
                key: 'created_by',
                header: 'OWNER ID',
                render: (p) => (
                  <span className="mono small muted" title={p.created_by}>
                    {p.created_by.slice(0, 12)}…
                  </span>
                )
              },
              {
                key: 'created_at',
                header: 'CREATED',
                render: (p) => (
                  <span className="small muted">
                    {new Date(p.created_at).toLocaleDateString(undefined, {
                      year: 'numeric',
                      month: 'short',
                      day: 'numeric'
                    })}
                  </span>
                )
              },
              {
                key: 'status',
                header: 'STATE',
                render: (p) => <StatusPill tone={statusTone(p.status)}>{p.status}</StatusPill>
              }
            ]}
          />
        </Card>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="New project"
        subtitle={`Create a study inside ${selectedWorkspace?.name ?? 'workspace'}.`}
        footer={
          <>
            <Button variant="secondary" size="md" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="projects-create-form"
              variant="primary"
              size="md"
              disabled={creating}
            >
              {creating ? 'Creating...' : 'Create project'}
            </Button>
          </>
        }
      >
        <form id="projects-create-form" className="form" onSubmit={(e) => void handleCreate(e)}>
          <TextField
            name="project_name"
            label="Project name"
            placeholder="e.g. Grain purity study"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            required
          />
          <TextField
            name="project_description"
            label="Description (optional)"
            placeholder="Specimen domain, lens setup, or inspection scope"
            value={newDescription}
            onChange={(e) => setNewDescription(e.target.value)}
          />
          {createErr && <ErrorAlert message={createErr} />}
        </form>
      </Modal>
    </div>
  );
}
