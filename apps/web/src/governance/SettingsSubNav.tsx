import { Link } from '@tanstack/react-router';

/** Shared sub-navigation strip across Settings, Sync, Notifications & Help routes. */
export function SettingsSubNav() {
  return (
    <div className="cip-card cip-card-pad-compact">
      <nav className="cip-tabs" aria-label="Workspace settings sections">
        <Link
          to="/settings"
          activeOptions={{ exact: true }}
          className="cip-tab"
          activeProps={{ className: 'cip-tab active' }}
        >
          Workspace &amp; team
        </Link>
        <Link to="/notifications" className="cip-tab" activeProps={{ className: 'cip-tab active' }}>
          Notifications
        </Link>
        <Link to="/settings/sync" className="cip-tab" activeProps={{ className: 'cip-tab active' }}>
          Offline &amp; sync
        </Link>
        <Link to="/notifications" className="cip-tab" activeProps={{ className: 'cip-tab active' }}>
          Notifications
        </Link>
        <Link to="/settings/sync" className="cip-tab" activeProps={{ className: 'cip-tab active' }}>
          Offline &amp; sync
        </Link>
        <Link
          to="/settings/security"
          className="cip-tab"
          activeProps={{ className: 'cip-tab active' }}
        >
          Security &amp; audit
        </Link>
        <Link to="/settings/node" className="cip-tab" activeProps={{ className: 'cip-tab active' }}>
          Local node operations
        </Link>
        <Link to="/help" className="cip-tab" activeProps={{ className: 'cip-tab active' }}>
          Help &amp; diagnostics
        </Link>
      </nav>
    </div>
  );
}
