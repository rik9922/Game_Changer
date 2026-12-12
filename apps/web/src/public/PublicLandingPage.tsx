import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { BrandLockup, Button, StatusPill } from '../components/ui/index.js';
import { useStudio } from '../studio/StudioContext.js';
import { HeroSampleCanvasSvg, type LegalDocTopic, PublicInfoModal } from './PublicShared.js';

const WORKFLOW_STAGES = [
  {
    index: '01',
    title: 'Capture',
    summary: 'Camera, mobile and imported media'
  },
  {
    index: '02',
    title: 'Assess',
    summary: 'Quality checks and restoration'
  },
  {
    index: '03',
    title: 'Understand',
    summary: 'Task Packs, CV and measurement'
  },
  {
    index: '04',
    title: 'Verify',
    summary: 'Human review and provenance'
  }
];

const CAPABILITY_DOMAINS = [
  {
    tag: 'AGRICULTURE',
    description: 'Grain, seed and material inspection'
  },
  {
    tag: 'CIVIL & INDUSTRIAL',
    description: 'Surface, component and defect review'
  },
  {
    tag: 'RESEARCH',
    description: 'Particle, sample and image analysis'
  }
];

/**
 * 01 · Public Experience / Landing — Premium (Figma node 6:9).
 * Renders honest platform capabilities plus explicitly DEMO DATA-badged hero visual sample.
 */
