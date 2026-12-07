import type {
  AssignableWorkspaceRole,
  AuthUser,
  HealthReadyResponse,
  NodeSummaryResponse,
  Project,
  Workspace,
  WorkspaceMember
} from '@camera-intel/api-contracts';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  ApiClientError,
  addWorkspaceMember,
  createProject,
  createWorkspace,
  fetchNodeHealth,
  getCurrentSession,
  listProjects,
  listWorkspaceMembers,
  listWorkspaces,
  login,
  logout,
  revokeWorkspaceMember
} from './lib/api.js';

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const gib = bytes / (1024 * 1024 * 1024);
  if (gib >= 1) return `${gib.toFixed(1)} GiB`;
  const mib = bytes / (1024 * 1024);
  return `${mib.toFixed(0)} MiB`;
}

function getErrorMessage(err: unknown): string {
  if (err instanceof ApiClientError) {
    return `${err.message} (${err.code})`;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Unexpected error';
}

export function App() {
  const [healthLoading, setHealthLoading] = useState(true);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [readyState, setReadyState] = useState<HealthReadyResponse | null>(null);
  const [nodeInfo, setNodeInfo] = useState<NodeSummaryResponse | null>(null);

  const [authLoading, setAuthLoading] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [email, setEmail] = useState('operator@local.dev');
  const [password, setPassword] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspacesLoading, setWorkspacesLoading] = useState(false);
  const [workspacesError, setWorkspacesError] = useState<string | null>(null);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(null);
  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);

  const [projects, setProjects] = useState<Project[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectDescription, setNewProjectDescription] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);

  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<AssignableWorkspaceRole>('member');
  const [addingMember, setAddingMember] = useState(false);

  const loadHealth = useCallback(async () => {
    setHealthLoading(true);
    setHealthError(null);
    try {
      const result = await fetchNodeHealth();
      setReadyState(result.ready);
      setNodeInfo(result.node);
    } catch (err) {
      setHealthError(getErrorMessage(err));
      setReadyState(null);
      setNodeInfo(null);
    } finally {
      setHealthLoading(false);
    }
  }, []);

  const loadSession = useCallback(async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const session = await getCurrentSession();
      setUser(session?.user ?? null);
    } catch (err) {
      setUser(null);
      setAuthError(getErrorMessage(err));
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const loadWorkspaces = useCallback(async () => {
    if (!user) {
      setWorkspaces([]);
      setSelectedWorkspaceId(null);
      return;
    }
    setWorkspacesLoading(true);
    setWorkspacesError(null);
    try {
      const list = await listWorkspaces();
      setWorkspaces(list);
      setSelectedWorkspaceId((prev) => {
        if (prev && list.some((w) => w.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      setWorkspacesError(getErrorMessage(err));
    } finally {
      setWorkspacesLoading(false);
    }
  }, [user]);

  const loadProjects = useCallback(async (workspaceId: string | null) => {
    if (!workspaceId) {
      setProjects([]);
      return;
    }
    setProjectsLoading(true);
    setProjectsError(null);
    try {
      const list = await listProjects(workspaceId);
      setProjects(list);
    } catch (err) {
      setProjectsError(getErrorMessage(err));
    } finally {
      setProjectsLoading(false);
    }
  }, []);

  const loadMembers = useCallback(async (workspaceId: string | null) => {
    if (!workspaceId) {
      setMembers([]);
      return;
    }
    setMembersLoading(true);
    setMembersError(null);
    try {
      const list = await listWorkspaceMembers(workspaceId);
      setMembers(list);
    } catch (err) {
      setMembersError(getErrorMessage(err));
    } finally {
      setMembersLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
    void loadSession();
  }, [loadHealth, loadSession]);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  useEffect(() => {
    void loadProjects(selectedWorkspaceId);
    void loadMembers(selectedWorkspaceId);
  }, [loadMembers, loadProjects, selectedWorkspaceId]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setAuthSubmitting(true);
    setAuthError(null);
    try {
      const session = await login(email, password);
      setUser(session.user);
      setPassword('');
    } catch (err) {
      setAuthError(getErrorMessage(err));
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function handleLogout() {
    setAuthError(null);
    try {
      await logout();
      setUser(null);
      setWorkspaces([]);
      setProjects([]);
      setMembers([]);
      setSelectedWorkspaceId(null);
    } catch (err) {
      setAuthError(getErrorMessage(err));
    }
  }

  async function handleCreateWorkspace(e: FormEvent) {
    e.preventDefault();
    if (!newWorkspaceName.trim()) return;
    setCreatingWorkspace(true);
    setWorkspacesError(null);
    try {
      const created = await createWorkspace(newWorkspaceName.trim());
      setWorkspaces((prev) => [...prev, created]);
      setSelectedWorkspaceId(created.id);
      setNewWorkspaceName('');
    } catch (err) {
      setWorkspacesError(getErrorMessage(err));
    } finally {
      setCreatingWorkspace(false);
    }
  }

  async function handleCreateProject(e: FormEvent) {
    e.preventDefault();
    if (!selectedWorkspaceId || !newProjectName.trim()) return;
    setCreatingProject(true);
    setProjectsError(null);
    try {
      const created = await createProject(
        selectedWorkspaceId,
        newProjectName.trim(),
        newProjectDescription.trim() || null
      );
      setProjects((prev) => [...prev, created]);
      setNewProjectName('');
      setNewProjectDescription('');
    } catch (err) {
      setProjectsError(getErrorMessage(err));
    } finally {
      setCreatingProject(false);
    }
  }

  const selectedWorkspace = workspaces.find((w) => w.id === selectedWorkspaceId) ?? null;
  const canManageSelectedMembers =
    selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';

  async function handleAddMember(e: FormEvent) {
    e.preventDefault();
    if (!selectedWorkspaceId || !newMemberEmail.trim()) return;
    setAddingMember(true);
    setMembersError(null);
    try {
      await addWorkspaceMember(selectedWorkspaceId, newMemberEmail.trim(), newMemberRole);
      setNewMemberEmail('');
      await loadMembers(selectedWorkspaceId);
    } catch (err) {
      setMembersError(getErrorMessage(err));
    } finally {
      setAddingMember(false);
    }
  }

  async function handleRevokeMember(userId: string) {
    if (!selectedWorkspaceId) return;
    setMembersError(null);
    try {
      await revokeWorkspaceMember(selectedWorkspaceId, userId);
      await loadMembers(selectedWorkspaceId);
    } catch (err) {
      setMembersError(getErrorMessage(err));
    }
  }

  return (
    <div className="container">
      <header className="header">
        <div>
          <h1>Camera Intelligence — Local Node</h1>
          <p className="subtitle">Phase 1 Skeleton · Local-first visual intelligence platform</p>
        </div>
        <button type="button" onClick={() => void loadHealth()} disabled={healthLoading}>
          {healthLoading ? 'Checking...' : 'Refresh Health'}
        </button>
      </header>

      <section className="card" aria-label="Node Status">
        <h2>Node Readiness</h2>
        {healthLoading && <p className="muted">Checking local API, PostgreSQL, and storage...</p>}
        {healthError && (
          <div className="alert error" role="alert">
            <span>Node offline or unreachable: {healthError}</span>
            <button type="button" onClick={() => void loadHealth()}>
              Retry
            </button>
          </div>
        )}
        {readyState && nodeInfo && (
          <div className="status-grid">
            <div className={`badge ${readyState.status === 'ready' ? 'ok' : 'warn'}`}>
              Node: {readyState.status.toUpperCase()} ({nodeInfo.node_name})
            </div>
            <div>Database: {readyState.checks.database.status}</div>
            <div>Migrations: {readyState.checks.migrations.status}</div>
            <div>Media Storage: {readyState.checks.media_storage.status}</div>
            <div>
              Free Disk: {formatBytes(nodeInfo.storage.free_bytes)} (min{' '}
              {formatBytes(nodeInfo.storage.threshold_bytes)})
            </div>
            <div>
              Vision Worker:{' '}
              {nodeInfo.capabilities.vision_worker_connected
                ? 'connected'
                : 'not started (Phase 4)'}
            </div>
          </div>
        )}
      </section>

      <section className="card" aria-label="Authentication">
        <h2>Local Operator Session</h2>
        {authLoading ? (
          <p className="muted">Checking active session...</p>
        ) : user ? (
          <div className="row-between">
            <div>
              Signed in as <strong>{user.display_name}</strong> ({user.email})
            </div>
            <button type="button" onClick={() => void handleLogout()}>
              Sign Out
            </button>
          </div>
        ) : (
          <form className="form" onSubmit={(e) => void handleLogin(e)}>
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
            <button type="submit" disabled={authSubmitting}>
              {authSubmitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>
        )}
        {authError && (
          <div className="alert error" role="alert">
            {authError}
          </div>
        )}
      </section>

      {user && (
        <div className="two-col">
          <section className="card" aria-label="Workspaces">
            <h2>Workspaces</h2>
            {workspacesError && (
              <div className="alert error" role="alert">
                {workspacesError}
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

            <form className="inline-form" onSubmit={(e) => void handleCreateWorkspace(e)}>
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
                {projectsError && (
                  <div className="alert error" role="alert">
                    {projectsError}
                  </div>
                )}
                {projectsLoading ? (
                  <p className="muted">Loading projects...</p>
                ) : projects.length === 0 ? (
                  <p className="muted">No projects in this workspace yet.</p>
                ) : (
                  <ul className="list">
                    {projects.map((proj) => (
                      <li key={proj.id} className="project-item">
                        <div>
                          <strong>{proj.name}</strong>
                          {proj.description && <p className="muted small">{proj.description}</p>}
                        </div>
                        <span className="pill">{proj.status}</span>
                      </li>
                    ))}
                  </ul>
                )}

                <form className="form" onSubmit={(e) => void handleCreateProject(e)}>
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
      )}

      {user && selectedWorkspaceId && (
        <section className="card" aria-label="Workspace Members">
          <h2>Workspace Members</h2>
          {membersError && (
            <div className="alert error" role="alert">
              {membersError}
            </div>
          )}
          {membersLoading ? (
            <p className="muted">Loading members...</p>
          ) : members.length === 0 ? (
            <p className="muted">No active members found.</p>
          ) : (
            <ul className="list">
              {members.map((member) => (
                <li key={member.user_id} className="project-item">
                  <div>
                    <strong>{member.display_name}</strong>{' '}
                    <span className="muted small">({member.email})</span>
                  </div>
                  <div className="inline-actions">
                    <span className="pill">{member.role}</span>
                    {canManageSelectedMembers && member.role !== 'owner' && (
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => void handleRevokeMember(member.user_id)}
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {canManageSelectedMembers && (
            <form className="inline-form" onSubmit={(e) => void handleAddMember(e)}>
              <input
                type="email"
                placeholder="Member email"
                value={newMemberEmail}
                onChange={(e) => setNewMemberEmail(e.target.value)}
                required
              />
              <select
                value={newMemberRole}
                onChange={(e) => setNewMemberRole(e.target.value as AssignableWorkspaceRole)}
                aria-label="Member role"
              >
                <option value="viewer">viewer</option>
                <option value="member">member</option>
                <option value="admin">admin</option>
              </select>
              <button type="submit" disabled={addingMember}>
                {addingMember ? 'Adding...' : 'Add Member'}
              </button>
            </form>
          )}
        </section>
      )}

      <footer className="card muted small">
        Media ingestion and camera capture will be wired in <strong>P04 / P05</strong>.
      </footer>
    </div>
  );
}
