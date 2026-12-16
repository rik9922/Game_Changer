import { Link } from '@tanstack/react-router';
import { StatusPill } from '../components/ui/index.js';
import { useStudio } from '../studio/StudioContext.js';

/** Admin Console identity banner + section navigation strip across `/admin/*` routes. */
export function AdminSubNav() {
  const { selectedWorkspace } = useStudio();

  return (
    <div className="cip-page-stack" style={{ gap: 12 }}>
      <div className="cip-admin-banner" data-testid="admin-console-banner">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <StatusPill tone="violet" dot>
            ADMINISTRATION CONSOLE
          </StatusPill>
          <span className="small">
            Scoped strictly to workspaces where your membership role is{' '}
            <strong className="mono">{selectedWorkspace?.role.toUpperCase() ?? 'ADMIN'}</strong>
          </span>
        </div>
        <Link to="/overview" className="cip-btn cip-btn-secondary cip-btn-sm">
          ← Return to Studio
        </Link>
      </div>

      <div className="cip-card cip-card-pad-compact">
        <nav className="cip-tabs" aria-label="Admin Console sections">
          <Link
            to="/admin"
            activeOptions={{ exact: true }}
            className="cip-tab"
            activeProps={{ className: 'cip-tab active' }}
          >
            Overview
          </Link>
          <Link to="/admin/live" className="cip-tab" activeProps={{ className: 'cip-tab active' }}>
            Live &amp; Workers
          </Link>
          <Link to="/admin/users" className="cip-tab" activeProps={{ className: 'cip-tab active' }}>
            Users &amp; Workspaces
          </Link>
          <Link to="/admin/jobs" className="cip-tab" activeProps={{ className: 'cip-tab active' }}>
            Jobs &amp; Devices
          </Link>
          <Link to="/admin/audit" className="cip-tab" activeProps={{ className: 'cip-tab active' }}>
            Audit &amp; Security
          </Link>
          <Link
            to="/admin/diagnostics"
            className="cip-tab"
            activeProps={{ className: 'cip-tab active' }}
          >
            Diagnostics
          </Link>
        </nav>
      </div>
    </div>
  );
}