export function PublicLandingPage() {
  const { user, setupStatus, healthError } = useStudio();
  const [modalTopic, setModalTopic] = useState<LegalDocTopic>(null);

  const primaryHref = user
    ? '/overview'
    : setupStatus?.needs_setup
      ? '/create-workspace'
      : '/login';
  const primaryLabel = user
    ? 'Open workspace'
    : setupStatus?.needs_setup
      ? 'Create workspace'
      : 'Open workspace';

  return (
    <div className="cip-landing-page">
      <header className="cip-landing-header">
        <div className="cip-landing-header-inner">
          <BrandLockup size={34} />

          <nav className="cip-landing-nav" aria-label="Landing navigation">
            <a href="#platform">Platform</a>
            <a href="#solutions">Solutions</a>
            <a href="#workflow">Workflow</a>
            <a href="#resources">Resources</a>
          </nav>

          <div className="cip-landing-header-actions">
            {!user && (
              <Link to="/login" className="cip-landing-signin-link">
                Sign in
              </Link>
            )}
            <Link to={primaryHref} className="cip-btn cip-btn-primary cip-btn-lg">
              {primaryLabel}
            </Link>
          </div>
        </div>
      </header>

      <main>
        <section id="platform" className="cip-landing-hero-band">
          <div className="cip-landing-hero-inner">
            <div className="cip-landing-hero-copy">
              <div>
                <StatusPill tone="forest">LOCAL-FIRST VISUAL INTELLIGENCE</StatusPill>
              </div>
              <h1 className="cip-landing-headline">
                See deeper.
                <br />
                Measure with confidence.
              </h1>
              <p className="cip-landing-description">
                A camera-powered inspection workspace for teams who need more than a picture.
                Capture, assess, measure and verify visual evidence — with every result connected to
                its source.
              </p>

              <div className="cip-landing-ctas">
                <Link to={primaryHref} className="cip-btn cip-btn-primary cip-btn-lg">
                  Explore the workspace
                </Link>
                <a href="#workflow" className="cip-btn cip-btn-secondary cip-btn-lg">
                  Understand the platform
                </a>
              </div>

              <div className="cip-landing-proof">
                OFFLINE-CAPABLE · ORIGINALS PRESERVED · HUMAN-VERIFIED RESULTS
              </div>
              {healthError && (
                <div style={{ marginTop: 12 }}>
                  <StatusPill tone="warning">
                    Local API node offline — start API daemon before signing in
                  </StatusPill>
                </div>
              )}
            </div>

            <div className="cip-landing-showcase" aria-label="Inspection workspace preview">
              <div className="cip-landing-showcase-top">
                <span className="cip-landing-showcase-title">Inspection workspace</span>
                <StatusPill
                  tone="info"
                  title="Illustrative sample preview; sign in for real project telemetry"
                >
                  DEMO DATA
                </StatusPill>
              </div>
              <div className="cip-landing-showcase-body">
                <div className="cip-landing-sample-well">
                  <HeroSampleCanvasSvg />
                </div>
                <div className="cip-landing-sample-panel">
                  <div className="cip-eyebrow">LIVE ANALYSIS</div>
                  <div className="cip-landing-count">1,248</div>
                  <div className="small muted">Detected objects</div>
                  <div className="cip-hairline" />
                  <div className="small muted">Mean diameter</div>
                  <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--cip-ink-900)' }}>
                    0.84 mm
                  </div>
                  <div className="small muted" style={{ marginTop: 6 }}>
                    Measurement basis
                  </div>
                  <div>
                    <StatusPill tone="success">CALIBRATED</StatusPill>
                  </div>
                  <div className="cip-eyebrow" style={{ marginTop: 8 }}>
                    SOURCE
                  </div>
                  <div className="mono" style={{ fontSize: 10, fontWeight: 500 }}>
                    CAM-04 · IMG-0182
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="cip-trust-strip" aria-label="Platform principles">
          <div className="cip-trust-strip-inner">
            <div className="cip-trust-item">
              <span className="cip-trust-index">01</span>
              <div>
                <div className="cip-trust-title">Local by design</div>
                <div className="cip-trust-desc">Run the core workflow on your own machine.</div>
              </div>
            </div>
            <div className="cip-trust-item cip-trust-divider">
              <span className="cip-trust-index">02</span>
              <div>
                <div className="cip-trust-title">Originals protected</div>
                <div className="cip-trust-desc">Source files stay immutable and traceable.</div>
              </div>
            </div>
            <div className="cip-trust-item cip-trust-divider">
              <span className="cip-trust-index">03</span>
              <div>
                <div className="cip-trust-title">Evidence over guesswork</div>
                <div className="cip-trust-desc">Show confidence, calibration and review state.</div>
              </div>
            </div>
          </div>
        </section>

        <section id="workflow" className="cip-workflow-band">
          <div className="cip-workflow-inner">
            <div className="cip-eyebrow" style={{ color: 'var(--cip-success)' }}>
              ONE CONNECTED WORKSPACE
            </div>
            <h2 className="cip-workflow-heading">From camera input to defensible evidence.</h2>
            <p className="cip-workflow-sub">
              Every step is part of one traceable chain — not a collection of disconnected tools.
            </p>

            <div className="cip-workflow-grid">
              {WORKFLOW_STAGES.map((stage, idx) => (
                <div key={stage.index} className="cip-workflow-cell">
                  <div className="cip-workflow-card">
                    <StatusPill tone="forest">{stage.index}</StatusPill>
                    <h3 className="cip-workflow-card-title">{stage.title}</h3>
                    <p className="cip-workflow-card-desc">{stage.summary}</p>
                  </div>
                  {idx < WORKFLOW_STAGES.length - 1 && (
                    <span className="cip-workflow-arrow" aria-hidden="true">
                      →
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="solutions" className="cip-capability-band">
          <div className="cip-capability-inner">
            <div className="cip-capability-copy">
              <div className="cip-eyebrow" style={{ color: 'var(--cip-brand-300)' }}>
                BUILT FOR REAL WORK
              </div>
              <h2 className="cip-capability-heading">
                A flexible instrument for
                <br />
                complex visual work.
              </h2>
              <p className="cip-capability-desc">
                Start with reliable capture and classical vision. Extend into specialist inspection,
                training and deployment as your data and validation mature.
              </p>
            </div>

            <div className="cip-capability-list">
              {CAPABILITY_DOMAINS.map((domain) => (
                <div key={domain.tag} className="cip-capability-card">
                  <StatusPill tone="dark">{domain.tag}</StatusPill>
                  <div className="cip-capability-card-text">{domain.description}</div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer id="resources" className="cip-landing-footer">
        <div className="cip-landing-footer-inner">
          <div>
            <BrandLockup size={31} />
            <p className="cip-page-subtitle" style={{ marginTop: 12 }}>
              A more rigorous way to work with visual evidence.
            </p>
          </div>
          <div className="cip-landing-footer-right">
            <div className="cip-legal-links">
              <button
                type="button"
                className="cip-text-link"
                onClick={() => setModalTopic('terms')}
              >
                Terms
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                className="cip-text-link"
                onClick={() => setModalTopic('privacy')}
              >
                Privacy
              </button>
              <span aria-hidden="true">·</span>
              <button type="button" className="cip-text-link" onClick={() => setModalTopic('help')}>
                Help
              </button>
            </div>
            <div className="cip-eyebrow">LOCAL NODE · LOCAL-FIRST VISUAL INTELLIGENCE</div>
          </div>
        </div>
      </footer>

      <PublicInfoModal topic={modalTopic} onClose={() => setModalTopic(null)} />
    </div>
  );
}
