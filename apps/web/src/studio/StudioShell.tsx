import { Link, useNavigate, useParams, useRouterState } from '@tanstack/react-router';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  BrandLockup,
  Button,
  Icon,
  NotificationsDrawer,
  SearchInput,
  StatusPill,
  useNotifications
} from '../components/ui/index.js';
import { ThemeToggle } from '../theme/ThemeContext.js';
import { useStudio } from './StudioContext.js';

interface BreadcrumbMeta {
  section: string;
  title: string;
}

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'cip_sidebar_collapsed_v2';

function readCollapsedPref(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function resolveBreadcrumb(pathname: string): BreadcrumbMeta {
  if (pathname === '/live') {
    return { section: 'Core Intelligence', title: 'Live Analysis Studio' };
  }
  if (pathname === '/' || pathname === '/overview') {
    return { section: 'Core Intelligence', title: 'Workspace overview' };
  }
  if (pathname === '/projects') {
    return { section: 'Workspace', title: 'Projects' };
  }
  if (pathname === '/capture') {
    return { section: 'Capture & Evidence', title: 'Capture studio' };
  }
  if (pathname === '/devices') {
    return { section: 'Capture & Evidence', title: 'Device pairing' };
  }
  if (pathname === '/reports' || pathname.includes('/reports')) {
    return { section: 'Manage', title: 'Reports & export' };
  }
  if (pathname === '/notifications') {
    return { section: 'Manage', title: 'Notification centre' };
  }
  if (pathname === '/settings/sync') {
    return { section: 'Manage', title: 'Offline & sync centre' };
  }
  if (pathname === '/help') {
    return { section: 'Manage', title: 'Help & diagnostics' };
  }
  if (pathname === '/settings/security') {
    return { section: 'Manage', title: 'Security, retention & audit' };
  }
  if (pathname === '/admin') {
    return { section: 'Admin Console', title: 'Overview' };
  }
  if (pathname === '/admin/live') {
    return { section: 'Admin Console', title: 'Live & workers' };
  }
  if (pathname === '/admin/users' || pathname === '/admin/workspaces') {
    return { section: 'Admin Console', title: 'Users & workspaces' };
  }
  if (pathname === '/admin/jobs' || pathname === '/admin/devices') {
    return { section: 'Admin Console', title: 'Jobs & devices' };
  }
  if (pathname === '/admin/audit' || pathname === '/admin/security') {
    return { section: 'Admin Console', title: 'Audit & security' };
  }
  if (pathname === '/admin/diagnostics') {
    return { section: 'Admin Console', title: 'Diagnostics' };
  }
  if (pathname === '/settings/node') {
    return { section: 'Manage', title: 'Local node operations' };
  }
  if (pathname === '/settings' || pathname === '/settings/team') {
    return { section: 'Manage', title: 'Workspace & team' };
  }
  if (/^\/projects\/[^/]+$/.test(pathname)) {
    return { section: 'Workspace', title: 'Project detail' };
  }
  if (/^\/projects\/[^/]+\/media\/[^/]+\/quality/.test(pathname) || pathname.includes('/quality')) {
    return { section: 'Media & Quality', title: 'Quality & restoration' };
  }
  if (/^\/projects\/[^/]+\/media\/[^/]+$/.test(pathname)) {
    return { section: 'Media & Quality', title: 'Asset detail' };
  }
  if (pathname.includes('/media')) {
    return { section: 'Capture & Evidence', title: 'Media library' };
  }
  if (pathname.includes('/task-packs')) {
    return { section: 'Intelligence', title: 'Task Pack catalogue' };
  }
  if (pathname.includes('/analyze')) {
    return { section: 'Intelligence', title: 'Inspection studio' };
  }
  if (pathname.includes('/calibrate')) {
    return { section: 'Intelligence', title: 'Calibration manager' };
  }
  if (pathname.includes('/results/')) {
    return { section: 'Intelligence', title: 'Result lineage' };
  }
  if (pathname.includes('/review')) {
    return { section: 'Intelligence', title: 'Review queue' };
  }
  if (pathname.includes('/annotate')) {
    return { section: 'Data & Models', title: 'Annotation studio' };
  }
  if (pathname.includes('/datasets')) {
    return { section: 'Data & Models', title: 'Dataset studio' };
  }
  if (pathname.includes('/training')) {
    return { section: 'Data & Models', title: 'Training experiment' };
  }
  if (pathname.includes('/deployments')) {
    return { section: 'Data & Models', title: 'Model deployment' };
  }
  if (pathname.includes('/models')) {
    return { section: 'Data & Models', title: 'Model registry' };
  }
  return { section: 'Core Intelligence', title: 'Studio' };
}

function getInitials(displayName: string | undefined): string {
  if (!displayName) return 'CI';
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
  }
  return displayName.slice(0, 2).toUpperCase();
}

