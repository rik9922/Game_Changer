import type { ModelArtifact, TaskPackStatus, TaskPackSummary } from '@camera-intel/api-contracts';
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import {
  ApiClientError,
  listModelArtifacts,
  listTaskPacks,
  registerTaskPack,
  updateTaskPackStatus
} from '../lib/api.js';

export interface TaskPacksPanelProps {
  workspaceId: string;
  canManage: boolean;
  onPacksChanged: () => void;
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

export function TaskPacksPanel({ workspaceId, canManage, onPacksChanged }: TaskPacksPanelProps) {
  const manifestInputId = useId();
  const [packs, setPacks] = useState<TaskPackSummary[]>([]);
  const [models, setModels] = useState<ModelArtifact[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [manifestJson, setManifestJson] = useState('');
  const [submitting, setSubmitting] = useState(false);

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

  return (
    <section className="card" aria-label="Task Pack Registry">
      <div className="row-between">
        <h2>Task Pack Runtime Registry</h2>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => void loadRegistry()}
          disabled={loading}
        >
          {loading ? 'Refreshing...' : 'Refresh Registry'}
        </button>
      </div>

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {statusMessage && <p className="muted small">{statusMessage}</p>}

      {packs.length === 0 ? (
        <p className="muted small">No Task Packs registered.</p>
      ) : (
        <ul className="list" data-testid="task-packs-list">
          {packs.map((pack) => {
            const ver = pack.latest_version;
            const adapter =
              ver && typeof ver.manifest.execution === 'object' && ver.manifest.execution !== null
                ? String((ver.manifest.execution as Record<string, unknown>).adapter ?? 'unknown')
                : 'unknown';
            const packLicence =
              ver && typeof ver.licence.pack === 'string' ? ver.licence.pack : 'unspecified';
            const rawPipeline = ver?.manifest.execution_pipeline;
            const pipelineStages = Array.isArray(rawPipeline)
              ? (rawPipeline as Array<{ id?: string; kind?: string }>)
              : [];
            return (
              <li
                key={pack.id}
                className="project-item"
                style={{ flexDirection: 'column', alignItems: 'stretch' }}
              >
                <div className="row-between">
                  <div>
                    <strong>{pack.display_name}</strong>{' '}
                    <span className="muted small">
                      (<code>{pack.id}</code> · {pack.domain} · v{ver?.version ?? '?'})
                    </span>
                  </div>
                  <div className="inline-actions">
                    <span className={`badge ${pack.current_status === 'enabled' ? 'ok' : 'warn'}`}>
                      {pack.current_status}
                    </span>
                    {canManage && pack.current_status !== 'retired' && (
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => void handleToggleStatus(pack.id, pack.current_status)}
                      >
                        {pack.current_status === 'enabled' ? 'Disable' : 'Enable'}
                      </button>
                    )}
                  </div>
                </div>
                <div className="muted small">
                  adapter: <code>{adapter}</code> · licence: {packLicence}
                  {ver ? ` · sha256:${ver.manifest_sha256.slice(0, 12)}` : ''}
                </div>
                {pipelineStages.length > 0 && (
                  <div
                    className="ml-pills"
                    style={{ marginTop: '0.35rem' }}
                    data-testid="task-pack-pipeline-stages"
                  >
                    {pipelineStages.map((stg, idx) => (
                      <span key={`${pack.id}-${stg.id ?? idx}`} className="ml-pill ml-pill-info">
                        {idx + 1}. {stg.kind ?? 'stage'} ({stg.id ?? idx})
                      </span>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <h3>Registered Model &amp; Algorithm Artifacts ({models.length})</h3>
      {models.length === 0 ? (
        <p className="muted small">No model artifacts registered.</p>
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
              <span className={`badge ${m.status === 'active' ? 'ok' : 'warn'}`}>{m.status}</span>
            </li>
          ))}
        </ul>
      )}

      {canManage && (
        <form onSubmit={(e) => void handleRegisterManifest(e)} style={{ marginTop: '0.75rem' }}>
          <label htmlFor={manifestInputId} className="small">
            Register Declarative Task Pack Manifest JSON
            <textarea
              id={manifestInputId}
              rows={4}
              value={manifestJson}
              onChange={(e) => setManifestJson(e.target.value)}
              placeholder='{"manifest_version":"1","id":"custom-pack",...}'
              style={{ width: '100%', fontFamily: 'monospace' }}
            />
          </label>
          <button type="submit" disabled={submitting || !manifestJson.trim()}>
            {submitting ? 'Validating...' : 'Register Task Pack'}
          </button>
        </form>
      )}
    </section>
  );
}
