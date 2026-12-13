import { Link } from '@tanstack/react-router';

/** Shared sub-navigation strip across Figma Desktop 20–22 Settings routes. */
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
      </nav>
    </div>
  );
}
