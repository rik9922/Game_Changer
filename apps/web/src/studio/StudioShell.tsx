import { Link, useNavigate, useParams, useRouterState } from '@tanstack/react-router';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { BrandLockup, Button, SearchInput, StatusPill } from '../components/ui/index.js';
import { useStudio } from './StudioContext.js';

interface BreadcrumbMeta {
  section: string;
  title: string;
}

function resolveBreadcrumb(pathname: string): BreadcrumbMeta {
  if (pathname === '/' || pathname === '/overview') {
    return { section: 'Workspace', title: 'Workspace overview' };
  }
  if (pathname === '/projects') {
    return { section: 'Workspace', title: 'Projects' };
  }
  if (pathname === '/capture') {
    return { section: 'Workspace', title: 'Live capture studio' };
  }
  if (pathname === '/devices') {
    return { section: 'Workspace', title: 'Device pairing' };
  }
  if (pathname === '/reports' || pathname.includes('/reports')) {
    return { section: 'Workspace', title: 'Reports & export' };
  }
  if (pathname === '/settings/security') {
    return { section: 'Workspace', title: 'Security, retention & audit' };
  }
  if (pathname === '/settings/node' || pathname === '/admin') {
    return { section: 'Workspace', title: 'Local node operations' };
  }
  if (pathname === '/settings' || pathname === '/settings/team') {
    return { section: 'Workspace', title: 'Workspace & team' };
  }
  if (/^\/projects\/[^/]+$/.test(pathname)) {
    return { section: 'Workspace', title: 'Project detail' };
  }
  if (/^\/projects\/[^/]+\/media\/[^/]+\/quality/.test(pathname) || pathname.includes('/quality')) {
    return { section: 'Workspace', title: 'Quality & restoration' };
  }
  if (/^\/projects\/[^/]+\/media\/[^/]+$/.test(pathname)) {
    return { section: 'Workspace', title: 'Asset detail' };
  }
  if (pathname.includes('/media')) {
    return { section: 'Workspace', title: 'Media library' };
  }
  if (pathname.includes('/task-packs')) {
    return { section: 'Workspace', title: 'Task Pack catalogue' };
  }
  if (pathname.includes('/analyze')) {
    return { section: 'Workspace', title: 'Inspection studio' };
  }
  if (pathname.includes('/calibrate')) {
    return { section: 'Workspace', title: 'Calibration manager' };
  }
  if (pathname.includes('/results/')) {
    return { section: 'Workspace', title: 'Result lineage' };
  }
  if (pathname.includes('/review')) {
    return { section: 'Workspace', title: 'Review queue' };
  }
  if (pathname.includes('/annotate')) {
    return { section: 'Workspace', title: 'Annotation studio' };
  }
  if (pathname.includes('/datasets')) {
    return { section: 'Workspace', title: 'Dataset studio' };
  }
  if (pathname.includes('/training')) {
    return { section: 'Workspace', title: 'Training experiment' };
  }
  if (pathname.includes('/deployments')) {
    return { section: 'Workspace', title: 'Model deployment' };
  }
  if (pathname.includes('/models')) {
    return { section: 'Workspace', title: 'Model registry' };
  }
  return { section: 'Workspace', title: 'Studio' };
}

function getInitials(displayName: string | undefined): string {
  if (!displayName) return 'CI';
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
  }
  return displayName.slice(0, 2).toUpperCase();
}

function NavIcon({ kind }: { kind: 'grid' | 'circle' | 'camera' | 'bars' }) {
  if (kind === 'circle') {
    return (
      <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
        <circle cx="6.5" cy="6.5" r="5" fill="currentColor" opacity="0.85" />
      </svg>
    );
  }
  if (kind === 'camera' || kind === 'bars') {
    return (
      <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
        <rect x="0.5" y="1" width="12" height="4.5" rx="1.8" fill="currentColor" />
        <rect x="0.5" y="7.5" width="12" height="4.5" rx="1.8" fill="currentColor" opacity="0.85" />
      </svg>
    );
  }
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="11" height="11" rx="2.5" fill="currentColor" opacity="0.85" />
    </svg>
  );
}

