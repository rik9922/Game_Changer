import type {
  AdminDiagnosticsTracesResponse,
  AnalysisJob,
  AuditEvent,
  NodeDiagnosticsResponse,
  RuntimeResourceSlot
} from '@camera-intel/api-contracts';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Button,
  Card,
  DarkHighlightCard,
  EmptyState,
  ErrorAlert,
  MetricCard,
  PageHeader,
  SectionHeading,
  StatusPill
} from '../components/ui/index.js';
import {
  getAdminDiagnosticsTraces,
  getNodeDiagnostics,
  listAuditEvents,
  listProjectAnalysisJobs,
  listRuntimeResourceSlots
} from '../lib/api.js';
import { getStudioErrorMessage, useStudio } from '../studio/StudioContext.js';
import { SettingsSubNav } from './SettingsSubNav.js';

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const gib = bytes / (1024 * 1024 * 1024);
  if (gib >= 1) return `${gib.toFixed(1)} GiB`;
  const mib = bytes / (1024 * 1024);
  return `${mib.toFixed(0)} MiB`;
}

function formatUptime(sec: number): string {
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (hrs >= 24) {
    const days = Math.floor(hrs / 24);
    return `${days}d ${hrs % 24}h ${mins}m`;
  }
  return `${hrs}h ${mins}m`;
}