/**
 * Dual-Theme Redesign v2 Responsive Application Shell (`244px` deep navy collapsible sidebar +
 * `68px` glass topbar + mobile bottom navigation).
 * Preserves all 33 deep-linked routes and every legacy `data-testid` contract.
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
  const { unreadCount } = useNotifications();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => readCollapsedPref());
  const [notificationsOpen, setNotificationsOpen] = useState(false);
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
        setNotificationsOpen(false);
      } else if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
        const input = searchWrapRef.current?.querySelector('input');
        if (input) {
          ev.preventDefault();
          input.focus();
          setSearchFocused(true);
        }
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const toggleSidebarCollapse = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, next ? '1' : '0');
        } catch {
          // ignore
        }
      }
      return next;
    });
  };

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

  const systemAlerts = useMemo(() => {
    const list: Array<{
      id: string;
      title: string;
      detail: string;
      tone: 'success' | 'warning' | 'danger' | 'info';
    }> = [];
    if (healthError) {
      list.push({
        id: 'sys-node-offline',
        title: 'Local Processing Node Offline',
        detail: 'API readiness check failed. Check Fastify API and PostgreSQL connection.',
        tone: 'danger'
      });
    } else if (!workerReady) {
      list.push({
        id: 'sys-worker-idle',
        title: 'Python Vision Worker Disconnected',
        detail:
          'Start `vision_worker` to run automated quarantine probes, analysis jobs, and training.',
        tone: 'warning'
      });
    }
    if (browserOffline || offlinePendingCount > 0) {
      list.push({
        id: 'sys-offline-sync',
        title: browserOffline ? 'Browser Offline Mode Active' : 'Pending Offline Sync Operations',
        detail: `${offlinePendingCount} local change(s) queued safely in IndexedDB outbox.`,
        tone: 'warning'
      });
    }
    return list;
  }, [browserOffline, healthError, offlinePendingCount, workerReady]);

  const totalAlertCount = unreadCount + systemAlerts.length;

  return (
    <div className={`cip-app-shell ${sidebarCollapsed ? 'collapsed' : ''}`}>
      <button
        type="button"
        className={`cip-sidebar-backdrop ${mobileNavOpen ? 'open' : ''}`}
        onClick={() => setMobileNavOpen(false)}
        aria-label="Close navigation menu"
      />

      <aside
        id="main-studio-nav"
        aria-label="Primary Studio Navigation"
        className={`cip-sidebar ${mobileNavOpen ? 'open' : ''} ${sidebarCollapsed ? 'collapsed' : ''}`}
      >
        <div className="cip-sidebar-top">
          <div className="cip-sidebar-brand-row">
            <BrandLockup size={32} variant="nav" compact={sidebarCollapsed} subtitle="LOCAL NODE" />
            <button
              type="button"
              className="cip-sidebar-collapse-btn"
              data-testid="sidebar-collapse-toggle"
              aria-label={sidebarCollapsed ? 'Expand navigation rail' : 'Collapse navigation rail'}
              aria-expanded={!sidebarCollapsed}
              aria-controls="main-studio-nav"
              onClick={toggleSidebarCollapse}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {sidebarCollapsed ? '›' : '‹'}
            </button>
          </div>

          {!sidebarCollapsed && (
            <div className="cip-sidebar-ws-eyebrow">
              {selectedWorkspace ? selectedWorkspace.name : 'Active Workspace'}
            </div>
          )}

          {!sidebarCollapsed && (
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
          )}

          {user && (
            <nav className="cip-nav-groups" aria-label="Workspace Navigation">
              <div className="cip-nav-group">
                {!sidebarCollapsed && <div className="cip-nav-group-label">CORE INTELLIGENCE</div>}
                <Link
                  to="/live"
                  className="cip-nav-link"
                  activeProps={{ 'data-status': 'active' }}
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-live"
                  title="Live Analysis"
                >
                  <span className="cip-nav-dot-icon">
                    <Icon name="live-session" size={16} />
                  </span>
                  {!sidebarCollapsed && (
                    <>
                      <span>Live Analysis</span>
                      <span className="cip-nav-badge">Primary</span>
                    </>
                  )}
                </Link>
                <Link
                  to="/"
                  className="cip-nav-link"
                  activeProps={{ 'data-status': 'active' }}
                  activeOptions={{ exact: true }}
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-overview"
                  title="Overview"
                >
                  <span className="cip-nav-dot-icon">
                    <Icon name="camera" size={16} />
                  </span>
                  {!sidebarCollapsed && <span>Overview</span>}
                </Link>
                <Link
                  to="/projects"
                  className="cip-nav-link"
                  activeProps={{ 'data-status': 'active' }}
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-projects"
                  title="Projects"
                >
                  <span className="cip-nav-dot-icon">
                    <Icon name="task-pack" size={16} />
                  </span>
                  {!sidebarCollapsed && <span>Projects</span>}
                </Link>
              </div>

              <div className="cip-nav-group">
                {!sidebarCollapsed && (
                  <div className="cip-nav-group-label">CAPTURE &amp; EVIDENCE</div>
                )}
                <Link
                  to="/capture"
                  className="cip-nav-link"
                  activeProps={{ 'data-status': 'active' }}
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-capture"
                  title="Capture"
                >
                  <span className="cip-nav-dot-icon">
                    <Icon name="transfer" size={16} />
                  </span>
                  {!sidebarCollapsed && <span>Capture</span>}
                </Link>
                <Link
                  to="/devices"
                  className="cip-nav-link"
                  activeProps={{ 'data-status': 'active' }}
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-devices"
                  title="Devices"
                >
                  <span className="cip-nav-dot-icon">
                    <Icon name="device" size={16} />
                  </span>
                  {!sidebarCollapsed && <span>Devices</span>}
                </Link>
                {projectIdForNav && (
                  <Link
                    to="/projects/$projectId/media"
                    params={{ projectId: projectIdForNav }}
                    className="cip-nav-link"
                    activeProps={{ 'data-status': 'active' }}
                    onClick={() => setMobileNavOpen(false)}
                    data-testid="nav-media"
                    title="Media library"
                  >
                    <span className="cip-nav-dot-icon">
                      <Icon name="storage" size={16} />
                    </span>
                    {!sidebarCollapsed && <span>Media library</span>}
                  </Link>
                )}
              </div>

              {projectIdForNav && (
                <>
                  <div className="cip-nav-group">
                    {!sidebarCollapsed && <div className="cip-nav-group-label">INTELLIGENCE</div>}
                    <Link
                      to="/projects/$projectId/analyze"
                      params={{ projectId: projectIdForNav }}
                      className="cip-nav-link"
                      activeProps={{ 'data-status': 'active' }}
                      onClick={() => setMobileNavOpen(false)}
                      data-testid="nav-analyze"
                      title="Inspections"
                    >
                      <span className="cip-nav-dot-icon">
                        <Icon name="detection" size={16} />
                      </span>
                      {!sidebarCollapsed && <span>Inspections</span>}
                    </Link>
                    {!sidebarCollapsed && (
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
                    )}
                    <Link
                      to="/projects/$projectId/review"
                      params={{ projectId: projectIdForNav }}
                      className="cip-nav-link"
                      activeProps={{ 'data-status': 'active' }}
                      onClick={() => setMobileNavOpen(false)}
                      data-testid="nav-review"
                      title="Review & Exports"
                    >
                      <span className="cip-nav-dot-icon">
                        <Icon name="review" size={16} />
                      </span>
                      {!sidebarCollapsed && <span>Review &amp; Exports</span>}
                    </Link>
                  </div>

                  <div className="cip-nav-group">
                    {!sidebarCollapsed && (
                      <div className="cip-nav-group-label">DATA &amp; MODELS</div>
                    )}
                    <Link
                      to="/projects/$projectId/datasets"
                      params={{ projectId: projectIdForNav }}
                      className="cip-nav-link"
                      activeProps={{ 'data-status': 'active' }}
                      onClick={() => setMobileNavOpen(false)}
                      data-testid="nav-datasets"
                      title="Datasets"
                    >
                      <span className="cip-nav-dot-icon">
                        <Icon name="datasets" size={16} />
                      </span>
                      {!sidebarCollapsed && <span>Datasets</span>}
                    </Link>
                    {!sidebarCollapsed && (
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
                    )}
                    <Link
                      to="/projects/$projectId/models"
                      params={{ projectId: projectIdForNav }}
                      className="cip-nav-link"
                      activeProps={{ 'data-status': 'active' }}
                      onClick={() => setMobileNavOpen(false)}
                      data-testid="nav-models"
                      title="Models"
                    >
                      <span className="cip-nav-dot-icon">
                        <Icon name="model" size={16} />
                      </span>
                      {!sidebarCollapsed && <span>Models</span>}
                    </Link>
                    {!sidebarCollapsed && (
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
                    )}
                  </div>
                </>
              )}

              <div className="cip-nav-group">
                {!sidebarCollapsed && <div className="cip-nav-group-label">MANAGE</div>}
                <Link
                  to="/reports"
                  className="cip-nav-link"
                  activeProps={{ 'data-status': 'active' }}
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-reports"
                  title="Reports"
                >
                  <span className="cip-nav-dot-icon">
                    <Icon name="reports" size={16} />
                  </span>
                  {!sidebarCollapsed && <span>Reports</span>}
                </Link>
                <Link
                  to="/settings"
                  activeOptions={{ exact: true }}
                  className="cip-nav-link"
                  activeProps={{ 'data-status': 'active' }}
                  onClick={() => setMobileNavOpen(false)}
                  data-testid="nav-settings"
                  title="Settings"
                >
                  <span className="cip-nav-dot-icon">
                    <Icon name="admin" size={16} />
                  </span>
                  {!sidebarCollapsed && <span>Settings</span>}
                </Link>
                {!sidebarCollapsed && (
                  <div className="cip-nav-sublinks">
                    <Link
                      to="/notifications"
                      className="cip-nav-sublink"
                      activeProps={{ 'data-status': 'active' }}
                      onClick={() => setMobileNavOpen(false)}
                      data-testid="nav-notifications"
                    >
                      Notifications
                    </Link>
                    <Link
                      to="/settings/sync"
                      className="cip-nav-sublink"
                      activeProps={{ 'data-status': 'active' }}
                      onClick={() => setMobileNavOpen(false)}
                      data-testid="nav-sync"
                    >
                      Offline &amp; sync
                    </Link>
                    <Link
                      to="/help"
                      className="cip-nav-sublink"
                      activeProps={{ 'data-status': 'active' }}
                      onClick={() => setMobileNavOpen(false)}
                      data-testid="nav-help"
                    >
                      Help &amp; diagnostics
                    </Link>
                    {isAdminOrOwner && (
                      <>
                        <Link
                          to="/admin"
                          className="cip-nav-sublink"
                          activeProps={{ 'data-status': 'active' }}
                          onClick={() => setMobileNavOpen(false)}
                          data-testid="nav-admin-console"
                        >
                          Admin console
                        </Link>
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
                      </>
                    )}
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
            {!sidebarCollapsed && (
              <span className="cip-node-footer-label">
                {healthLoading
                  ? 'NODE · CHECKING'
                  : healthError
                    ? 'LOCAL NODE · OFFLINE'
                    : workerReady
                      ? 'LOCAL NODE · READY'
                      : 'LOCAL NODE · WORKER IDLE'}
              </span>
            )}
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
                aria-label="Search assets and projects (Ctrl+K)"
                placeholder="Search projects, assets… (⌘K)"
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

            <ThemeToggle />

            <button
              type="button"
              className="cip-notif-trigger-btn"
              data-testid="topbar-notifications-btn"
              aria-label={`Open notifications drawer (${totalAlertCount} alerts)`}
              onClick={() => setNotificationsOpen(true)}
              title="Notifications and node alerts"
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden="true"
              >
                <path
                  d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path d="M13.73 21a2 2 0 0 1-3.46 0" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {totalAlertCount > 0 && (
                <span className="cip-notif-count mono">{totalAlertCount}</span>
              )}
            </button>

            <button
              type="button"
              className="cip-topbar-node-btn"
              onClick={() => void refreshHealth()}
              disabled={healthLoading}
              title="Click to refresh node readiness"
            >
              <StatusPill tone={nodeTone} dot>
                {nodeLabel}
              </StatusPill>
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
                    <ThemeToggle />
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

      {user && (
        <nav
          className="cip-mobile-bottom-nav"
          aria-label="Mobile Bottom Navigation"
          data-testid="mobile-bottom-nav"
        >
          <Link
            to="/live"
            className="cip-mobile-bottom-link"
            activeProps={{ 'data-status': 'active' }}
          >
            <Icon name="live-session" size={18} />
            <span>Live</span>
          </Link>
          <Link
            to="/"
            className="cip-mobile-bottom-link"
            activeProps={{ 'data-status': 'active' }}
            activeOptions={{ exact: true }}
          >
            <Icon name="camera" size={18} />
            <span>Overview</span>
          </Link>
          <Link
            to="/capture"
            className="cip-mobile-bottom-link"
            activeProps={{ 'data-status': 'active' }}
          >
            <Icon name="transfer" size={18} />
            <span>Capture</span>
          </Link>
          <Link
            to="/projects"
            className="cip-mobile-bottom-link"
            activeProps={{ 'data-status': 'active' }}
          >
            <Icon name="task-pack" size={18} />
            <span>Projects</span>
          </Link>
          <button
            type="button"
            className="cip-mobile-bottom-link"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open full menu"
          >
            <Icon name="admin" size={18} />
            <span>More</span>
          </button>
        </nav>
      )}

      <NotificationsDrawer
        open={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        systemAlerts={systemAlerts}
      />
    </div>
  );
}
