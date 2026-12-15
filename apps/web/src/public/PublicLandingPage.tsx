import { Link } from '@tanstack/react-router';
import { Icon, StatusPill } from '../components/ui/index.js';
import { useStudio } from '../studio/StudioContext.js';
import { useTheme } from '../theme/ThemeContext.js';
import { PublicLayout } from './PublicLayout.js';

const CAPABILITY_PILLARS = [
  {
    icon: 'live-session' as const,
    title: 'Live Camera Studio',
    description:
      'Decoupled preview and bounded worker inference with separate Preview FPS, Inference FPS, and End-to-End Latency reporting.',
    featureSlug: 'live-analysis'
  },
  {
    icon: 'task-pack' as const,
    title: 'Versioned Task Packs',
    description:
      'Declarative OpenCV and permissive MIT/Apache-2.0 workflows with JSON schemas, non-goals, and pinned manifest digests.',
    featureSlug: 'task-packs'
  },
  {
    icon: 'calibration' as const,
    title: 'Calibrated Metrology',
    description:
      'Distinguishes uncalibrated pixel areas from verified planar millimeter measurements with reprojection uncertainty.',
    featureSlug: 'calibration'
  },
  {
    icon: 'security' as const,
    title: 'Immutable Evidence',
    description:
      'Originals stay preserved behind SHA-256 quarantine probing and human approval gates before training reuse.',
    featureSlug: 'evidence'
  }
];

const WORKFLOW_STAGES = [
  {
    index: '01',
    title: 'Capture',
    summary: 'Laptop webcams, mobile LAN companion cameras, and verified file imports.'
  },
  {
    index: '02',
    title: 'Assess',
    summary: 'Quarantine SHA-256 verification, blur/exposure checks, and versioned derivatives.'
  },
  {
    index: '03',
    title: 'Understand',
    summary: 'Versioned Task Packs, classical CV/ONNX execution, and calibrated planar sizing.'
  },
  {
    index: '04',
    title: 'Verify',
    summary: 'Human inspection review, locked dataset snapshots, and exportable audit lineage.'
  }
];

const READINESS_STRIP = [
  {
    label: 'Materials · OpenCV/ONNX',
    title: 'Manufacturing & Granular QC',
    tone: 'success' as const,
    industrySlug: 'manufacturing'
  },
  {
    label: 'Seed & Crop · Exploratory',
    title: 'Agriculture Inspection',
    tone: 'info' as const,
    industrySlug: 'agriculture'
  },
  {
    label: 'Lab Imaging · Research Only',
    title: 'Scientific Research',
    tone: 'violet' as const,
    industrySlug: 'research'
  },
  {
    label: 'Biomedical · Non-Clinical',
    title: 'Research Governance Only',
    tone: 'warning' as const,
    industrySlug: 'healthcare-research'
  },
  {
    label: 'Civil / Structural · Deferred',
    title: 'Evidence Archival Only',
    tone: 'neutral' as const,
    industrySlug: 'civil'
  }
];

/**
 * PUB-01: Main Public Landing Page (`/` unauthenticated & `/landing`).
 * Faithfully implements Redesign v2 dual-theme visual language and honest product boundaries.
 */
