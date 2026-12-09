import { Link, useParams } from '@tanstack/react-router';
import { type ReactNode, useEffect, useState } from 'react';
import { useStudio } from './StudioContext.js';

export function StudioShell({ children }: { children: ReactNode }) {
  const {
    readyState,
    nodeInfo,
    healthLoading,
    healthError,
    refreshHealth,
    user,
    logoutUser,
    workspaces,
    selectedWorkspaceId,
    setSelectedWorkspaceId,
    selectedWorkspace,
    projects,
    selectedProjectId,
    setSelectedProjectId,
    browserOffline,
    offlinePendingCount
  } = useStudio();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Sync deep-linked project route parameter into studio context cleanly
  const routeParams = useParams({ strict: false }) as { projectId?: string };
  useEffect(() => {
    if (routeParams.projectId && routeParams.projectId !== selectedProjectId) {
      setSelectedProjectId(routeParams.projectId);
    }
  }, [routeParams.projectId, selectedProjectId, setSelectedProjectId]);

  const projectIdForNav = routeParams.projectId ?? selectedProjectId;
  const isAdminOrOwner = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';
  const workerReady = Boolean(nodeInfo?.capabilities.vision_worker_connected);

  return (
    <div className="studio-shell">
      <header className="studio-topbar">
        <div className="studio-topbar-left">
          <button
            type="button"
            className="secondary studio-mobile-menu-btn"
            data-testid="mobile-nav-toggle"
            aria-label="Toggle navigation menu"
            aria-expanded={mobileNavOpen}
            onClick={() => setMobileNavOpen((prev) => !prev)}
          >
            Menu
          </button>
          <div className="studio-brand">
            <strong>Camera Intelligence</strong>
            <span className="muted small">Local Visual Intelligence Studio</span>
          </div>
        </div>

        <div className="studio-topbar-controls">
          {user && workspaces.length > 0 && (
            <label className="studio-context-select">
              <span className="small muted">Workspace</span>
              <select
                aria-label="Active workspace"
                data-testid="topbar-workspace-select"
                value={selectedWorkspaceId ?? ''}
                onChange={(e) => setSelectedWorkspaceId(e.target.value || null)}
              >
                {workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name} ({ws.role})
                  </option>
                ))}
              </select>
            </label>
          )}

          {user && projects.length > 0 && (
            <label className="studio-context-select">
              <span className="small muted">Project</span>
              <select
                aria-label="Active project"
                data-testid="topbar-project-select"
                value={projectIdForNav ?? ''}
                onChange={(e) => setSelectedProjectId(e.target.value || null)}
              >
                {projects.map((prj) => (
                  <option key={prj.id} value={prj.id}>
                    {prj.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <button
            type="button"
            className={`pill ${
              healthError
                ? 'indicator-recording'
                : readyState?.status === 'ready'
                  ? 'indicator-live'
                  : ''
            }`}
            onClick={() => void refreshHealth()}
            disabled={healthLoading}
            title="Click to refresh node readiness"
          >
            {healthError
              ? 'Node: OFFLINE'
              : readyState?.status === 'ready'
                ? `Node: READY${workerReady ? ' · Worker OK' : ' · Worker Idle'}`
                : 'Node: Checking...'}
          </button>

          {(browserOffline || offlinePendingCount > 0) && (
            <span className="pill ml-pill-warn">
              {browserOffline ? 'Offline' : 'Sync Pending'} ({offlinePendingCount})
            </span>
          )}

          {user && (
            <div className="row" style={{ gap: '0.4rem' }}>
              <span className="small">
                <strong>{user.display_name}</strong>
              </span>
              <button type="button" className="secondary" onClick={() => void logoutUser()}>
                Sign Out
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="studio-body">
        {user && (
          <nav
            aria-label="Primary Studio Navigation"
            className={`studio-sidebar ${mobileNavOpen ? 'open' : ''}`}
          >
            <div className="studio-nav-section">
              <div className="studio-nav-label">Node &amp; Capture</div>
              <Link
                to="/"
                className="studio-nav-link"
                onClick={() => setMobileNavOpen(false)}
                data-testid="nav-overview"
              >
                Overview
              </Link>
              <Link
                to="/capture"
                className="studio-nav-link"
                onClick={() => setMobileNavOpen(false)}
                data-testid="nav-capture"
              >
                Capture &amp; Devices
              </Link>
            </div>

            {projectIdForNav && (
              <div className="studio-nav-section">
                <div className="studio-nav-label">Project Studio</div>
                <Link
                  to="/projects/$projectId/media"
                  params={{ projectId: projectIdForNav }}
                  className="studio-nav-link"
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-media"
                >
                  Media &amp; Quality
                </Link>
                <Link
                  to="/projects/$projectId/task-packs"
                  params={{ projectId: projectIdForNav }}
                  className="studio-nav-link"
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-task-packs"
                >
                  Task Packs
                </Link>
                <Link
                  to="/projects/$projectId/analyze"
                  params={{ projectId: projectIdForNav }}
                  className="studio-nav-link"
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-analyze"
                >
                  Analyze &amp; Queue
                </Link>
                <Link
                  to="/projects/$projectId/calibrate"
                  params={{ projectId: projectIdForNav }}
                  className="studio-nav-link"
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-calibrate"
                >
                  Calibrate &amp; Measure
                </Link>
                <Link
                  to="/projects/$projectId/review"
                  params={{ projectId: projectIdForNav }}
                  className="studio-nav-link"
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-review"
                >
                  Review &amp; Exports
                </Link>
                <Link
                  to="/projects/$projectId/datasets"
                  params={{ projectId: projectIdForNav }}
                  className="studio-nav-link"
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-datasets"
                >
                  Datasets &amp; Labels
                </Link>
                <Link
                  to="/projects/$projectId/models"
                  params={{ projectId: projectIdForNav }}
                  className="studio-nav-link"
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-models"
                >
                  Models &amp; Deployments
                </Link>
              </div>
            )}

            {isAdminOrOwner && (
              <div className="studio-nav-section">
                <div className="studio-nav-label">Administration</div>
                <Link
                  to="/admin"
                  className="studio-nav-link"
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-admin"
                >
                  Admin &amp; Diagnostics
                </Link>
              </div>
            )}
          </nav>
        )}

        <main className="studio-main">
          {children}
          <footer className="card muted small studio-footer">
            <strong>v0.1.0 (P22 Studio Shell &amp; Route Navigation)</strong> · Local-first visual
            intelligence platform (<code>M00</code>–<code>M22</code>).
          </footer>
        </main>
      </div>
    </div>
  );
}
