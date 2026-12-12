import type {
  ModelArtifact,
  TaskPackStatus,
  TaskPackSummary,
  TaskPackVersion
} from '@camera-intel/api-contracts';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  Button,
  Card,
  Drawer,
  EmptyState,
  ErrorAlert,
  Modal,
  SearchInput,
  SectionHeading,
  StatusPill
} from '../components/ui/index.js';
import {
  ApiClientError,
  listModelArtifacts,
  listTaskPackVersions,
  listTaskPacks,
  registerTaskPack,
  updateTaskPackStatus
} from '../lib/api.js';

export interface TaskPacksPanelProps {
  workspaceId: string;
  projectId?: string;
  canManage: boolean;
  onPacksChanged: () => void;
  registerModalOpen?: boolean;
  onCloseRegisterModal?: () => void;
}

function getErrorText(err: unknown): string {
  if (err instanceof ApiClientError) {
    return `${err.message} (${err.code})`;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Unexpected error';
}

function formatDomainLabel(domain: string): string {
  return domain
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join(' ');
}

/** 09 · App / Task Pack catalogue (Figma node 15:538). */
export function TaskPacksPanel({
  workspaceId,
  projectId,
  canManage,
  onPacksChanged,
  registerModalOpen = false,
  onCloseRegisterModal
}: TaskPacksPanelProps) {
  const manifestInputId = useId();
  const [packs, setPacks] = useState<TaskPackSummary[]>([]);
  const [models, setModels] = useState<ModelArtifact[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [selectedDomain, setSelectedDomain] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'enabled' | 'cpu'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [inspectedPack, setInspectedPack] = useState<TaskPackSummary | null>(null);
  const [inspectedVersions, setInspectedVersions] = useState<TaskPackVersion[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);

  const [manifestJson, setManifestJson] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [inlineRegisterOpen, setInlineRegisterOpen] = useState(false);

  const loadRegistry = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [packList, modelList] = await Promise.all([listTaskPacks(), listModelArtifacts()]);
      setPacks(packList);
      setModels(modelList);
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRegistry();
  }, [loadRegistry]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of packs) {
      const d = p.domain || 'general';
      counts.set(d, (counts.get(d) ?? 0) + 1);
    }
    return [
      { id: 'all', label: 'All Task Packs', count: packs.length },
      ...Array.from(counts.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([domain, count]) => ({
          id: domain,
          label: formatDomainLabel(domain),
          count
        }))
    ];
  }, [packs]);

  const filteredPacks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return packs.filter((pack) => {
      if (selectedDomain !== 'all' && (pack.domain || 'general') !== selectedDomain) {
        return false;
      }
      if (statusFilter === 'enabled' && pack.current_status !== 'enabled') {
        return false;
      }
      if (statusFilter === 'cpu') {
        const execObj = pack.latest_version?.manifest.execution as
          | Record<string, unknown>
          | undefined;
        const cpuSafe = execObj ? execObj.supports_cpu !== false : true;
        if (!cpuSafe) return false;
      }
      if (!q) return true;
      return (
        pack.display_name.toLowerCase().includes(q) ||
        pack.id.toLowerCase().includes(q) ||
        pack.domain.toLowerCase().includes(q)
      );
    });
  }, [packs, selectedDomain, statusFilter, searchQuery]);

  async function handleInspectPack(pack: TaskPackSummary) {
    setInspectedPack(pack);
    setLoadingVersions(true);
    setInspectedVersions([]);
    try {
      const vers = await listTaskPackVersions(pack.id);
      setInspectedVersions(vers);
    } catch {
      setInspectedVersions(pack.latest_version ? [pack.latest_version] : []);
    } finally {
      setLoadingVersions(false);
    }
  }

  async function handleToggleStatus(packId: string, currentStatus: TaskPackStatus) {
    if (currentStatus === 'retired') return;
    const nextStatus: TaskPackStatus = currentStatus === 'enabled' ? 'disabled' : 'enabled';
    setError(null);
    setStatusMessage(null);
    try {
      const updated = await updateTaskPackStatus(workspaceId, packId, nextStatus);
      setStatusMessage(`Task Pack ${updated.id} is now ${updated.current_status}`);
      await loadRegistry();
      onPacksChanged();
    } catch (err) {
      setError(getErrorText(err));
    }
  }

  async function handleRegisterManifest(e: FormEvent) {
    e.preventDefault();
    if (!manifestJson.trim()) return;
    setSubmitting(true);
    setError(null);
    setStatusMessage(null);
    try {
      const parsed = JSON.parse(manifestJson) as Record<string, unknown>;
      const created = await registerTaskPack(workspaceId, { manifest: parsed });
      setManifestJson('');
      setInlineRegisterOpen(false);
      onCloseRegisterModal?.();
      setStatusMessage(
        `Registered ${created.task_pack_id}@${created.version} (sha256:${created.manifest_sha256.slice(0, 12)})`
      );
      await loadRegistry();
      onPacksChanged();
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setSubmitting(false);
    }
  }

  const showRegisterModal = registerModalOpen || inlineRegisterOpen;

  return (
    <div className="cip-page-stack">
      {error && <ErrorAlert message={error} />}
      {statusMessage && <div className="alert success">{statusMessage}</div>}

      <div className="cip-taskpacks-layout">
        <Card className="cip-taskpacks-categories">
          <div className="cip-eyebrow" style={{ marginBottom: 12 }}>
            CATEGORIES
          </div>
          <nav className="cip-category-list" aria-label="Task Pack categories">
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                className={`cip-category-item ${selectedDomain === cat.id ? 'active' : ''}`.trim()}
                onClick={() => setSelectedDomain(cat.id)}
              >
                <span>{cat.label}</span>
                <span className="mono small">{String(cat.count).padStart(2, '0')}</span>
              </button>
            ))}
          </nav>
        </Card>

        <Card>
          <SectionHeading
            title="Available for this workspace"
            action={<StatusPill tone="success">{filteredPacks.length} PACKS</StatusPill>}
          />

          <div className="cip-filter-bar-inner" style={{ marginBottom: 16 }}>
            <SearchInput
              aria-label="Search Task Packs"
              placeholder="Search by task, input or domain..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <fieldset
              className="cip-filter-pills"
              aria-label="Filter Task Packs"
              style={{ border: 'none', padding: 0, margin: 0 }}
            >
              <button
                type="button"
                className={`cip-filter-pill ${statusFilter === 'all' ? 'active' : ''}`.trim()}
                onClick={() => setStatusFilter('all')}
              >
                All
              </button>
              <button
                type="button"
                className={`cip-filter-pill ${statusFilter === 'enabled' ? 'active' : ''}`.trim()}
                onClick={() => setStatusFilter('enabled')}
              >
                Compatible / Enabled
              </button>
              <button
                type="button"
                className={`cip-filter-pill ${statusFilter === 'cpu' ? 'active' : ''}`.trim()}
                onClick={() => setStatusFilter('cpu')}
              >
                CPU READY
              </button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void loadRegistry()}
                disabled={loading}
              >
                {loading ? 'Refreshing...' : 'Refresh Registry'}
              </Button>
            </fieldset>
          </div>

          {filteredPacks.length === 0 ? (
            <EmptyState
              title="No Task Packs match filters"
              description="Clear the search filter or register a declarative Task Pack manifest."
            />
          ) : (
            <ul className="cip-taskpacks-grid" data-testid="task-packs-list">
              {filteredPacks.map((pack) => {
                const ver = pack.latest_version;
                const execObj =
                  ver &&
                  typeof ver.manifest.execution === 'object' &&
                  ver.manifest.execution !== null
                    ? (ver.manifest.execution as Record<string, unknown>)
                    : null;
                const adapter = execObj ? String(execObj.adapter ?? 'classical_cv') : 'unknown';
                const packLicence =
                  ver && typeof ver.licence.pack === 'string' ? ver.licence.pack : 'unspecified';
                const rawPipeline = ver?.manifest.execution_pipeline;
                const pipelineStages = Array.isArray(rawPipeline)
                  ? (rawPipeline as Array<{ id?: string; kind?: string }>)
                  : [];

                return (
                  <li key={pack.id} className="cip-taskpack-card">
                    <div className="row-between">
                      <StatusPill tone="info">{pack.domain.toUpperCase()}</StatusPill>
                      <span className="small muted mono">v{ver?.version ?? '?'}</span>
                    </div>

                    <div>
                      <h3 style={{ margin: '8px 0 4px 0', fontSize: 16 }}>{pack.display_name}</h3>
                      <p className="small muted" style={{ margin: 0 }}>
                        <code>{pack.id}</code> · adapter: <code>{adapter}</code> · licence:{' '}
                        {packLicence}
                      </p>
                    </div>

                    {pipelineStages.length > 0 && (
                      <div className="ml-pills" data-testid="task-pack-pipeline-stages">
                        {pipelineStages.map((stg, idx) => (
                          <span
                            key={`${pack.id}-${stg.id ?? idx}`}
                            className="ml-pill ml-pill-info"
                          >
                            {idx + 1}. {stg.kind ?? 'stage'}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="row-between" style={{ marginTop: 'auto', paddingTop: 8 }}>
                      <StatusPill tone={pack.current_status === 'enabled' ? 'success' : 'warning'}>
                        {pack.current_status.toUpperCase()}
                      </StatusPill>
                      <div className="row">
                        {canManage && pack.current_status !== 'retired' && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleToggleStatus(pack.id, pack.current_status)}
                          >
                            {pack.current_status === 'enabled' ? 'Disable' : 'Enable'}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleInspectPack(pack)}
                        >
                          Inspect details →
                        </Button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <Card>
        <SectionHeading
          title={`Registered Model & Algorithm Artifacts (${models.length})`}
          action={
            canManage ? (
              <Button variant="secondary" size="sm" onClick={() => setInlineRegisterOpen(true)}>
                + Register manifest
              </Button>
            ) : undefined
          }
        />
        {models.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>
            No model artifacts registered.
          </p>
        ) : (
          <ul className="list">
            {models.map((m) => (
              <li key={m.id} className="project-item">
                <div>
                  <strong>{m.name}</strong>{' '}
                  <span className="muted small">
                    v{m.version} · {m.framework} ·{' '}
                    {typeof m.licence.spdx === 'string' ? m.licence.spdx : 'unspecified'} · sha256:
                    {m.sha256.slice(0, 12)}
                    {m.storage_key ? ' · file-backed' : ''}
                  </span>
                </div>
                <StatusPill tone={m.status === 'active' ? 'success' : 'warning'}>
                  {m.status}
                </StatusPill>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Drawer
        open={Boolean(inspectedPack)}
        onClose={() => setInspectedPack(null)}
        title={inspectedPack?.display_name ?? 'Task Pack Details'}
        subtitle={
          inspectedPack
            ? `${inspectedPack.id} · domain: ${inspectedPack.domain} · ${inspectedPack.current_status}`
            : undefined
        }
        footer={
          projectId && inspectedPack?.current_status === 'enabled' ? (
            <Link
              to="/projects/$projectId/analyze"
              params={{ projectId }}
              className="cip-btn cip-btn-primary cip-btn-md"
            >
              Open Inspection studio →
            </Link>
          ) : undefined
        }
      >
        {inspectedPack && (
          <div className="stack">
            <div className="ml-subcard">
              <strong className="small">
                Versions ({loadingVersions ? '...' : inspectedVersions.length})
              </strong>
              {inspectedVersions.map((v) => (
                <div key={v.id} className="row-between small">
                  <span>
                    v{v.version} · <code>{v.manifest_sha256.slice(0, 14)}…</code>
                  </span>
                  <span className="muted">{new Date(v.published_at).toLocaleDateString()}</span>
                </div>
              ))}
            </div>

            {inspectedPack.latest_version && (
              <div className="ml-subcard">
                <strong className="small">Manifest &amp; Schema Summary</strong>
                <pre
                  className="small mono"
                  style={{ overflowX: 'auto', margin: 0, whiteSpace: 'pre-wrap' }}
                >
                  {JSON.stringify(
                    {
                      execution: inspectedPack.latest_version.manifest.execution ?? null,
                      parameters_schema: inspectedPack.latest_version.parameters_schema,
                      licence: inspectedPack.latest_version.licence
                    },
                    null,
                    2
                  )}
                </pre>
              </div>
            )}
          </div>
        )}
      </Drawer>

      <Modal
        open={showRegisterModal}
        onClose={() => {
          setInlineRegisterOpen(false);
          onCloseRegisterModal?.();
        }}
        title="Register Declarative Task Pack Manifest"
        subtitle="Validate a schema-compliant JSON manifest without arbitrary third-party code execution."
        footer={
          <>
            <Button
              variant="secondary"
              size="md"
              onClick={() => {
                setInlineRegisterOpen(false);
                onCloseRegisterModal?.();
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="register-task-pack-form"
              variant="primary"
              size="md"
              disabled={submitting || !manifestJson.trim()}
            >
              {submitting ? 'Validating...' : 'Register Task Pack'}
            </Button>
          </>
        }
      >
        <form
          id="register-task-pack-form"
          className="form"
          onSubmit={(e) => void handleRegisterManifest(e)}
        >
          <label htmlFor={manifestInputId} className="small">
            Manifest JSON
            <textarea
              id={manifestInputId}
              rows={8}
              value={manifestJson}
              onChange={(e) => setManifestJson(e.target.value)}
              placeholder='{"manifest_version":"1","id":"custom-pack",...}'
              style={{ width: '100%', fontFamily: 'var(--cip-font-mono)' }}
            />
          </label>
        </form>
      </Modal>
    </div>
  );
}