/** 22 · App / Local node operations (Figma node 18:1063, DEV-06 real telemetry). */
export function LocalNodeOpsPage({ includeSubNav = true }: { includeSubNav?: boolean }) {
  const {
    selectedWorkspaceId,
    selectedWorkspace,
    selectedProjectId,
    readyState,
    nodeInfo,
    healthError,
    refreshHealth
  } = useStudio();

  const [nodeDiagnostics, setNodeDiagnostics] = useState<NodeDiagnosticsResponse | null>(null);
  const [traceData, setTraceData] = useState<AdminDiagnosticsTracesResponse | null>(null);
  const [slots, setSlots] = useState<RuntimeResourceSlot[]>([]);
  const [jobs, setJobs] = useState<AnalysisJob[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [traceQuery, setTraceQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  const canManage = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';

  const loadTraces = useCallback(async (queryText: string) => {
    const q = queryText.trim();
    const isReq = q.startsWith('req_');
    const resp = await getAdminDiagnosticsTraces({
      ...(q ? (isReq ? { correlationId: q } : { jobId: q }) : {}),
      limit: 60
    });
    setTraceData(resp);
  }, []);

  const loadNodeOps = useCallback(async () => {
    if (!selectedWorkspaceId || !canManage) return;
    setError(null);
    try {
      const [diagResp, slotList, auditList, projectJobs] = await Promise.all([
        getNodeDiagnostics(),
        listRuntimeResourceSlots().catch(() => [] as RuntimeResourceSlot[]),
        listAuditEvents(selectedWorkspaceId).catch(() => [] as AuditEvent[]),
        selectedProjectId
          ? listProjectAnalysisJobs(selectedProjectId).catch(() => [] as AnalysisJob[])
          : Promise.resolve([] as AnalysisJob[])
      ]);
      setNodeDiagnostics(diagResp);
      setSlots(slotList);
      setAuditEvents(auditList);
      setJobs(projectJobs);
      await loadTraces(traceQuery);
    } catch (err) {
      setError(getStudioErrorMessage(err));
    }
  }, [canManage, loadTraces, selectedProjectId, selectedWorkspaceId, traceQuery]);

  useEffect(() => {
    void loadNodeOps();
  }, [loadNodeOps]);

  if (!selectedWorkspaceId || !selectedWorkspace) {
    return (
      <EmptyState
        title="No workspace selected"
        description="Select a workspace before inspecting local node diagnostics."
      />
    );
  }

  if (!canManage) {
    return (
      <div className="cip-page-stack" data-testid="admin-forbidden">
        {includeSubNav && <SettingsSubNav />}
        <Card>
          <SectionHeading title="Local node operations" />
          <ErrorAlert
            title="Access restricted"
            message="Only workspace owners or admins can inspect node diagnostics, traces, or audit logs."
          />
        </Card>
      </div>
    );
  }

  function handleDownloadDiagnosticsBundle() {
    const bundle = {
      exported_at: new Date().toISOString(),
      workspace_id: selectedWorkspaceId,
      ready_state: readyState,
      node_summary: nodeInfo,
      node_diagnostics: nodeDiagnostics,
      trace_retention: traceData?.retention_policy ?? null,
      recent_traces: traceData?.spans ?? [],
      recent_audit_events: auditEvents.slice(0, 50)
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `camera-intel-diagnostics-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const workerConnected = Boolean(nodeInfo?.capabilities.vision_worker_connected);
  const queuedCount = jobs.filter((j) => j.state === 'queued' || j.state === 'retry_wait').length;
  const leasedCount = jobs.filter((j) => j.state === 'leased').length;
  const runningCount = jobs.filter((j) => j.state === 'running').length;
  const failedCount = jobs.filter((j) => j.state === 'failed').length;
  const heldSlots = slots.filter((s) => Boolean(s.owner_job_id)).length;

  return (
    <div className="cip-page-stack" data-testid="admin-diagnostics-page">
      {includeSubNav && <SettingsSubNav />}

      <PageHeader
        context={selectedWorkspace.name}
        title="Local node operations"
        subtitle="Inspect local runtime health, job queues, storage, diagnostics and backup evidence."
        actions={
          <div className="row">
            <Button
              variant="secondary"
              size="md"
              data-testid="export-diagnostics-bundle-btn"
              onClick={handleDownloadDiagnosticsBundle}
            >
              Download Health Bundle
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={() => {
                void refreshHealth();
                void loadNodeOps();
              }}
            >
              Refresh Health
            </Button>
          </div>
        }
      />

      {healthError && <ErrorAlert title="Node offline or unreachable" message={healthError} />}
      {error && <ErrorAlert message={error} />}

      <DarkHighlightCard>
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 16 }}>
          <div>
            <div className="cip-eyebrow" style={{ color: 'var(--cip-brand-300)' }}>
              LOCAL PROCESSING NODE
            </div>
            <h2 className="cip-h2" style={{ color: '#FFFFFF', margin: '8px 0 8px 0' }}>
              {nodeDiagnostics?.node_name ?? nodeInfo?.node_name ?? 'CIP-LOCAL-01'} ·{' '}
              {nodeDiagnostics ? `Node ${nodeDiagnostics.node_version}` : 'Local Runtime'}
            </h2>
            <div className="row">
              <StatusPill tone={readyState?.status === 'ready' ? 'success' : 'warning'}>
                {readyState?.status === 'ready' ? 'ONLINE' : 'CHECKING'}
              </StatusPill>
              <span className="small" style={{ color: 'var(--cip-ink-100)' }}>
                {nodeDiagnostics
                  ? `Uptime ${formatUptime(nodeDiagnostics.uptime_seconds)} · Env: ${nodeDiagnostics.environment}`
                  : 'Telemetry pending'}
              </span>
            </div>
          </div>

          <span className="cip-pill cip-pill-info" data-testid="admin-signed-policy-badge">
            Signed Deployments:{' '}
            {nodeDiagnostics?.security_policy?.require_signed_model_deployments
              ? 'Strict Ed25519'
              : 'Optional (Dev)'}
          </span>
        </div>
      </DarkHighlightCard>

      <div className="cip-kpi-grid">
        <MetricCard
          label="API RSS Memory"
          value={nodeDiagnostics ? formatBytes(nodeDiagnostics.memory.rss_bytes) : '—'}
          detail={
            nodeDiagnostics
              ? `Heap ${formatBytes(nodeDiagnostics.memory.heap_used_bytes)}`
              : 'Measured locally'
          }
          detailTone="success"
        />
        <MetricCard
          label="Storage Free"
          value={nodeInfo ? formatBytes(nodeInfo.storage.free_bytes) : '—'}
          detail={readyState?.checks.media_storage.status ?? 'Local media root'}
          detailTone="success"
        />
        <MetricCard
          label="DB Latency"
          value={nodeDiagnostics ? `${nodeDiagnostics.database.latency_ms} ms` : '—'}
          detail={`Status: ${nodeDiagnostics?.database.status ?? readyState?.checks.database.status ?? 'unknown'}`}
          detailTone="success"
        />
        <MetricCard
          label="Workers & Slots"
          value={workerConnected ? `1 / ${Math.max(1, slots.length)}` : '0 / 1'}
          detail={`${heldSlots} heavy compute lease(s) active`}
          detailTone={workerConnected ? 'success' : 'warning'}
        />
      </div>

      <div className="cip-detail-two-col">
        <Card>
          <SectionHeading title="Durable job queues" />
          <div className="stack">
            <div className="row-between small" style={{ padding: '6px 0' }}>
              <span>Queued / retry</span>
              <strong className="mono">{String(queuedCount).padStart(2, '0')}</strong>
            </div>
            <div className="row-between small" style={{ padding: '6px 0' }}>
              <span>Leased</span>
              <strong className="mono">{String(leasedCount).padStart(2, '0')}</strong>
            </div>
            <div className="row-between small" style={{ padding: '6px 0' }}>
              <span>Running</span>
              <strong className="mono">{String(runningCount).padStart(2, '0')}</strong>
            </div>
            <div className="row-between small" style={{ padding: '6px 0' }}>
              <span>Failed</span>
              <strong className="mono" style={{ color: 'var(--cip-warning)' }}>
                {String(failedCount).padStart(2, '0')}
              </strong>
            </div>
            <div className="row-between small" style={{ padding: '6px 0' }}>
              <span>Worker heartbeat</span>
              <span className="mono">
                {nodeDiagnostics?.worker.status ?? (workerConnected ? 'alive' : 'idle')}
              </span>
            </div>
          </div>
        </Card>

        <Card>
          <SectionHeading
            title="Backup & schema state"
            action={
              <StatusPill
                tone={readyState?.checks.migrations.status === 'ok' ? 'success' : 'warning'}
              >
                {nodeDiagnostics
                  ? `${nodeDiagnostics.migrations.applied_count} MIGRATIONS`
                  : 'READY'}
              </StatusPill>
            }
          />
          <div className="stack" style={{ gap: 8 }}>
            <div className="row-between small">
              <span className="muted">Database migrations applied</span>
              <strong className="mono">{nodeDiagnostics?.migrations.applied_count ?? '—'}</strong>
            </div>
            <div className="row-between small">
              <span className="muted">Pending migrations</span>
              <strong className="mono">{nodeDiagnostics?.migrations.pending_count ?? 0}</strong>
            </div>
            <div className="row-between small">
              <span className="muted">Storage writable</span>
              <strong>{nodeDiagnostics?.storage.writable ? 'Writable' : 'Check host path'}</strong>
            </div>
            <p className="small" style={{ color: 'var(--cip-warning)', margin: '6px 0 0 0' }}>
              Run local CLI backup/restore drills via <code>pnpm backup</code> and{' '}
              <code>pnpm restore:verify</code>.
            </p>
          </div>
        </Card>
      </div>

      <Card aria-label="Trace Explorer" data-testid="admin-trace-explorer">
        <SectionHeading
          title="OpenTelemetry Trace Explorer"
          meta={
            <span className="small muted">
              {traceData
                ? `${traceData.retention_policy.span_count} spans · ${formatBytes(traceData.retention_policy.current_bytes)} / ${formatBytes(traceData.retention_policy.max_bytes)} max · ${traceData.retention_policy.max_days}d retention`
                : 'Loading ring buffer...'}
            </span>
          }
          action={
            <Button variant="secondary" size="sm" onClick={() => void loadTraces(traceQuery)}>
              Refresh Traces
            </Button>
          }
        />

        <form
          className="inline-form"
          style={{ marginBottom: 14 }}
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void loadTraces(traceQuery);
          }}
        >
          <input
            type="search"
            placeholder="Filter by job_id (job_...) or correlation_id (req_...)"
            value={traceQuery}
            onChange={(e) => setTraceQuery(e.target.value)}
            style={{ minWidth: 280 }}
            data-testid="trace-search-input"
          />
          <Button type="submit" variant="secondary" size="sm">
            Search Traces
          </Button>
        </form>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Service</th>
                <th>Span</th>
                <th>Job / Correlation</th>
                <th>Duration</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {(traceData?.spans ?? []).slice(0, 30).map((sp) => (
                <tr key={`${sp.trace_id}-${sp.span_id}`}>
                  <td className="small mono">{sp.timestamp}</td>
                  <td>
                    <code>{sp.service}</code>
                  </td>
                  <td className="small">
                    <code>{sp.span_name}</code>
                  </td>
                  <td className="small">
                    {sp.job_id ? <code>{sp.job_id}</code> : null}{' '}
                    {sp.correlation_id ? <code>{sp.correlation_id.slice(0, 14)}</code> : null}
                  </td>
                  <td className="small mono">{sp.duration_ms.toFixed(1)} ms</td>
                  <td>
                    <StatusPill tone={sp.status === 'ok' ? 'success' : 'warning'}>
                      {sp.status}
                    </StatusPill>
                  </td>
                </tr>
              ))}
              {(!traceData || traceData.spans.length === 0) && (
                <tr>
                  <td colSpan={6} className="muted small">
                    No matching spans found in local ring buffer.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Card padding="compact">
        <p className="small muted" style={{ margin: 0 }}>
          Operational evidence · Health probes · queue leases · disk capacity · media integrity ·
          worker logs · backup verification
        </p>
      </Card>
    </div>
  );
}
