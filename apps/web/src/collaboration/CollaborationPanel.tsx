import type {
  AnalysisJob,
  AnalysisResult,
  AnnotationDraft,
  CollabEvent,
  OfflineSyncOperation,
  PresenceParticipant
} from '@camera-intel/api-contracts';
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  ApiClientError,
  createResultAnnotation,
  getAnalysisResult,
  getResultDraft,
  getWorkspacePresence,
  listProjectAnalysisJobs,
  syncOfflineBatch,
  upsertResultDraft
} from '../lib/api.js';
import {
  type QueuedOfflineOp,
  cacheResultSnapshot,
  enqueuePendingOp,
  getCachedResultSnapshot,
  listPendingOps,
  removePendingOp
} from './offline-store.js';

export interface CollaborationPanelProps {
  workspaceId: string;
  projectId: string;
  canEdit: boolean;
}

interface CollabResultOption {
  job: AnalysisJob;
  result: AnalysisResult;
}

interface DraftConflict {
  queueId: string;
  localContent: string;
  serverDraft: AnnotationDraft;
  message: string;
}

function makeClientOpId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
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

export function CollaborationPanel({ workspaceId, projectId, canEdit }: CollaborationPanelProps) {
  const resultSelectId = useId();
  const draftTextareaId = useId();
  const offlineNoteId = useId();

  const [manualOffline, setManualOffline] = useState(false);
  const [browserOffline, setBrowserOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const effectiveOffline = manualOffline || browserOffline;

  const [wsState, setWsState] = useState<'connected' | 'connecting' | 'disconnected'>(
    'disconnected'
  );
  const [participants, setParticipants] = useState<PresenceParticipant[]>([]);
  const [activityFeed, setActivityFeed] = useState<CollabEvent[]>([]);
  const [options, setOptions] = useState<CollabResultOption[]>([]);
  const [selectedResultId, setSelectedResultId] = useState('');

  const [draftContent, setDraftContent] = useState('');
  const [draftRevision, setDraftRevision] = useState(0);
  const [offlineNoteBody, setOfflineNoteBody] = useState('');
  const [pendingOps, setPendingOps] = useState<QueuedOfflineOp[]>([]);
  const [conflicts, setConflicts] = useState<DraftConflict[]>([]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const lastSeqRef = useRef(0);
  const selectedResultRef = useRef('');
  selectedResultRef.current = selectedResultId;

  const refreshQueue = useCallback(async () => {
    const items = await listPendingOps(workspaceId);
    setPendingOps(items);
  }, [workspaceId]);

  const loadCompletedResults = useCallback(async () => {
    if (effectiveOffline) return;
    try {
      const jobs = await listProjectAnalysisJobs(projectId);
      const succeeded = jobs.filter((job) => job.state === 'succeeded' && job.result_id);
      const loaded: CollabResultOption[] = [];
      for (const job of succeeded.slice(0, 12)) {
        if (!job.result_id) continue;
        try {
          const result = await getAnalysisResult(job.result_id);
          loaded.push({ job, result });
        } catch {
          // Ignore unreachable result rows
        }
      }
      setOptions(loaded);
      setSelectedResultId((prev) => {
        if (prev && loaded.some((opt) => opt.result.id === prev)) {
          return prev;
        }
        return loaded[0]?.result.id ?? '';
      });
    } catch (err) {
      setError(getErrorText(err));
    }
  }, [projectId, effectiveOffline]);

  const loadResultState = useCallback(
    async (resultId: string) => {
      if (!resultId) {
        setDraftContent('');
        setDraftRevision(0);
        return;
      }

      if (effectiveOffline) {
        const cached = await getCachedResultSnapshot(resultId);
        if (cached?.draft) {
          setDraftContent(cached.draft.content);
          setDraftRevision(cached.draft.revision);
        }
        return;
      }

      try {
        const draft = await getResultDraft(resultId);
        setDraftContent(draft.content);
        setDraftRevision(draft.revision);
        const match = options.find((o) => o.result.id === resultId);
        if (match) {
          await cacheResultSnapshot({
            result_id: resultId,
            workspace_id: workspaceId,
            project_id: projectId,
            result: match.result,
            draft,
            cached_at: new Date().toISOString()
          });
        }
      } catch (err) {
        const cached = await getCachedResultSnapshot(resultId);
        if (cached?.draft) {
          setDraftContent(cached.draft.content);
          setDraftRevision(cached.draft.revision);
          setStatusMessage('Showing locally cached snapshot (offline fallback).');
        } else {
          setError(getErrorText(err));
        }
      }
    },
    [effectiveOffline, options, workspaceId, projectId]
  );

  const runSyncBatch = useCallback(async () => {
    if (effectiveOffline) return;
    const queued = await listPendingOps(workspaceId);
    if (queued.length === 0) return;

    setBusy(true);
    setError(null);
    try {
      const response = await syncOfflineBatch(workspaceId, {
        operations: queued.map((q) => q.op)
      });

      let appliedCount = 0;
      let conflictCount = 0;
      let rejectedCount = 0;

      for (const item of response.results) {
        const matching = queued.find((q) => q.id === item.client_op_id);
        if (item.outcome === 'applied' || item.outcome === 'duplicate') {
          await removePendingOp(item.client_op_id);
          appliedCount += 1;
          if (
            matching?.op.op_type === 'draft.update' &&
            item.server_record &&
            matching.op.result_id === selectedResultRef.current
          ) {
            const srv = item.server_record as unknown as AnnotationDraft;
            setDraftContent(srv.content);
            setDraftRevision(srv.revision);
          }
        } else if (item.outcome === 'conflict') {
          conflictCount += 1;
          await removePendingOp(item.client_op_id);
          if (matching?.op.op_type === 'draft.update' && item.server_record) {
            const srv = item.server_record as unknown as AnnotationDraft;
            setConflicts((prev) => [
              ...prev,
              {
                queueId: item.client_op_id,
                localContent: matching.op.op_type === 'draft.update' ? matching.op.content : '',
                serverDraft: srv,
                message: item.message ?? 'Draft modified concurrently'
              }
            ]);
          } else {
            setError(item.message ?? 'Sync conflict detected');
          }
        } else if (item.outcome === 'rejected') {
          rejectedCount += 1;
          await removePendingOp(item.client_op_id);
          setError(item.message ?? 'Offline operation rejected by server');
        }
      }

      await refreshQueue();
      setStatusMessage(
        `Sync complete: ${appliedCount} applied, ${conflictCount} conflict(s), ${rejectedCount} rejected.`
      );
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setBusy(false);
    }
  }, [effectiveOffline, workspaceId, refreshQueue]);

  useEffect(() => {
    const onOnline = () => setBrowserOffline(false);
    const onOffline = () => setBrowserOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    void refreshQueue();
    void loadCompletedResults();
  }, [refreshQueue, loadCompletedResults]);

  useEffect(() => {
    if (selectedResultId) {
      void loadResultState(selectedResultId);
    }
  }, [selectedResultId, loadResultState]);

  useEffect(() => {
    if (effectiveOffline || typeof WebSocket === 'undefined') {
      setWsState('disconnected');
      return;
    }

    let closedByEffect = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;

    const connect = () => {
      if (closedByEffect) return;
      setWsState('connecting');
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/api/v1/workspaces/${encodeURIComponent(
        workspaceId
      )}/collab/ws?after_seq=${lastSeqRef.current}`;

      socket = new WebSocket(url);
      socket.onopen = () => {
        if (closedByEffect) {
          socket?.close();
          return;
        }
        setWsState('connected');
        void runSyncBatch();
        void getWorkspacePresence(workspaceId)
          .then((res) => setParticipants(res.participants))
          .catch(() => undefined);
        pingTimer = window.setInterval(() => {
          if (socket && socket.readyState === WebSocket.OPEN) {
            socket.send(
              JSON.stringify({
                type: 'presence.ping',
                active_result_id: selectedResultRef.current || null,
                status: 'online'
              })
            );
          }
        }, 15000);
      };

      socket.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as CollabEvent;
          if (!parsed || !parsed.type) return;
          if (typeof parsed.sequence === 'number' && parsed.sequence > lastSeqRef.current) {
            lastSeqRef.current = parsed.sequence;
          }

          if (
            parsed.type === 'presence.snapshot' ||
            parsed.type === 'presence.joined' ||
            parsed.type === 'presence.updated' ||
            parsed.type === 'presence.left'
          ) {
            const list = parsed.payload.participants as PresenceParticipant[] | undefined;
            if (Array.isArray(list)) {
              setParticipants(list);
            }
          }

          if (parsed.type === 'draft.updated') {
            const draft = parsed.payload.draft as AnnotationDraft | undefined;
            if (draft && draft.result_id === selectedResultRef.current) {
              setDraftContent(draft.content);
              setDraftRevision(draft.revision);
            }
          }

          if (parsed.type !== 'presence.snapshot') {
            setActivityFeed((prev) => [parsed, ...prev].slice(0, 12));
          }
        } catch {
          // Ignore malformed frame
        }
      };

      socket.onclose = () => {
        if (pingTimer !== null) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        setWsState('disconnected');
        if (!closedByEffect) {
          reconnectTimer = window.setTimeout(connect, 2000);
        }
      };
    };

    connect();

    return () => {
      closedByEffect = true;
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      if (pingTimer !== null) clearInterval(pingTimer);
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.close();
      }
    };
  }, [workspaceId, effectiveOffline, runSyncBatch]);

  async function handleSaveDraft(e: FormEvent) {
    e.preventDefault();
    if (!selectedResultId) return;
    setError(null);
    setStatusMessage(null);

    if (effectiveOffline) {
      const op: OfflineSyncOperation = {
        client_op_id: makeClientOpId('drfop'),
        op_type: 'draft.update',
        result_id: selectedResultId,
        expected_revision: draftRevision,
        content: draftContent
      };
      await enqueuePendingOp(workspaceId, op);
      await refreshQueue();
      setStatusMessage(
        `Queued offline draft update against rev ${draftRevision} (${op.client_op_id}).`
      );
      return;
    }

    setBusy(true);
    try {
      const saved = await upsertResultDraft(selectedResultId, {
        content: draftContent,
        expected_revision: draftRevision
      });
      setDraftContent(saved.content);
      setDraftRevision(saved.revision);
      setStatusMessage(`Shared draft saved (rev ${saved.revision}).`);
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleAddCollabAnnotation(e: FormEvent) {
    e.preventDefault();
    if (!selectedResultId || !offlineNoteBody.trim()) return;
    setError(null);
    setStatusMessage(null);

    const bodyText = offlineNoteBody.trim();
    if (effectiveOffline) {
      const op: OfflineSyncOperation = {
        client_op_id: makeClientOpId('annop'),
        op_type: 'annotation.create',
        result_id: selectedResultId,
        kind: 'comment',
        body: bodyText
      };
      await enqueuePendingOp(workspaceId, op);
      setOfflineNoteBody('');
      await refreshQueue();
      setStatusMessage(`Queued offline annotation (${op.client_op_id}).`);
      return;
    }

    setBusy(true);
    try {
      const created = await createResultAnnotation(selectedResultId, {
        kind: 'comment',
        body: bodyText
      });
      setOfflineNoteBody('');
      setStatusMessage(`Annotation ${created.id} posted online.`);
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleResolveKeepServer(conflict: DraftConflict) {
    setDraftContent(conflict.serverDraft.content);
    setDraftRevision(conflict.serverDraft.revision);
    setConflicts((prev) => prev.filter((c) => c.queueId !== conflict.queueId));
    setStatusMessage(
      `Conflict resolved: kept server version (rev ${conflict.serverDraft.revision}).`
    );
  }

  async function handleResolveOverwrite(conflict: DraftConflict) {
    setBusy(true);
    setError(null);
    try {
      const saved = await upsertResultDraft(conflict.serverDraft.result_id, {
        content: conflict.localContent,
        expected_revision: conflict.serverDraft.revision
      });
      setDraftContent(saved.content);
      setDraftRevision(saved.revision);
      setConflicts((prev) => prev.filter((c) => c.queueId !== conflict.queueId));
      setStatusMessage(`Conflict resolved: applied local edit as rev ${saved.revision}.`);
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  const connectionLabel = effectiveOffline
    ? 'OFFLINE (QUEUING LOCALLY)'
    : wsState === 'connected'
      ? 'CONNECTED'
      : 'RECONNECTING';

  return (
    <section
      className="cip-card cip-card-pad-default"
      aria-label="Collaboration and Offline Synchronisation"
      data-testid="collaboration-panel"
    >
      <div className="project-item">
        <h2>Collaboration &amp; Offline Sync</h2>
        <div className="inline-actions">
          <span
            className={`pill ${
              effectiveOffline
                ? 'indicator-recording'
                : wsState === 'connected'
                  ? 'indicator-live'
                  : ''
            }`}
            data-testid="collab-connection-status"
          >
            {connectionLabel}
          </span>
          <button
            type="button"
            className="cip-btn cip-btn-secondary cip-btn-sm"
            data-testid="toggle-offline-btn"
            onClick={() => setManualOffline((prev) => !prev)}
          >
            {manualOffline ? 'Go Online & Sync' : 'Go Offline'}
          </button>
        </div>
      </div>

      {error && (
        <div className="alert error" role="alert" data-testid="collab-error">
          {error}
        </div>
      )}
      {statusMessage && (
        <p className="muted small" data-testid="collab-status-message">
          {statusMessage}
        </p>
      )}

      <div className="cip-card cip-card-pad-default" data-testid="presence-section">
        <h3>Active Collaborators ({participants.length})</h3>
        {participants.length === 0 ? (
          <p className="muted small" data-testid="presence-list">
            No active WebSocket collaborators right now.
          </p>
        ) : (
          <ul className="list" data-testid="presence-list">
            {participants.map((p) => (
              <li key={p.user_id} className="small">
                <strong>{p.display_name}</strong> ({p.role}) · {p.status}
              </li>
            ))}
          </ul>
        )}
      </div>

      {options.length === 0 ? (
        <p className="muted small">
          Run or select a completed analysis result to collaborate on shared notes and drafts.
        </p>
      ) : (
        <>
          <div className="inline-form">
            <label htmlFor={resultSelectId}>
              Collab Target Result{' '}
              <select
                id={resultSelectId}
                data-testid="collab-result-select"
                value={selectedResultId}
                onChange={(e) => setSelectedResultId(e.target.value)}
              >
                {options.map((opt) => (
                  <option key={opt.result.id} value={opt.result.id}>
                    {opt.job.task_pack_id} · {opt.result.id} · {opt.job.id}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="cip-card cip-card-pad-default" data-testid="shared-draft-section">
            <div className="project-item">
              <h3>Shared Collaborative Draft</h3>
              <span className="pill" data-testid="shared-draft-revision">
                rev {draftRevision}
              </span>
            </div>
            <p className="muted small">
              Non-authoritative collaborative draft — official approvals and measurements remain
              server-authoritative.
            </p>
            <form onSubmit={(e) => void handleSaveDraft(e)}>
              <label htmlFor={draftTextareaId} className="small">
                Draft Content
                <textarea
                  id={draftTextareaId}
                  rows={3}
                  style={{ width: '100%', marginTop: '6px' }}
                  disabled={!canEdit || busy}
                  value={draftContent}
                  onChange={(e) => setDraftContent(e.target.value)}
                  placeholder="Collaborate on draft inspection notes here..."
                />
              </label>
              {canEdit && (
                <div className="inline-actions" style={{ marginTop: '8px' }}>
                  <button
                    type="submit"
                    className="cip-btn cip-btn-primary cip-btn-sm"
                    disabled={busy}
                  >
                    Save Shared Draft
                  </button>
                </div>
              )}
            </form>
          </div>

          <div className="cip-card cip-card-pad-default" data-testid="offline-queue-section">
            <div className="project-item">
              <h3>
                Offline Queue (<span data-testid="pending-ops-count">{pendingOps.length}</span>)
              </h3>
              {canEdit && (
                <button
                  type="button"
                  className="cip-btn cip-btn-secondary cip-btn-sm"
                  data-testid="sync-now-btn"
                  disabled={effectiveOffline || busy || pendingOps.length === 0}
                  onClick={() => void runSyncBatch()}
                >
                  Sync Pending Edits Now
                </button>
              )}
            </div>
            {canEdit && (
              <form className="inline-form" onSubmit={(e) => void handleAddCollabAnnotation(e)}>
                <label htmlFor={offlineNoteId}>
                  Quick Note{' '}
                  <input
                    id={offlineNoteId}
                    type="text"
                    value={offlineNoteBody}
                    onChange={(e) => setOfflineNoteBody(e.target.value)}
                    placeholder="Works online or queued offline"
                    required
                  />
                </label>
                <button
                  type="submit"
                  className="cip-btn cip-btn-primary cip-btn-sm"
                  disabled={busy || !offlineNoteBody.trim()}
                >
                  {effectiveOffline ? 'Queue Offline Annotation' : 'Send Annotation'}
                </button>
              </form>
            )}
            {pendingOps.length > 0 && (
              <ul className="list">
                {pendingOps.map((item) => (
                  <li key={item.id} className="small">
                    <strong>{item.op.op_type}</strong> · {item.id}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {conflicts.length > 0 && (
            <div
              className="cip-card cip-card-pad-default alert error"
              data-testid="conflict-resolution-section"
            >
              <h3>Sync Conflicts Requiring Explicit Decision ({conflicts.length})</h3>
              {conflicts.map((conflict) => (
                <div key={conflict.queueId} className="small" style={{ marginTop: '8px' }}>
                  <p>
                    <strong>{conflict.message}</strong>
                  </p>
                  <p>
                    <strong>Server (rev {conflict.serverDraft.revision}):</strong>{' '}
                    {conflict.serverDraft.content}
                  </p>
                  <p>
                    <strong>Your Local Edit:</strong> {conflict.localContent}
                  </p>
                  <div className="inline-actions">
                    <button
                      type="button"
                      className="cip-btn cip-btn-secondary cip-btn-sm"
                      data-testid="conflict-keep-server"
                      disabled={busy}
                      onClick={() => void handleResolveKeepServer(conflict)}
                    >
                      Keep Server Version
                    </button>
                    <button
                      type="button"
                      className="cip-btn cip-btn-primary cip-btn-sm"
                      data-testid="conflict-overwrite"
                      disabled={busy}
                      onClick={() => void handleResolveOverwrite(conflict)}
                    >
                      Overwrite with My Edit
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {activityFeed.length > 0 && (
            <div className="cip-card cip-card-pad-default" data-testid="collab-event-feed">
              <h3>Live Collaboration Activity</h3>
              <ul className="list">
                {activityFeed.map((evt) => (
                  <li key={evt.event_id} className="small">
                    <strong>{evt.type}</strong> · {evt.resource_id} (#{evt.sequence})
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
