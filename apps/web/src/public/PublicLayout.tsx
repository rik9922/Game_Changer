import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { BrandLockup, Icon } from '../components/ui/index.js';
import { useStudio } from '../studio/StudioContext.js';
import { ThemeToggle } from '../theme/ThemeContext.js';

interface PublicNavItem {
  to: '/platform' | '/product/$feature' | '/industries' | '/task-packs' | '/docs' | '/licensing';
  params?: { feature: string };
  label: string;
}

const HEADER_NAV_LINKS: PublicNavItem[] = [
  { to: '/platform', label: 'Platform' },
  { to: '/product/$feature', params: { feature: 'live-analysis' }, label: 'Live Analysis' },
  { to: '/industries', label: 'Industries' },
  { to: '/task-packs', label: 'Task Packs' },
  { to: '/docs', label: 'Docs' },
  { to: '/licensing', label: 'Licensing' }
];

export function PublicHeader() {
  const { user, setupStatus } = useStudio();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const primaryHref = user ? '/live' : setupStatus?.needs_setup ? '/create-workspace' : '/login';
  const primaryLabel = user
    ? 'Open Live Studio'
    : setupStatus?.needs_setup
      ? 'Create workspace'
      : 'Open workspace';

  return (
    <header className="cip-pub-header" data-testid="public-header">
      <div className="cip-pub-header-inner">
        <Link to="/landing" className="cip-pub-brand-link" aria-label="Camera Intelligence home">
          <BrandLockup size={34} />
        </Link>

        <nav className="cip-pub-nav" aria-label="Primary navigation">
          {HEADER_NAV_LINKS.map((item) => (
            <Link key={item.label} to={item.to} params={item.params} className="cip-pub-nav-link">
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="cip-pub-header-actions">
          <ThemeToggle />
          {!user && (
            <Link to="/login" className="cip-pub-signin-link">
              Sign in
            </Link>
          )}
          <Link to={primaryHref} className="cip-btn cip-btn-primary cip-btn-md cip-pub-cta-btn">
            {primaryLabel}
          </Link>
          <button
            type="button"
            className="cip-btn cip-btn-secondary cip-btn-sm cip-pub-menu-btn"
            aria-expanded={mobileMenuOpen}
            aria-controls="public-mobile-nav-drawer"
            aria-label="Toggle public navigation menu"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
          >
            <Icon name="admin" size={16} />
            <span>Menu</span>
          </button>
        </div>
      </div>

      {mobileMenuOpen && (
        <nav
          id="public-mobile-nav-drawer"
          className="cip-pub-mobile-nav"
          aria-label="Mobile primary navigation"
          data-testid="public-mobile-nav"
        >
          <div className="cip-pub-mobile-nav-links">
            {HEADER_NAV_LINKS.map((item) => (
              <Link
                key={item.label}
                to={item.to}
                params={item.params}
                className="cip-pub-mobile-nav-link"
                onClick={() => setMobileMenuOpen(false)}
              >
                {item.label}
              </Link>
            ))}
          </div>
          <div className="cip-pub-mobile-nav-actions">
            {!user && (
              <Link
                to="/login"
                className="cip-btn cip-btn-secondary cip-btn-md"
                onClick={() => setMobileMenuOpen(false)}
              >
                Sign in
              </Link>
            )}
            <Link
              to={primaryHref}
              className="cip-btn cip-btn-primary cip-btn-md"
              onClick={() => setMobileMenuOpen(false)}
            >
              {primaryLabel}
            </Link>
          </div>
        </nav>
      )}
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="cip-pub-footer" data-testid="public-footer">
      <div className="cip-pub-footer-inner">
        <div className="cip-pub-footer-grid">
          <div className="cip-pub-footer-brand">
            <BrandLockup size={32} />
            <p className="cip-pub-footer-tagline">
              Local-first, camera-first visual intelligence. Immutable source media, declarative
              Task Packs, and traceable human-verified analysis.
            </p>
            <div className="cip-pub-footer-badges">
              <span className="cip-eyebrow">MIT OPEN SOURCE CORE · $0 LOCAL NODE</span>
            </div>
          </div>

          <div className="cip-pub-footer-col">
            <div className="cip-pub-footer-col-title">Product</div>
            <Link to="/platform">Platform architecture</Link>
            <Link to="/product/$feature" params={{ feature: 'live-analysis' }}>
              Live camera analysis
            </Link>
            <Link to="/product/$feature" params={{ feature: 'task-packs' }}>
              Versioned Task Packs
            </Link>
            <Link to="/product/$feature" params={{ feature: 'calibration' }}>
              Calibration &amp; units
            </Link>
            <Link to="/product/$feature" params={{ feature: 'evidence' }}>
              Media &amp; custody
            </Link>
            <Link to="/product/$feature" params={{ feature: 'reports' }}>
              Reviews &amp; exports
            </Link>
          </div>

          <div className="cip-pub-footer-col">
            <div className="cip-pub-footer-col-title">Domains</div>
            <Link to="/industries">All domains</Link>
            <Link to="/industries/$slug" params={{ slug: 'manufacturing' }}>
              Manufacturing &amp; QC
            </Link>
            <Link to="/industries/$slug" params={{ slug: 'agriculture' }}>
              Agriculture &amp; seed
            </Link>
            <Link to="/industries/$slug" params={{ slug: 'research' }}>
              Scientific research
            </Link>
            <Link to="/industries/$slug" params={{ slug: 'civil' }}>
              Civil inspection
            </Link>
            <Link to="/industries/$slug" params={{ slug: 'healthcare-research' }}>
              Biomedical (non-clinical)
            </Link>
          </div>

          <div className="cip-pub-footer-col">
            <div className="cip-pub-footer-col-title">Resources</div>
            <Link to="/task-packs">Task Pack catalogue</Link>
            <Link to="/docs">Documentation</Link>
            <Link to="/security">Security &amp; ownership</Link>
            <Link to="/licensing">Licensing &amp; cost</Link>
            <Link to="/about">About &amp; integrity</Link>
            <Link to="/contact">Diagnostics &amp; contact</Link>
            <Link to="/status">Local node status</Link>
          </div>

          <div className="cip-pub-footer-col">
            <div className="cip-pub-footer-col-title">Governance</div>
            <Link to="/legal/$topic" params={{ topic: 'privacy' }}>
              Privacy policy
            </Link>
            <Link to="/legal/$topic" params={{ topic: 'terms' }}>
              Operating terms
            </Link>
            <Link to="/legal/$topic" params={{ topic: 'retention' }}>
              Data retention
            </Link>
            <Link to="/legal/$topic" params={{ topic: 'licences' }}>
              Third-party licences
            </Link>
            <Link to="/legal/$topic" params={{ topic: 'preferences' }}>
              Browser preferences
            </Link>
          </div>
        </div>

        <div className="cip-pub-footer-bottom">
          <span>Camera Intelligence Platform — Local-First Visual Intelligence</span>
          <span>Apple Silicon M5 &amp; CPU Fallback · Zero Mandatory Cloud Services</span>
        </div>
      </div>
    </footer>
  );
}

export function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="cip-pub-shell">
      <PublicHeader />
      <main className="cip-pub-main-wrap">{children}</main>
      <PublicFooter />
    </div>
  );
}