export function PublicLandingPage() {
  const { user, setupStatus, healthError } = useStudio();
  const { resolvedTheme } = useTheme();

  const primaryHref = user ? '/live' : setupStatus?.needs_setup ? '/create-workspace' : '/login';
  const primaryLabel = user
    ? 'Launch Live Analysis'
    : setupStatus?.needs_setup
      ? 'Create local workspace'
      : 'Open Live Studio';

  const heroDesktop =
    resolvedTheme === 'dark'
      ? '/assets/hero/HERO-LENS-DARK-DESKTOP.jpg'
      : '/assets/hero/HERO-LENS-LIGHT-DESKTOP.jpg';
  const heroMobile =
    resolvedTheme === 'dark'
      ? '/assets/hero/HERO-LENS-DARK-MOBILE.jpg'
      : '/assets/hero/HERO-LENS-LIGHT-MOBILE.jpg';

  return (
    <PublicLayout>
      <section className="cip-pub-section cip-pub-hero-wrap" data-testid="landing-hero">
        <div className="cip-pub-container">
          <div className="cip-pub-hero-stage">
            <picture className="cip-pub-hero-picture">
              <source media="(max-width: 767px)" srcSet={heroMobile} />
              <img
                src={heroDesktop}
                alt="Precision optical lens and dark camera calibration atmosphere"
                className="cip-pub-hero-img"
              />
            </picture>
            <div className="cip-pub-hero-scrim" aria-hidden="true" />

            <div className="cip-pub-hero-grid">
              <div className="cip-pub-hero-glass">
                <div className="cip-pub-hero-badges">
                  <StatusPill tone="success" dot>
                    Local-First Visual Intelligence · Zero Cloud Lock-In
                  </StatusPill>
                </div>

                <h1 className="cip-pub-hero-h1">
                  Continuous Live Camera Intelligence &amp; Traceable Analysis
                </h1>

                <p className="cip-pub-hero-sub">
                  Connect laptop or paired mobile cameras over your local network, execute versioned
                  Task Packs with bounded queues, and convert detections into calibrated,
                  human-reviewed evidence.
                </p>

                <div className="cip-pub-hero-ctas">
                  <Link to={primaryHref} className="cip-btn cip-btn-primary cip-btn-lg">
                    {primaryLabel}
                  </Link>
                  <Link to="/platform" className="cip-btn cip-btn-secondary cip-btn-lg">
                    Explore architecture
                  </Link>
                  <StatusPill tone="info">Apple Silicon &amp; CPU Fallback</StatusPill>
                </div>

                <div className="cip-pub-proof-line">
                  OFFLINE-CAPABLE · ORIGINALS PRESERVED · MIT OPEN SOURCE CORE
                </div>

                {healthError && (
                  <div style={{ marginTop: 12 }}>
                    <StatusPill tone="warning" dot>
                      Local API node offline — public docs &amp; architecture remain browseable
                    </StatusPill>
                  </div>
                )}
              </div>

              <aside className="cip-pub-hero-demo-card" aria-label="Illustrative pipeline summary">
                <div className="cip-pub-demo-head">
                  <span style={{ fontWeight: 700, fontSize: 13 }}>Illustrative Pipeline</span>
                  <StatusPill
                    tone="violet"
                    title="Illustrative flow preview — sign in to inspect live project telemetry"
                  >
                    DEMO DATA
                  </StatusPill>
                </div>
                <ol className="cip-pub-demo-steps">
                  <li>
                    <span className="mono">01</span>
                    <span>
                      Request camera explicitly (<code className="cip-inline-code">rVFC</code>{' '}
                      preview)
                    </span>
                  </li>
                  <li>
                    <span className="mono">02</span>
                    <span>
                      Bounded latest-frame worker stream (
                      <code className="cip-inline-code">maxQueue=1</code>)
                    </span>
                  </li>
                  <li>
                    <span className="mono">03</span>
                    <span>
                      Track IDs, <code className="cip-inline-code">px</code> vs verified{' '}
                      <code className="cip-inline-code">mm</code> &amp; SHA-256 hash
                    </span>
                  </li>
                </ol>
                <div className="cip-pub-demo-foot">
                  <span>Flagship Pack:</span>
                  <span className="mono">particle-inspection@0.1.0</span>
                </div>
              </aside>
            </div>
          </div>
        </div>
      </section>

      <section className="cip-pub-section" aria-label="Core capabilities">
        <div className="cip-pub-container">
          <div className="cip-pub-pillars-grid">
            {CAPABILITY_PILLARS.map((pillar) => (
              <Link
                key={pillar.featureSlug}
                to="/product/$feature"
                params={{ feature: pillar.featureSlug }}
                className="cip-pub-pillar-card"
              >
                <div className="cip-pub-pillar-top">
                  <span className="cip-pub-icon-tile">
                    <Icon name={pillar.icon} size={20} />
                  </span>
                  <h2 className="cip-pub-card-title">{pillar.title}</h2>
                </div>
                <p className="cip-pub-card-desc">{pillar.description}</p>
                <span className="cip-pub-card-link">Inspect capability →</span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="cip-pub-section" aria-label="Supported domains and readiness scope">
        <div className="cip-pub-container">
          <div className="cip-pub-readiness-box">
            <div className="cip-pub-readiness-head">
              <div>
                <div className="cip-eyebrow" style={{ color: 'var(--cip-action-primary)' }}>
                  HONEST READINESS SCOPE
                </div>
                <h2 className="cip-pub-h2">Supported Domains &amp; Domain-Specific Task Packs</h2>
                <p className="cip-pub-muted">
                  One local platform runtime — distinct validated Task Packs, operating limits, and
                  calibration protocols per domain.
                </p>
              </div>
              <Link to="/industries" className="cip-btn cip-btn-secondary cip-btn-md">
                View all domains
              </Link>
            </div>

            <div className="cip-pub-readiness-grid">
              {READINESS_STRIP.map((item) => (
                <Link
                  key={item.industrySlug}
                  to="/industries/$slug"
                  params={{ slug: item.industrySlug }}
                  className="cip-pub-readiness-chip"
                >
                  <span className="cip-pub-readiness-title">{item.title}</span>
                  <StatusPill tone={item.tone} dot>
                    {item.label}
                  </StatusPill>
                </Link>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="cip-pub-section" aria-label="Connected workflow">
        <div className="cip-pub-container">
          <div className="cip-eyebrow" style={{ color: 'var(--cip-action-primary)' }}>
            ONE CONNECTED WORKSPACE
          </div>
          <h2 className="cip-pub-h2">From camera input to defensible evidence.</h2>
          <p className="cip-pub-muted">
            Every step preserves provenance — from original capture SHA-256 to reviewed report.
          </p>

          <div className="cip-pub-workflow-grid">
            {WORKFLOW_STAGES.map((stage) => (
              <div key={stage.index} className="cip-pub-workflow-card">
                <StatusPill tone="forest">{stage.index}</StatusPill>
                <h3 className="cip-pub-card-title">{stage.title}</h3>
                <p className="cip-pub-card-desc">{stage.summary}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="cip-pub-section cip-pub-trust-band" aria-label="Local-first guarantees">
        <div className="cip-pub-container">
          <div className="cip-pub-trust-grid">
            <div>
              <div className="cip-eyebrow">01 · LOCAL BY DESIGN</div>
              <h3 className="cip-pub-trust-title">Runs on your workstation</h3>
              <p className="cip-pub-trust-desc">
                Designed for bounded 16 GB unified memory hosts with CPU fallback and zero mandatory
                cloud APIs or paid subscriptions.
              </p>
            </div>
            <div>
              <div className="cip-eyebrow">02 · ORIGINALS PROTECTED</div>
              <h3 className="cip-pub-trust-title">Immutable source custody</h3>
              <p className="cip-pub-trust-desc">
                Quarantine verification probes media structure before granting read access; enhanced
                derivatives never overwrite raw originals.
              </p>
            </div>
            <div>
              <div className="cip-eyebrow">03 · EVIDENCE OVER GUESSWORK</div>
              <h3 className="cip-pub-trust-title">Scientific honesty built in</h3>
              <p className="cip-pub-trust-desc">
                Distinguishes detected predictions from calibrated measurements and human-approved
                ground truth across every workflow.
              </p>
            </div>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}