/**
 * Authenticated Figma App Shell (`13:8` 236px sidebar + `72px` topbar + `1204px` content canvas).
 * Preserves existing P22 deep-linked route navigation and all `data-testid` selectors.
 */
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
    assets,
    taskPacks,
    browserOffline,
    offlinePendingCount
  } = useStudio();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const routeParams = useParams({ strict: false }) as { projectId?: string };

  const searchWrapRef = useRef<HTMLDivElement>(null);
  const accountWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (routeParams.projectId && routeParams.projectId !== selectedProjectId) {
      setSelectedProjectId(routeParams.projectId);
    }
  }, [routeParams.projectId, selectedProjectId, setSelectedProjectId]);

  useEffect(() => {
    const handlePointerDown = (ev: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(ev.target as Node)) {
        setSearchFocused(false);
      }
      if (accountWrapRef.current && !accountWrapRef.current.contains(ev.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setMobileNavOpen(false);
        setSearchFocused(false);
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const projectIdForNav = routeParams.projectId ?? selectedProjectId;
  const isAdminOrOwner = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';
  const workerReady = Boolean(nodeInfo?.capabilities.vision_worker_connected);
  const breadcrumb = resolveBreadcrumb(pathname);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const matches: Array<{ id: string; label: string; category: string; to: string }> = [];

    for (const p of projects) {
      if (p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)) {
        matches.push({
          id: `prj-${p.id}`,
          label: p.name,
          category: 'Project',
          to: `/projects/${p.id}`
        });
      }
    }
    if (projectIdForNav) {
      for (const a of assets.slice(0, 50)) {
        if (a.original_filename.toLowerCase().includes(q) || a.id.toLowerCase().includes(q)) {
          matches.push({
            id: `ast-${a.id}`,
            label: a.original_filename,
            category: 'Asset',
            to: `/projects/${projectIdForNav}/media/${a.id}`
          });
        }
      }
      for (const tp of taskPacks) {
        if (tp.display_name.toLowerCase().includes(q) || tp.domain.toLowerCase().includes(q)) {
          matches.push({
            id: `tp-${tp.id}`,
            label: tp.display_name,
            category: 'Task Pack',
            to: `/projects/${projectIdForNav}/task-packs`
          });
        }
      }
    }
    return matches.slice(0, 8);
  }, [assets, projectIdForNav, projects, searchQuery, taskPacks]);

  const nodeTone = healthError
    ? 'danger'
    : readyState?.status === 'ready'
      ? workerReady
        ? 'success'
        : 'warning'
      : 'neutral';

  const nodeDotClass = healthError
    ? 'danger'
    : readyState?.status === 'ready' && workerReady
      ? ''
      : 'warn';

  const nodeLabel = healthError
    ? 'LOCAL NODE OFFLINE'
    : readyState?.status === 'ready'
      ? workerReady
        ? 'LOCAL NODE ONLINE'
        : 'NODE READY · WORKER IDLE'
      : 'NODE CHECKING';

  return (
    <div className="cip-app-shell">
      <button
        type="button"
        className={`cip-sidebar-backdrop ${mobileNavOpen ? 'open' : ''}`}
        onClick={() => setMobileNavOpen(false)}
        aria-label="Close navigation menu"
      />

      <aside
        aria-label="Primary Studio Navigation"
        className={`cip-sidebar ${mobileNavOpen ? 'open' : ''}`}
      >
        <div className="cip-sidebar-top">
          <BrandLockup size={34} />

          <div className="cip-sidebar-ws-eyebrow">
            {selectedWorkspace ? selectedWorkspace.name : 'Active Workspace'}
          </div>

          <div className="cip-ws-switcher">
            <select
              aria-label="Active workspace"
              data-testid="topbar-workspace-select"
              className="cip-ws-select"
              value={selectedWorkspaceId ?? ''}
              onChange={(e) => setSelectedWorkspaceId(e.target.value || null)}
              disabled={workspaces.length === 0}
            >
              {workspaces.length === 0 ? (
                <option value="">No workspace</option>
              ) : (
                workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name} ({ws.role})
                  </option>
                ))
              )}
            </select>
            <span className="cip-ws-chevron" aria-hidden="true">
              ⌄
            </span>
          </div>

          {user && (
            <nav className="cip-nav-groups" aria-label="Workspace Navigation">
              <div className="cip-nav-group">
                <div className="cip-nav-group-label">WORKSPACE</div>
                <Link
                  to="/"
                  className="cip-nav-link"
                  activeProps={{ 'data-status': 'active' }}
                  activeOptions={{ exact: true }}
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-overview"
                >
                  <span className="cip-nav-dot-icon">
                    <NavIcon kind="grid" />
                  </span>
                  <span>Overview</span>
                </Link>
                <Link
                  to="/projects"
                  className="cip-nav-link"
                  activeProps={{ 'data-status': 'active' }}
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-projects"
                >
                  <span className="cip-nav-dot-icon">
                    <NavIcon kind="circle" />
                  </span>
                  <span>Projects</span>
                </Link>
              </div>

              <div className="cip-nav-group">
                <Link
                  to="/capture"
                  className="cip-nav-link"
                  activeProps={{ 'data-status': 'active' }}
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-capture"
                >
                  <span className="cip-nav-dot-icon">
                    <NavIcon kind="camera" />
                  </span>
                  <span>Capture</span>
                </Link>
                <Link
                  to="/devices"
                  className="cip-nav-link"
                  activeProps={{ 'data-status': 'active' }}
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-devices"
                >
                  <span className="cip-nav-dot-icon">
                    <NavIcon kind="circle" />
                  </span>
                  <span>Devices</span>
                </Link>
                {projectIdForNav && (
                  <Link
                    to="/projects/$projectId/media"
                    params={{ projectId: projectIdForNav }}
                    className="cip-nav-link"
                    activeProps={{ 'data-status': 'active' }}
                    onClick={() => setMobileNavOpen(false)}
                    data-testid="nav-media"
                  >
                    <span className="cip-nav-dot-icon">
                      <NavIcon kind="grid" />
                    </span>
                    <span>Media library</span>
                  </Link>
                )}
              </div>

              {projectIdForNav && (
                <>
                  <div className="cip-nav-group">
                    <div className="cip-nav-group-label">INTELLIGENCE</div>
                    <Link
                      to="/projects/$projectId/analyze"
                      params={{ projectId: projectIdForNav }}
                      className="cip-nav-link"
                      activeProps={{ 'data-status': 'active' }}
                      onClick={() => setMobileNavOpen(false)}
                      data-testid="nav-analyze"
                    >
                      <span className="cip-nav-dot-icon">
                        <NavIcon kind="bars" />
                      </span>
                      <span>Inspections</span>
                    </Link>
                    <div className="cip-nav-sublinks">
                      <Link
                        to="/projects/$projectId/task-packs"
                        params={{ projectId: projectIdForNav }}
                        className="cip-nav-sublink"
                        activeProps={{ 'data-status': 'active' }}
                        onClick={() => setMobileNavOpen(false)}
                        data-testid="nav-task-packs"
                      >
                        Task Packs
                      </Link>
                      <Link
                        to="/projects/$projectId/calibrate"
                        params={{ projectId: projectIdForNav }}
                        className="cip-nav-sublink"
                        activeProps={{ 'data-status': 'active' }}
                        onClick={() => setMobileNavOpen(false)}
                        data-testid="nav-calibrate"
                      >
                        Calibration
                      </Link>
                    </div>
                    <Link
                      to="/projects/$projectId/review"
                      params={{ projectId: projectIdForNav }}
                      className="cip-nav-link"
                      activeProps={{ 'data-status': 'active' }}
                      onClick={() => setMobileNavOpen(false)}
                      data-testid="nav-review"
                    >
                      <span className="cip-nav-dot-icon">
                        <NavIcon kind="circle" />
                      </span>
                      <span>Review &amp; Exports</span>
                    </Link>
                  </div>

                  <div className="cip-nav-group">
                    <div className="cip-nav-group-label">DATA &amp; MODELS</div>
                    <Link
                      to="/projects/$projectId/datasets"
                      params={{ projectId: projectIdForNav }}
                      className="cip-nav-link"
                      activeProps={{ 'data-status': 'active' }}
                      onClick={() => setMobileNavOpen(false)}
                      data-testid="nav-datasets"
                    >
                      <span className="cip-nav-dot-icon">
                        <NavIcon kind="grid" />
                      </span>
                      <span>Datasets</span>
                    </Link>
                    <div className="cip-nav-sublinks">
                      <Link
                        to="/projects/$projectId/annotate"
                        params={{ projectId: projectIdForNav }}
                        className="cip-nav-sublink"
                        activeProps={{ 'data-status': 'active' }}
                        onClick={() => setMobileNavOpen(false)}
                        data-testid="nav-annotate"
                      >
                        Annotation studio
                      </Link>
                    </div>
                    <Link
                      to="/projects/$projectId/models"
                      params={{ projectId: projectIdForNav }}
                      className="cip-nav-link"
                      activeProps={{ 'data-status': 'active' }}
                      onClick={() => setMobileNavOpen(false)}
                      data-testid="nav-models"
                    >
                      <span className="cip-nav-dot-icon">
                        <NavIcon kind="bars" />
                      </span>
                      <span>Models</span>
                    </Link>
                    <div className="cip-nav-sublinks">
                      <Link
                        to="/projects/$projectId/training"
                        params={{ projectId: projectIdForNav }}
                        className="cip-nav-sublink"
                        activeProps={{ 'data-status': 'active' }}
                        onClick={() => setMobileNavOpen(false)}
                        data-testid="nav-training"
                      >
                        Training
                      </Link>
                      <Link
                        to="/projects/$projectId/deployments"
                        params={{ projectId: projectIdForNav }}
                        className="cip-nav-sublink"
                        activeProps={{ 'data-status': 'active' }}
                        onClick={() => setMobileNavOpen(false)}
                        data-testid="nav-deployments"
                      >
                        Deployments
                      </Link>
                    </div>
                  </div>
                </>
              )}

              <div className="cip-nav-group">
                <div className="cip-nav-group-label">MANAGE</div>
                <Link
                  to="/reports"
                  className="cip-nav-link"
                  activeProps={{ 'data-status': 'active' }}
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-reports"
                >
                  <span className="cip-nav-dot-icon">
                    <NavIcon kind="grid" />
                  </span>
                  <span>Reports</span>
                </Link>
                <Link
                  to="/settings"
                  activeOptions={{ exact: true }}
                  className="cip-nav-link"
                  activeProps={{ 'data-status': 'active' }}
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-settings"
                >
                  <span className="cip-nav-dot-icon">
                    <NavIcon kind="circle" />
                  </span>
                  <span>Settings</span>
                </Link>
                {isAdminOrOwner && (
                  <div className="cip-nav-sublinks">
                    <Link
                      to="/settings/security"
                      className="cip-nav-sublink"
                      activeProps={{ 'data-status': 'active' }}
                      onClick={() => setMobileNavOpen(false)}
                      data-testid="nav-security"
                    >
                      Security &amp; audit
                    </Link>
                    <Link
                      to="/settings/node"
                      className="cip-nav-sublink"
                      activeProps={{ 'data-status': 'active' }}
                      onClick={() => setMobileNavOpen(false)}
                      data-testid="nav-admin"
                    >
                      Local node
                    </Link>
                  </div>
                )}
              </div>
            </nav>
          )}
        </div>

        <div className="cip-sidebar-footer">
          <button
            type="button"
            className="cip-node-status-btn"
            onClick={() => void refreshHealth()}
            disabled={healthLoading}
            title="Refresh local processing node health"
          >
            <span className={`cip-node-dot ${nodeDotClass}`} aria-hidden="true" />
            <span className="cip-node-footer-label">
              {healthLoading
                ? 'NODE · CHECKING'
                : healthError
                  ? 'LOCAL NODE · OFFLINE'
                  : workerReady
                    ? 'LOCAL NODE · READY'
                    : 'LOCAL NODE · WORKER IDLE'}
            </span>
          </button>
        </div>
      </aside>

      <div className="cip-main-column">
        <header className="cip-topbar">
          <div className="cip-topbar-left">
            <Button
              variant="secondary"
              size="sm"
              className="cip-mobile-menu-btn"
              data-testid="mobile-nav-toggle"
              aria-label="Toggle navigation menu"
              aria-expanded={mobileNavOpen}
              onClick={() => setMobileNavOpen((prev) => !prev)}
            >
              Menu
            </Button>

            <nav aria-label="Breadcrumb" className="cip-breadcrumb">
              <span>{breadcrumb.section}</span>
              <span aria-hidden="true">/</span>
              <span className="cip-breadcrumb-current">{breadcrumb.title}</span>
            </nav>
          </div>

          <div className="cip-topbar-right">
            {user && projects.length > 0 && (
              <select
                aria-label="Active project"
                data-testid="topbar-project-select"
                className="cip-project-select-pill"
                value={projectIdForNav ?? ''}
                onChange={(e) => setSelectedProjectId(e.target.value || null)}
              >
                {projects.map((prj) => (
                  <option key={prj.id} value={prj.id}>
                    {prj.name}
                  </option>
                ))}
              </select>
            )}

            <div className="cip-topbar-search-box" ref={searchWrapRef}>
              <SearchInput
                aria-label="Search assets and projects"
                placeholder="Search assets, projects…"
                value={searchQuery}
                onFocus={() => setSearchFocused(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchFocused(true);
                }}
              />
              {searchFocused && searchQuery.trim().length > 0 && (
                <section className="cip-search-popover" aria-label="Search results">
                  {searchResults.length === 0 ? (
                    <div className="small muted" style={{ padding: '8px 10px' }}>
                      No matching loaded projects, assets, or Task Packs.
                    </div>
                  ) : (
                    searchResults.map((res) => (
                      <button
                        key={res.id}
                        type="button"
                        className="cip-search-result-btn"
                        onClick={() => {
                          setSearchFocused(false);
                          setSearchQuery('');
                          void navigate({ to: res.to as '/' });
                        }}
                      >
                        <span>{res.label}</span>
                        <StatusPill tone="neutral">{res.category}</StatusPill>
                      </button>
                    ))
                  )}
                </section>
              )}
            </div>

            {(browserOffline || offlinePendingCount > 0) && (
              <StatusPill tone="warning">
                {browserOffline ? 'OFFLINE' : 'SYNC PENDING'} · {offlinePendingCount}
              </StatusPill>
            )}

            <button
              type="button"
              style={{
                background: 'transparent',
                border: 'none',
                padding: 0,
                cursor: 'pointer'
              }}
              onClick={() => void refreshHealth()}
              disabled={healthLoading}
              title="Click to refresh node readiness"
            >
              <StatusPill tone={nodeTone}>{nodeLabel}</StatusPill>
            </button>

            {user && (
              <div className="cip-avatar-menu-wrap" ref={accountWrapRef}>
                <button
                  type="button"
                  className="cip-avatar-btn"
                  aria-label="Account menu"
                  aria-expanded={accountMenuOpen}
                  onClick={() => setAccountMenuOpen((prev) => !prev)}
                >
                  {getInitials(user.display_name)}
                </button>

                {accountMenuOpen && (
                  <div className="cip-avatar-popover" role="menu">
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{user.display_name}</div>
                      <div className="small muted">{user.email}</div>
                      {selectedWorkspace && (
                        <div style={{ marginTop: 6 }}>
                          <StatusPill tone="forest">{selectedWorkspace.role}</StatusPill>
                        </div>
                      )}
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        void logoutUser();
                      }}
                    >
                      Sign Out
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        </header>

        <main className="cip-content">{children}</main>
      </div>
    </div>
  );
}
