import { Link, useParams } from '@tanstack/react-router';
import { type FormEvent, useMemo, useState } from 'react';
import {
  Button,
  EmptyState,
  ErrorAlert,
  Icon,
  InfoBanner,
  StatusPill,
  useNotifications
} from '../components/ui/index.js';
import { useStudio } from '../studio/StudioContext.js';
import { THEME_STORAGE_KEY, ThemeToggle, useTheme } from '../theme/ThemeContext.js';
import { PublicLayout } from './PublicLayout.js';
import {
  PUBLIC_DOCS_ARTICLES,
  PUBLIC_FEATURE_PAGES,
  PUBLIC_INDUSTRIES,
  PUBLIC_TASK_PACKS
} from './publicCatalogData.js';

export function PlatformOverviewPage() {
  return (
    <PublicLayout>
      <section className="cip-pub-section" data-testid="pub-platform-page">
        <div className="cip-pub-container">
          <div className="cip-pub-page-hero">
            <StatusPill tone="info" dot>
              3-PLANE LOCAL ARCHITECTURE
            </StatusPill>
            <h1 className="cip-pub-h1">Local-First Visual Intelligence Architecture</h1>
            <p className="cip-pub-lead">
              One cohesive architecture combining continuous real-time camera inspection (primary)
              and reproducible batch evidence pipelines (secondary) without mandatory cloud lock-in.
            </p>
            <div className="cip-pub-hero-ctas">
              <Link to="/live" className="cip-btn cip-btn-primary cip-btn-lg">
                Open Live Analysis Studio
              </Link>
              <Link to="/task-packs" className="cip-btn cip-btn-secondary cip-btn-lg">
                Inspect built-in Task Packs
              </Link>
            </div>
          </div>

          <div className="cip-pub-pillars-grid" style={{ marginTop: 28 }}>
            <div className="cip-pub-card">
              <div className="cip-eyebrow">PLANE 1 · BROWSER &amp; COMPANION PWA</div>
              <h2 className="cip-pub-card-title">React 19 + TypeScript Strict UI</h2>
              <p className="cip-pub-card-desc">
                Smooth native preview via WebRTC{' '}
                <code className="cip-inline-code">getUserMedia</code> +{' '}
                <code className="cip-inline-code">requestVideoFrameCallback</code>, bounded{' '}
                <code className="cip-inline-code">maxQueue=1</code> latest-frame transport, and
                IndexedDB offline buffering.
              </p>
            </div>
            <div className="cip-pub-card">
              <div className="cip-eyebrow">PLANE 2 · CONTROL &amp; METADATA PLANE</div>
              <h2 className="cip-pub-card-title">Fastify API + PostgreSQL 16</h2>
              <p className="cip-pub-card-desc">
                Authoritative RBAC sessions, SHA-256 quarantine state machine, durable job queue,{' '}
                <code className="cip-inline-code">runtime_resource_slots</code> mutual exclusion,
                and immutable dataset snapshots.
              </p>
            </div>
            <div className="cip-pub-card">
              <div className="cip-eyebrow">PLANE 3 · VISION &amp; TRAINING WORKER</div>
              <h2 className="cip-pub-card-title">Python OpenCV + Permissive ONNX</h2>
              <p className="cip-pub-card-desc">
                Executes sandboxed Task Pack adapters locally on Apple Silicon M5 (16 GB unified
                memory budget) with CPU fallback and explicit abstention thresholds.
              </p>
            </div>
          </div>

          <div className="cip-pub-readiness-box" style={{ marginTop: 28 }}>
            <h2 className="cip-pub-h2">Primary Live Analysis vs Secondary Batch Analysis</h2>
            <div className="cip-pub-split-2">
              <div className="cip-pub-card">
                <StatusPill tone="success" dot>
                  PRIMARY WORKFLOW
                </StatusPill>
                <h3 className="cip-pub-card-title" style={{ marginTop: 10 }}>
                  Continuous Live Analysis (<code className="cip-inline-code">/live</code>)
                </h3>
                <p className="cip-pub-card-desc">
                  Inspect live camera streams continuously, see Preview vs Inference FPS separately,
                  track instances across frames, and promote snapshots into verified project assets.
                </p>
              </div>
              <div className="cip-pub-card">
                <StatusPill tone="info" dot>
                  SECONDARY WORKFLOW
                </StatusPill>
                <h3 className="cip-pub-card-title" style={{ marginTop: 10 }}>
                  Batch &amp; Evidence Pipeline (<code className="cip-inline-code">/capture</code>,{' '}
                  <code className="cip-inline-code">/projects</code>)
                </h3>
                <p className="cip-pub-card-desc">
                  Upload stills/videos, run Pillow/ffprobe quarantine probing, calibrate lens
                  intrinsics, annotate datasets, train local models, and approve measurements.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function ProductFeaturePage() {
  const { feature } = useParams({ from: '/product/$feature' });
  const spec = PUBLIC_FEATURE_PAGES.find((f) => f.slug === feature);
  if (!spec) return <PublicNotFoundPage />;

  return (
    <PublicLayout>
      <section className="cip-pub-section" data-testid={`pub-feature-${spec.slug}`}>
        <div className="cip-pub-container">
          <div className="cip-pub-breadcrumb">
            <Link to="/landing">Home</Link> / <Link to="/platform">Platform</Link> /{' '}
            <span>{spec.title}</span>
          </div>

          <div className="cip-pub-page-hero">
            <StatusPill tone="forest">{spec.eyebrow}</StatusPill>
            <h1 className="cip-pub-h1">{spec.title}</h1>
            <p className="cip-pub-lead">{spec.subtitle}</p>
          </div>

          <div className="cip-pub-split-2" style={{ marginTop: 28 }}>
            <div className="cip-pub-card">
              <h2 className="cip-pub-card-title">Architecture Design</h2>
              <ul className="cip-pub-list">
                {spec.architectureHighlights.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
            <div className="cip-pub-card">
              <h2 className="cip-pub-card-title">Operational Guarantees &amp; Boundaries</h2>
              <ul className="cip-pub-list">
                {spec.operationalGuarantees.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          </div>

          <div className="cip-pub-hero-ctas" style={{ marginTop: 24 }}>
            <Link
              to={spec.relatedTo}
              params={spec.relatedSlug ? { slug: spec.relatedSlug } : undefined}
              className="cip-btn cip-btn-primary cip-btn-md"
            >
              {spec.relatedLabel}
            </Link>
            <Link to="/task-packs" className="cip-btn cip-btn-secondary cip-btn-md">
              Browse compatible Task Packs
            </Link>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function IndustriesDirectoryPage() {
  const [filter, setFilter] = useState<
    'all' | 'flagship' | 'exploratory' | 'research' | 'deferred'
  >('all');

  const visible = useMemo(() => {
    if (filter === 'all') return PUBLIC_INDUSTRIES;
    return PUBLIC_INDUSTRIES.filter((ind) => {
      if (filter === 'flagship') return ind.readinessLabel === 'Flagship Pack';
      if (filter === 'exploratory') return ind.readinessLabel === 'Exploratory';
      if (filter === 'research') {
        return (
          ind.readinessLabel === 'Research Only' ||
          ind.readinessLabel === 'Non-Clinical Research Only'
        );
      }
      return ind.readinessLabel === 'Deferred';
    });
  }, [filter]);

  return (
    <PublicLayout>
      <section className="cip-pub-section" data-testid="pub-industries-page">
        <div className="cip-pub-container">
          <div className="cip-pub-page-hero">
            <StatusPill tone="info" dot>
              MULTI-DOMAIN TASK PACK PLATFORM
            </StatusPill>
            <h1 className="cip-pub-h1">Industry Applications &amp; Honest Readiness</h1>
            <p className="cip-pub-lead">
              Different inspection problems require domain-validated Task Packs, calibration setups,
              and operating limits. Explore current baseline readiness honestly.
            </p>
          </div>

          <fieldset
            className="cip-pub-filter-row"
            style={{ border: 'none', padding: 0, margin: '14px 0 0 0' }}
            aria-label="Filter by readiness"
          >
            {(
              [
                ['all', 'All Domains'],
                ['flagship', 'Flagship Pack'],
                ['exploratory', 'Exploratory'],
                ['research', 'Research / Non-Clinical'],
                ['deferred', 'Deferred']
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`cip-chip-btn ${filter === key ? 'active' : ''}`}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </fieldset>

          <div className="cip-pub-pillars-grid" style={{ marginTop: 20 }}>
            {visible.map((ind) => (
              <Link
                key={ind.slug}
                to="/industries/$slug"
                params={{ slug: ind.slug }}
                className="cip-pub-pillar-card"
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                  <h2 className="cip-pub-card-title">{ind.name}</h2>
                  <StatusPill tone={ind.readinessTone}>{ind.readinessLabel}</StatusPill>
                </div>
                <p className="cip-pub-card-desc">{ind.summary}</p>
                <span className="cip-pub-card-link">Inspect workflow &amp; limits →</span>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function IndustryDetailPage() {
  const { slug } = useParams({ from: '/industries/$slug' });
  const industry = PUBLIC_INDUSTRIES.find((item) => item.slug === slug);
  if (!industry) return <PublicNotFoundPage />;

  const packs = PUBLIC_TASK_PACKS.filter((p) => industry.recommendedPackIds.includes(p.id));

  return (
    <PublicLayout>
      <section className="cip-pub-section" data-testid={`pub-industry-${industry.slug}`}>
        <div className="cip-pub-container">
          <div className="cip-pub-breadcrumb">
            <Link to="/landing">Home</Link> / <Link to="/industries">Industries</Link> /{' '}
            <span>{industry.name}</span>
          </div>

          <div className="cip-pub-page-hero">
            <StatusPill tone={industry.readinessTone} dot>
              {industry.readinessLabel}
            </StatusPill>
            <h1 className="cip-pub-h1">{industry.name}</h1>
            <p className="cip-pub-lead">{industry.headline}</p>
          </div>

          {industry.warningBanner && (
            <div style={{ marginTop: 20 }} data-testid="non-clinical-warning">
              <InfoBanner tone="warning" title="Strict Governance Exclusion">
                {industry.warningBanner}
              </InfoBanner>
            </div>
          )}

          <div className="cip-pub-split-2" style={{ marginTop: 24 }}>
            <div className="cip-pub-card">
              <h2 className="cip-pub-card-title">Typical Local Workflow</h2>
              <ol className="cip-pub-list">
                {industry.workflowSummary.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>

            <div className="cip-pub-card">
              <h2 className="cip-pub-card-title">Calibration &amp; Scientific Limitations</h2>
              <p className="cip-pub-card-desc" style={{ marginBottom: 12 }}>
                <strong>Calibration guidance:</strong> {industry.calibrationNotes}
              </p>
              <ul className="cip-pub-list">
                {industry.limitations.map((lim) => (
                  <li key={lim}>{lim}</li>
                ))}
              </ul>
            </div>
          </div>

          <h2 className="cip-pub-h2" style={{ marginTop: 32 }}>
            Applicable Built-In Task Packs
          </h2>
          <div className="cip-pub-pillars-grid" style={{ marginTop: 16 }}>
            {packs.map((pack) => (
              <Link
                key={pack.id}
                to="/task-packs/$packId"
                params={{ packId: pack.id }}
                className="cip-pub-pillar-card"
              >
                <div className="mono small muted">
                  {pack.id}@{pack.version}
                </div>
                <h3 className="cip-pub-card-title">{pack.displayName}</h3>
                <p className="cip-pub-card-desc">{pack.description}</p>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function PublicTaskPacksPage() {
  const [query, setQuery] = useState('');
  const [domain, setDomain] = useState('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return PUBLIC_TASK_PACKS.filter((p) => {
      if (domain !== 'all' && p.domain !== domain) return false;
      if (!q) return true;
      return (
        p.id.toLowerCase().includes(q) ||
        p.displayName.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.adapter.toLowerCase().includes(q) ||
        p.domain.toLowerCase().includes(q)
      );
    });
  }, [query, domain]);

  return (
    <PublicLayout>
      <section className="cip-pub-section" data-testid="pub-task-packs-page">
        <div className="cip-pub-container">
          <div className="cip-pub-page-hero">
            <StatusPill tone="success" dot>
              BUILTIN MIT / APACHE-2.0 REGISTRY
            </StatusPill>
            <h1 className="cip-pub-h1">Task Pack Catalogue</h1>
            <p className="cip-pub-lead">
              Inspect every built-in Task Pack manifest currently shipped in{' '}
              <code className="cip-inline-code">task-packs/</code>, its parameter schema, licence
              notices, and non-goals.
            </p>
          </div>

          <div className="cip-pub-toolbar">
            <input
              type="search"
              className="cip-input"
              placeholder="Filter Task Packs by ID, adapter, or domain..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search Task Packs"
            />
            <fieldset
              className="cip-pub-filter-row"
              style={{ border: 'none', padding: 0, margin: 0 }}
              aria-label="Filter by domain"
            >
              {(
                [
                  'all',
                  'materials',
                  'manufacturing',
                  'general',
                  'calibration',
                  'diagnostics'
                ] as const
              ).map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`cip-chip-btn ${domain === d ? 'active' : ''}`}
                  onClick={() => setDomain(d)}
                >
                  {d}
                </button>
              ))}
            </fieldset>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              title="No matching Task Packs"
              description={`Adjust your search term or reset domain filters to inspect all ${PUBLIC_TASK_PACKS.length} built-in packs.`}
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setQuery('');
                    setDomain('all');
                  }}
                >
                  Reset filters
                </Button>
              }
            />
          ) : (
            <div className="cip-pub-split-2" style={{ marginTop: 20 }}>
              {filtered.map((pack) => (
                <Link
                  key={pack.id}
                  to="/task-packs/$packId"
                  params={{ packId: pack.id }}
                  className="cip-pub-pack-card"
                >
                  <img
                    src={pack.coverImage}
                    alt={`${pack.displayName} cover`}
                    className="cip-pub-pack-cover"
                  />
                  <div className="cip-pub-pack-body">
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span className="mono small muted">
                        {pack.id}@{pack.version}
                      </span>
                      <StatusPill
                        tone={pack.liveReadiness === 'Batch Only' ? 'neutral' : 'success'}
                      >
                        {pack.liveReadiness}
                      </StatusPill>
                    </div>
                    <h2 className="cip-pub-card-title">{pack.displayName}</h2>
                    <p className="cip-pub-card-desc">{pack.description}</p>
                    <div className="cip-pub-pack-meta">
                      <StatusPill tone="info">{pack.licence}</StatusPill>
                      <span className="mono small muted">adapter: {pack.adapter}</span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>
    </PublicLayout>
  );
}

export function PublicTaskPackDetailPage() {
  const { packId } = useParams({ from: '/task-packs/$packId' });
  const pack = PUBLIC_TASK_PACKS.find((p) => p.id === packId);
  if (!pack) return <PublicNotFoundPage />;

  return (
    <PublicLayout>
      <section className="cip-pub-section" data-testid={`pub-task-pack-${pack.id}`}>
        <div className="cip-pub-container">
          <div className="cip-pub-breadcrumb">
            <Link to="/landing">Home</Link> / <Link to="/task-packs">Task Packs</Link> /{' '}
            <span>{pack.id}</span>
          </div>

          <div className="cip-pub-pack-detail-hero">
            <div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                <StatusPill tone="forest">{pack.domain.toUpperCase()}</StatusPill>
                <StatusPill tone="info">{pack.licence}</StatusPill>
                <StatusPill tone={pack.liveReadiness === 'Batch Only' ? 'neutral' : 'success'}>
                  {pack.liveReadiness}
                </StatusPill>
              </div>
              <h1 className="cip-pub-h1">{pack.displayName}</h1>
              <p className="cip-pub-lead">{pack.description}</p>
              <div className="mono small muted" style={{ marginTop: 12 }}>
                Manifest: <code className="cip-inline-code">task-packs/{pack.id}/pack.json</code> ·
                Adapter: <code className="cip-inline-code">{pack.adapter}</code> · Version:{' '}
                {pack.availableVersions && pack.availableVersions.length > 1
                  ? `${pack.availableVersions.join(', ')} (default ${pack.version})`
                  : pack.version}
              </div>
            </div>
            <img
              src={pack.coverImage}
              alt={`${pack.displayName} sample cover`}
              className="cip-pub-pack-detail-img"
            />
          </div>

          <div className="cip-pub-split-2" style={{ marginTop: 28 }}>
            <div className="cip-pub-card">
              <h2 className="cip-pub-card-title">Intended Use</h2>
              <ul className="cip-pub-list">
                {pack.intendedUse.map((u) => (
                  <li key={u}>{u}</li>
                ))}
              </ul>
              <h3 className="cip-pub-card-title" style={{ marginTop: 16 }}>
                Explicit Non-Goals
              </h3>
              <ul className="cip-pub-list">
                {pack.nonGoals.map((ng) => (
                  <li key={ng}>{ng}</li>
                ))}
              </ul>
            </div>

            <div className="cip-pub-card">
              <h2 className="cip-pub-card-title">Calibration &amp; Limitations</h2>
              <p className="cip-pub-card-desc" style={{ marginBottom: 12 }}>
                <strong>Calibration requirement:</strong> {pack.calibrationRequirement}
              </p>
              <ul className="cip-pub-list">
                {pack.limitations.map((lim) => (
                  <li key={lim}>{lim}</li>
                ))}
              </ul>
              <p className="small muted" style={{ marginTop: 14 }}>
                Third-party notices: {pack.thirdPartyNotices.join(' · ')}
              </p>
            </div>
          </div>

          <div className="cip-pub-card" style={{ marginTop: 24 }}>
            <h2 className="cip-pub-card-title">Declared Parameter Schema</h2>
            <div className="cip-pub-table-wrap">
              <table className="cip-table">
                <thead>
                  <tr>
                    <th>Parameter</th>
                    <th>Type</th>
                    <th>Allowed Range / Constraint</th>
                  </tr>
                </thead>
                <tbody>
                  {pack.parameters.map((param) => (
                    <tr key={param.name}>
                      <td className="mono">{param.name}</td>
                      <td>{param.type}</td>
                      <td>{param.constraints}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function DocsHomePage() {
  const [search, setSearch] = useState('');
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return PUBLIC_DOCS_ARTICLES;
    return PUBLIC_DOCS_ARTICLES.filter(
      (doc) =>
        doc.title.toLowerCase().includes(q) ||
        doc.summary.toLowerCase().includes(q) ||
        doc.category.toLowerCase().includes(q)
    );
  }, [search]);

  return (
    <PublicLayout>
      <section className="cip-pub-section" data-testid="pub-docs-page">
        <div className="cip-pub-container">
          <div className="cip-pub-page-hero">
            <StatusPill tone="info" dot>
              LOCAL OPERATOR GUIDES
            </StatusPill>
            <h1 className="cip-pub-h1">Documentation &amp; Runbooks</h1>
            <p className="cip-pub-lead">
              Practical technical guides grounded directly in repository scripts, schemas, and
              verified phase architecture.
            </p>
          </div>

          <div className="cip-pub-toolbar">
            <input
              type="search"
              className="cip-input"
              placeholder="Search documentation guides..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search documentation"
            />
          </div>

          <div className="cip-pub-pillars-grid" style={{ marginTop: 20 }}>
            {filtered.map((doc) => (
              <Link
                key={doc.slug}
                to="/docs/$slug"
                params={{ slug: doc.slug }}
                className="cip-pub-pillar-card"
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <StatusPill tone="forest">{doc.category}</StatusPill>
                  <span className="small muted">{doc.updatedLabel}</span>
                </div>
                <h2 className="cip-pub-card-title">{doc.title}</h2>
                <p className="cip-pub-card-desc">{doc.summary}</p>
                <span className="cip-pub-card-link">Read guide →</span>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function DocsArticlePage() {
  const { slug } = useParams({ from: '/docs/$slug' });
  const article = PUBLIC_DOCS_ARTICLES.find((a) => a.slug === slug);
  if (!article) return <PublicNotFoundPage />;

  return (
    <PublicLayout>
      <section className="cip-pub-section" data-testid={`pub-doc-${article.slug}`}>
        <div className="cip-pub-container">
          <div className="cip-pub-breadcrumb">
            <Link to="/landing">Home</Link> / <Link to="/docs">Docs</Link> /{' '}
            <span>{article.title}</span>
          </div>

          <div className="cip-pub-docs-layout">
            <aside className="cip-pub-docs-sidebar" aria-label="Documentation topics">
              <div className="cip-eyebrow" style={{ marginBottom: 10 }}>
                GUIDES
              </div>
              {PUBLIC_DOCS_ARTICLES.map((item) => (
                <Link
                  key={item.slug}
                  to="/docs/$slug"
                  params={{ slug: item.slug }}
                  className={`cip-pub-docs-nav-item ${item.slug === article.slug ? 'active' : ''}`}
                >
                  {item.title}
                </Link>
              ))}
            </aside>

            <article className="cip-pub-card">
              <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
                <StatusPill tone="info">{article.category}</StatusPill>
                <span className="small muted">{article.updatedLabel}</span>
              </div>
              <h1 className="cip-pub-h1">{article.title}</h1>
              <p className="cip-pub-lead" style={{ marginBottom: 24 }}>
                {article.summary}
              </p>

              {article.sections.map((section) => (
                <div key={section.heading} style={{ marginBottom: 22 }}>
                  <h2 className="cip-pub-card-title" style={{ marginBottom: 8 }}>
                    {section.heading}
                  </h2>
                  {section.paragraphs.map((p) => (
                    <p key={p} className="cip-pub-card-desc" style={{ marginBottom: 8 }}>
                      {p}
                    </p>
                  ))}
                  {section.command && (
                    <pre className="cip-pub-code-block">
                      <code>{section.command}</code>
                    </pre>
                  )}
                </div>
              ))}

              <InfoBanner tone="info" title="Operational Note">
                {article.callout}
              </InfoBanner>
            </article>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function SecurityOverviewPage() {
  return (
    <PublicLayout>
      <section className="cip-pub-section" data-testid="pub-security-page">
        <div className="cip-pub-container">
          <div className="cip-pub-page-hero">
            <StatusPill tone="success" dot>
              ZERO SILENT UPLOADS
            </StatusPill>
            <h1 className="cip-pub-h1">Security, Privacy &amp; Data Ownership</h1>
            <p className="cip-pub-lead">
              Your images, videos, calibrations, and trained weights stay under your local storage
              control with strict server-side permission boundaries.
            </p>
          </div>

          <div className="cip-pub-pillars-grid" style={{ marginTop: 24 }}>
            <div className="cip-pub-card">
              <h2 className="cip-pub-card-title">Quarantine Media Gate</h2>
              <p className="cip-pub-card-desc">
                Uploaded and legacy files undergo Pillow/ffprobe validation and SHA-256 verification
                before exposure. Unverified media returns HTTP{' '}
                <code className="cip-inline-code">409 ASSET_REQUIRES_VERIFICATION</code>.
              </p>
            </div>
            <div className="cip-pub-card">
              <h2 className="cip-pub-card-title">Role &amp; Workspace Isolation</h2>
              <p className="cip-pub-card-desc">
                Owner, admin, member, and viewer capabilities are checked server-side on every API
                route; paired mobile tokens use scoped{' '}
                <code className="cip-inline-code">devtok_</code> hashes revocable immediately.
              </p>
            </div>
            <div className="cip-pub-card">
              <h2 className="cip-pub-card-title">Automated Local Scanners</h2>
              <p className="cip-pub-card-desc">
                CI &amp; local runs verify secret hygiene (
                <code className="cip-inline-code">gitleaks</code>), dependency advisories (
                <code className="cip-inline-code">osv-scanner</code>,{' '}
                <code className="cip-inline-code">pnpm audit</code>,{' '}
                <code className="cip-inline-code">pip-audit</code>), and Python static security (
                <code className="cip-inline-code">bandit</code>).
              </p>
            </div>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function LicensingPage() {
  return (
    <PublicLayout>
      <section className="cip-pub-section" data-testid="pub-licensing-page">
        <div className="cip-pub-container">
          <div className="cip-pub-page-hero">
            <StatusPill tone="success" dot>
              $0 MANDATORY BUDGET
            </StatusPill>
            <h1 className="cip-pub-h1">Open-Source Licensing &amp; Dependencies</h1>
            <p className="cip-pub-lead">
              Permissively licensed software built to run completely offline with zero paid API
              keys, cloud GPUs, or credit-card signups.
            </p>
          </div>

          <div className="cip-pub-card" style={{ marginTop: 24 }}>
            <h2 className="cip-pub-card-title">Core Stack &amp; Licence Compatibility</h2>
            <div className="cip-pub-table-wrap" style={{ marginTop: 12 }}>
              <table className="cip-table">
                <thead>
                  <tr>
                    <th>Component</th>
                    <th>Technology</th>
                    <th>Licence</th>
                    <th>Mandatory Cost</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Core Platform &amp; Task Packs</td>
                    <td>Camera Intelligence Platform</td>
                    <td>MIT</td>
                    <td>$0 (Local)</td>
                  </tr>
                  <tr>
                    <td>Web Application Shell</td>
                    <td>React 19, Vite, TanStack Router</td>
                    <td>MIT</td>
                    <td>$0 (Local)</td>
                  </tr>
                  <tr>
                    <td>API &amp; Schema Control Plane</td>
                    <td>Fastify, TypeBox, PostgreSQL</td>
                    <td>MIT / PostgreSQL</td>
                    <td>$0 (Local)</td>
                  </tr>
                  <tr>
                    <td>Vision Worker &amp; Numerical Core</td>
                    <td>OpenCV, NumPy, scikit-learn, ONNX Runtime</td>
                    <td>Apache-2.0 / BSD-3-Clause / MIT</td>
                    <td>$0 (Local)</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function AboutPage() {
  return (
    <PublicLayout>
      <section className="cip-pub-section" data-testid="pub-about-page">
        <div className="cip-pub-container">
          <div className="cip-pub-page-hero">
            <StatusPill tone="forest">SCIENTIFIC INTEGRITY</StatusPill>
            <h1 className="cip-pub-h1">Evidence Over Black-Box Claims</h1>
            <p className="cip-pub-lead">
              Built for teams who require physical traceability from camera optics and pixel counts
              through human verification and immutable audit records.
            </p>
          </div>

          <div className="cip-pub-split-2" style={{ marginTop: 24 }}>
            <div className="cip-pub-card">
              <h2 className="cip-pub-card-title">Epistemic Labeling</h2>
              <p className="cip-pub-card-desc">
                The runtime distinguishes strictly between <strong>Observed</strong> raw pixels,{' '}
                <strong>Detected/Segmented</strong> model proposals, <strong>Measured</strong>{' '}
                calibrated quantities, and <strong>Abstained</strong> low-quality captures.
              </p>
            </div>
            <div className="cip-pub-card">
              <h2 className="cip-pub-card-title">Bounded Hardware Discipline</h2>
              <p className="cip-pub-card-desc">
                Optimized first for an Apple Silicon MacBook Air M5 (16 GB unified memory, 512 GB
                SSD) with bounded concurrency slots and automatic CPU fallback.
              </p>
            </div>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function ContactPage() {
  const { notify } = useNotifications();
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('Task Pack Compatibility');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [bundle, setBundle] = useState<string | null>(null);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !message.trim()) {
      setError('Operator name and diagnostic details are required.');
      return;
    }
    const text = [
      `Reporter: ${name.trim()}`,
      `Topic: ${topic}`,
      `Node Origin: ${typeof window !== 'undefined' ? window.location.origin : 'local'}`,
      `Details:\n${message.trim()}`
    ].join('\n');
    setBundle(text);
    notify({
      title: 'Diagnostic summary prepared locally',
      message: 'No external message was transmitted; copy the generated bundle below.',
      severity: 'success'
    });
  }

  return (
    <PublicLayout>
      <section className="cip-pub-section" data-testid="pub-contact-page">
        <div className="cip-pub-container">
          <div className="cip-pub-page-hero">
            <StatusPill tone="info">OFFLINE DIAGNOSTIC COMPOSER</StatusPill>
            <h1 className="cip-pub-h1">Contact &amp; Local Issue Summary</h1>
            <p className="cip-pub-lead">
              Because this node operates offline without a third-party mail relay, this tool builds
              a structured diagnostics bundle for your team or repository issue tracker.
            </p>
          </div>

          <div className="cip-pub-split-2" style={{ marginTop: 24 }}>
            <form className="cip-pub-card form" onSubmit={handleSubmit}>
              <label className="cip-field">
                <span className="cip-field-label">Your Name / Operator</span>
                <input
                  className="cip-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Lab Lead"
                />
              </label>

              <label className="cip-field">
                <span className="cip-field-label">Topic</span>
                <select
                  className="cip-select"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                >
                  <option>Task Pack Compatibility</option>
                  <option>Camera Pairing &amp; TLS</option>
                  <option>Calibration &amp; Units</option>
                  <option>Security / Audit Question</option>
                </select>
              </label>

              <label className="cip-field">
                <span className="cip-field-label">Observation / Issue Details</span>
                <textarea
                  className="cip-textarea"
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Describe the hardware, camera behavior, or expected workflow..."
                />
              </label>

              {error && <ErrorAlert message={error} />}

              <Button type="submit" variant="primary" size="md">
                Generate Local Diagnostic Summary
              </Button>
            </form>

            <div className="cip-pub-card">
              <h2 className="cip-pub-card-title">Generated Bundle</h2>
              {bundle ? (
                <pre className="cip-pub-code-block" style={{ marginTop: 12 }}>
                  <code>{bundle}</code>
                </pre>
              ) : (
                <p className="cip-pub-card-desc" style={{ marginTop: 12 }}>
                  Complete the form to compose a plain-text summary without sending data over the
                  internet.
                </p>
              )}
            </div>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

const LEGAL_COPY: Record<string, { title: string; lead: string; points: string[] }> = {
  privacy: {
    title: 'Local-First Privacy Policy',
    lead: 'Zero third-party telemetry, zero ad trackers, and explicit local storage boundaries.',
    points: [
      'Captured images, videos, derivatives, calibration matrices, and labels stay strictly on your local filesystem and PostgreSQL database.',
      'Sessions use secure HTTP-only cookies scoped cleanly to your local node origin.',
      'Training reuse requires explicit workspace/project/session authorization separate from media retention.'
    ]
  },
  terms: {
    title: 'Local Node Operating Terms',
    lead: 'Responsible use rules for self-hosted visual inspection and non-clinical analysis.',
    points: [
      'Software and Task Pack baselines are provided under permissive MIT/Apache-2.0 open-source terms.',
      'Operators are responsible for verifying physical calibration targets and human review sign-off before relying on measurements.',
      'Not approved for clinical medical diagnosis, treatment, or unsupervised safety-critical decisions.'
    ]
  },
  retention: {
    title: 'Media Retention & Safe Deletion Policy',
    lead: 'Protect source evidence and provenance audit trails against accidental deletion.',
    points: [
      'Quarantined files are structurally probed and SHA-256 checksummed before promotion.',
      'Deletion checks 6 blocker classes: active jobs, provenance records, published datasets, annotations, exports, and legal holds.',
      'Purging raw media preserves immutable audit tombstones where provenance history exists.'
    ]
  },
  licences: {
    title: 'Third-Party Licence Summary',
    lead: 'Permissive dependency posture verified by automated SBOM and licence checks.',
    points: [
      'Vision runtime uses OpenCV (Apache-2.0), NumPy (BSD-3-Clause), Pillow (HPND), scikit-learn (BSD-3-Clause), and ONNX Runtime (MIT).',
      'Web and API layers use React, Fastify, TypeBox, TanStack Router, and Lucide/Geist assets under MIT / SIL OFL.',
      'AGPL-3.0 weights and closed paid SDKs are excluded from the core distribution.'
    ]
  }
};

export function LegalDocumentPage() {
  const { topic } = useParams({ from: '/legal/$topic' });
  const { mode, setMode } = useTheme();
  const { notify } = useNotifications();

  if (topic === 'preferences') {
    return (
      <PublicLayout>
        <section className="cip-pub-section" data-testid="pub-legal-preferences">
          <div className="cip-pub-container">
            <div className="cip-pub-breadcrumb">
              <Link to="/landing">Home</Link> / <span>Browser Preferences</span>
            </div>
            <div className="cip-pub-page-hero">
              <StatusPill tone="success" dot>
                NO THIRD-PARTY TRACKING COOKIES
              </StatusPill>
              <h1 className="cip-pub-h1">Privacy &amp; Browser UI Preferences</h1>
              <p className="cip-pub-lead">
                Only essential local UI settings (such as theme choice and workspace focus) are
                stored locally in your browser.
              </p>
            </div>

            <div className="cip-pub-card" style={{ marginTop: 24, maxWidth: 680 }}>
              <h2 className="cip-pub-card-title">Theme Display Preference</h2>
              <p className="cip-pub-card-desc" style={{ marginBottom: 14 }}>
                Current mode: <strong className="mono">{mode}</strong> (
                <code className="cip-inline-code">{THEME_STORAGE_KEY}</code> in localStorage).
              </p>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <ThemeToggle />
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setMode('light');
                    notify({
                      title: 'Theme preference reset',
                      message: 'Cleared custom dark/system mode back to default light.',
                      severity: 'info'
                    });
                  }}
                >
                  Reset to Default Light
                </Button>
              </div>
            </div>
          </div>
        </section>
      </PublicLayout>
    );
  }

  const doc = LEGAL_COPY[topic];
  if (!doc) return <PublicNotFoundPage />;

  return (
    <PublicLayout>
      <section className="cip-pub-section" data-testid={`pub-legal-${topic}`}>
        <div className="cip-pub-container">
          <div className="cip-pub-breadcrumb">
            <Link to="/landing">Home</Link> / <span>{doc.title}</span>
          </div>
          <div className="cip-pub-card" style={{ maxWidth: 820 }}>
            <h1 className="cip-pub-h1">{doc.title}</h1>
            <p className="cip-pub-lead" style={{ marginBottom: 20 }}>
              {doc.lead}
            </p>
            <ul className="cip-pub-list">
              {doc.points.map((pt) => (
                <li key={pt}>{pt}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function PublicStatusPage() {
  const { readyState, nodeInfo, healthError, refreshHealth } = useStudio();
  const workerConnected = Boolean(nodeInfo?.capabilities.vision_worker_connected);
  const apiReady = readyState?.status === 'ready' && !healthError;

  return (
    <PublicLayout>
      <section className="cip-pub-section" data-testid="pub-status-page">
        <div className="cip-pub-container">
          <div className="cip-pub-page-hero">
            <StatusPill tone={apiReady ? 'success' : 'warning'} dot>
              {apiReady ? 'LOCAL NODE HEALTHY' : 'LOCAL API DEGRADED / OFFLINE'}
            </StatusPill>
            <h1 className="cip-pub-h1">Local Node Health Status</h1>
            <p className="cip-pub-lead">
              Live status reported directly by{' '}
              <code className="cip-inline-code">/health/ready</code> and{' '}
              <code className="cip-inline-code">/api/v1/system/node-info</code> on this workstation.
            </p>
            <div style={{ marginTop: 14 }}>
              <Button variant="secondary" size="md" onClick={() => void refreshHealth()}>
                <Icon name="worker" size={16} />
                <span>Refresh Local Node Check</span>
              </Button>
            </div>
          </div>

          <div className="cip-pub-pillars-grid" style={{ marginTop: 24 }}>
            <div className="cip-pub-card">
              <div className="cip-eyebrow">FASTIFY CONTROL PLANE</div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
                <strong>API Daemon</strong>
                <StatusPill tone={apiReady ? 'success' : 'danger'} dot>
                  {apiReady ? 'READY' : 'OFFLINE'}
                </StatusPill>
              </div>
              <p className="small muted" style={{ marginTop: 8 }}>
                {healthError ?? 'Responding normally over local HTTP.'}
              </p>
            </div>

            <div className="cip-pub-card">
              <div className="cip-eyebrow">POSTGRESQL METADATA</div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
                <strong>Database Store</strong>
                <StatusPill tone={readyState?.status === 'ready' ? 'success' : 'warning'} dot>
                  {readyState?.status === 'ready' ? 'CONNECTED' : 'UNAVAILABLE'}
                </StatusPill>
              </div>
              <p className="small muted" style={{ marginTop: 8 }}>
                Authoritative projects, jobs, snapshots &amp; audit logs.
              </p>
            </div>

            <div className="cip-pub-card">
              <div className="cip-eyebrow">PYTHON VISION WORKER</div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
                <strong>Worker Process</strong>
                <StatusPill tone={workerConnected ? 'success' : 'warning'} dot>
                  {workerConnected ? 'CONNECTED' : 'IDLE / OFFLINE'}
                </StatusPill>
              </div>
              <p className="small muted" style={{ marginTop: 8 }}>
                Handles image quality, Task Pack inference &amp; calibration solves.
              </p>
            </div>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function PublicNotFoundPage() {
  return (
    <PublicLayout>
      <section className="cip-pub-section" data-testid="pub-404-page">
        <div className="cip-pub-container">
          <div
            className="cip-pub-card"
            style={{ maxWidth: 640, margin: '24px auto', textAlign: 'center' }}
          >
            <StatusPill tone="warning">HTTP 404 · PAGE NOT FOUND</StatusPill>
            <h1 className="cip-pub-h1" style={{ marginTop: 14 }}>
              Route not found on this local node
            </h1>
            <p className="cip-pub-muted" style={{ marginTop: 10 }}>
              The requested path is outside the Camera Intelligence route map. Navigate back to the
              platform landing page or sign in to your studio workspace.
            </p>
            <div className="cip-pub-hero-ctas" style={{ justifyContent: 'center', marginTop: 22 }}>
              <Link to="/landing" className="cip-btn cip-btn-primary cip-btn-md">
                Return to Home
              </Link>
              <Link to="/login" className="cip-btn cip-btn-secondary cip-btn-md">
                Sign in to Studio
              </Link>
            </div>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}
