import type {
  AdminDeviceRow,
  AdminGovernanceStatusResponse,
  AdminJobRow,
  AdminOverviewResponse,
  AdminUserRow,
  AdminWorkspaceRow,
  AuditEvent,
  LiveSession
} from '@camera-intel/api-contracts';
import { Link } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Card,
  EmptyState,
  ErrorAlert,
  InfoBanner,
  MetricCard,
  PageHeader,
  SectionHeading,
  StatusPill,
  useNotifications
} from '../components/ui/index.js';
import { LocalNodeOpsPage } from '../governance/LocalNodeOpsPage.js';
import {
  getAdminGovernanceStatus,
  getAdminOverview,
  listAdminAuditEvents,
  listAdminDevices,
  listAdminJobs,
  listAdminLiveSessions,
  listAdminUsers,
  listAdminWorkspaces,
  revokeWorkspaceDevice,
  terminateAdminLiveSession
} from '../lib/api.js';
import { getStudioErrorMessage, useStudio } from '../studio/StudioContext.js';
import { AdminAccessGate } from './AdminAccessGate.js';
import { AdminSubNav } from './AdminSubNav.js';

const TERMINABLE_STATES = new Set([
  'created',
  'camera_permission_required',
  'camera_initialising',
  'ready',
  'starting',
  'running',
  'paused',
  'reconnecting',
  'degraded',
  'stopping'
]);

/** ADM-01 / ADM-02 · Admin Console Overview (`/admin`). */
export function AdminOverviewPage() {
  const { selectedWorkspace } = useStudio();
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [governance, setGovernance] = useState<AdminGovernanceStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isAuthorized = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';

  const loadOverview = useCallback(async () => {
    if (!isAuthorized) return;
    setLoading(true);
    setError(null);
    try {
      const [data, gov] = await Promise.all([getAdminOverview(), getAdminGovernanceStatus()]);
      setOverview(data);
      setGovernance(gov);
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [isAuthorized]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  return (
    <AdminAccessGate>
      <div className="cip-page-stack" data-testid="admin-overview-page">
        <PageHeader
          context="ADMINISTRATION · OVERVIEW (ADM-02)"
          title="Admin console overview"
          subtitle="Monitor authorized workspace counts, single heavy-compute slot occupancy, live session leases, and local security policy."
          actions={
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={loading}
              onClick={() => void loadOverview()}
            >
              {loading ? 'Refreshing...' : 'Refresh metrics'}
            </Button>
          }
        />

        <AdminSubNav />

        {error && <ErrorAlert message={error} onRetry={() => void loadOverview()} />}

        <InfoBanner tone="info" title="Honest Local-First Scope">
          All counts and slot occupancy below reflect live PostgreSQL state scoped strictly to
          workspaces where you hold owner or admin membership. Commercial multi-tenant billing or
          unimplemented remote feature toggles are intentionally omitted rather than mocked.
        </InfoBanner>

        <div className="cip-metric-grid">
          <MetricCard
            label="Workspaces"
            value={overview?.counts.workspaces ?? 0}
            detail={`${overview?.counts.projects ?? 0} project(s)`}
          />
          <MetricCard
            label="Active users"
            value={overview?.counts.users ?? 0}
            detail={`${overview?.counts.active_devices ?? 0} active paired device(s)`}
          />
          <MetricCard
            label="Active live sessions"
            value={overview?.counts.active_live_sessions ?? 0}
            detail={`${overview?.counts.total_live_sessions ?? 0} total sessions`}
          />
          <MetricCard
            label="Active jobs & assets"
            value={overview?.counts.active_jobs ?? 0}
            detail={`${overview?.counts.media_assets ?? 0} verified/stored assets`}
          />
        </div>

        <div className="cip-live-shell-grid">
          <Card>
            <SectionHeading
              title="Heavy compute slot leases"
              action={
                <Link to="/admin/live" className="cip-btn cip-btn-secondary cip-btn-sm">
                  Manage live leases →
                </Link>
              }
            />
            {!overview || overview.resource_slots.length === 0 ? (
              <EmptyState
                title="No runtime resource slots loaded"
                description="Sign in as workspace owner/admin with an active local API daemon."
              />
            ) : (
              <div className="cip-pub-table-wrap">
                <table className="cip-table">
                  <thead>
                    <tr>
                      <th>Slot Key</th>
                      <th>Owner Job</th>
                      <th>Kind</th>
                      <th>Lease Expiry</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.resource_slots.map((slot) => (
                      <tr key={slot.slot_key}>
                        <td className="mono">{slot.slot_key}</td>
                        <td className="mono">{slot.owner_job_id ?? 'FREE'}</td>
                        <td>{slot.owner_job_kind ?? '—'}</td>
                        <td className="mono small">{slot.lease_expires_at ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card>
            <SectionHeading
              title="Security & concurrency posture"
              action={
                <Link to="/admin/audit" className="cip-btn cip-btn-secondary cip-btn-sm">
                  Audit explorer →
                </Link>
              }
            />
            <div className="stack" style={{ gap: 10 }}>
              <div className="cip-pack-readiness-row">
                <span>Signed model deployment gate</span>
                <StatusPill
                  tone={overview?.policy.require_signed_model_deployments ? 'success' : 'warning'}
                >
                  {overview?.policy.require_signed_model_deployments
                    ? 'STRICT SIGNATURE REQUIRED'
                    : 'DEV / PERMISSIVE'}
                </StatusPill>
              </div>
              <div className="cip-pack-readiness-row">
                <span>Max concurrent heavy workloads (M5 16 GB)</span>
                <strong className="mono">{overview?.policy.max_concurrent_heavy_jobs ?? 1}</strong>
              </div>
              <div className="cip-pack-readiness-row">
                <span>Audit events (last 24h)</span>
                <strong className="mono">{overview?.counts.audit_events_24h ?? 0}</strong>
              </div>
            </div>
          </Card>
        </div>

        {governance && (
          <Card data-testid="admin-governance-status-card">
            <SectionHeading
              title="Platform Governance, Task Packs & Supply Chain"
              action={
                <StatusPill tone={governance.sbom_restricted_count === 0 ? 'success' : 'danger'}>
                  {governance.sbom_restricted_count === 0
                    ? `SBOM v${governance.sbom_app_version ?? '?'} CLEAN (${governance.sbom_component_count})`
                    : `${governance.sbom_restricted_count} RESTRICTED LICENCE(S)`}
                </StatusPill>
              }
            />
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                gap: 12,
                marginBottom: 14,
                fontSize: 12
              }}
            >
              <div>
                <div className="muted">Migrations Applied</div>
                <strong className="mono">{governance.migrations_applied_count}</strong>
              </div>
              <div>
                <div className="muted">Task Pack Manifests</div>
                <strong className="mono">
                  {governance.task_pack_count} packs / {governance.task_pack_manifest_count}{' '}
                  manifests
                </strong>
              </div>
              <div>
                <div className="muted">CycloneDX Spec</div>
                <strong className="mono">{governance.sbom_spec_version ?? 'Missing'}</strong>
              </div>
              <div>
                <div className="muted">P63-B Physical Specimens</div>
                <StatusPill tone={governance.p63_b_status === 'PRESENT' ? 'success' : 'warning'}>
                  {governance.p63_b_status}
                </StatusPill>
              </div>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="cip-table" style={{ width: '100%', fontSize: 12 }}>
                <thead>
                  <tr>
                    <th>Task Pack ID</th>
                    <th>Versions</th>
                    <th>Adapters</th>
                    <th>Licence</th>
                  </tr>
                </thead>
                <tbody>
                  {governance.task_packs.map((tp) => (
                    <tr key={tp.id}>
                      <td className="mono">{tp.id}</td>
                      <td className="mono">{tp.versions.join(', ')}</td>
                      <td className="mono">{tp.adapters.join(', ')}</td>
                      <td>
                        <StatusPill tone={tp.restricted_flag ? 'danger' : 'success'}>
                          {tp.licences.join(', ')}
                        </StatusPill>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>
    </AdminAccessGate>
  );
}

/** ADM-17 / ADM-18 · Admin Live Sessions & Worker Leases (`/admin/live`). */
export function AdminLiveSessionsPage() {
  const { selectedWorkspace } = useStudio();
  const { notify } = useNotifications();
  const [sessions, setSessions] = useState<LiveSession[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [terminatingId, setTerminatingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isAuthorized = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';

  const loadSessions = useCallback(async () => {
    if (!isAuthorized) return;
    setLoading(true);
    setError(null);
    try {
      const list = await listAdminLiveSessions(statusFilter || undefined);
      setSessions(list);
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [isAuthorized, statusFilter]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  async function handleTerminate(sessionId: string) {
    setTerminatingId(sessionId);
    setError(null);
    try {
      const res = await terminateAdminLiveSession(sessionId);
      notify({
        title: 'Live session terminated',
        message: `Session ${res.session.id} transitioned to ${res.session.status} and slot released.`,
        severity: 'warning'
      });
      await loadSessions();
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setTerminatingId(null);
    }
  }

  return (
    <AdminAccessGate>
      <div className="cip-page-stack" data-testid="admin-live-sessions-page">
        <PageHeader
          context="ADMINISTRATION · LIVE & WORKERS (ADM-18)"
          title="Live sessions & slot control"
          subtitle="Inspect active or completed live streams across authorized workspaces and release stuck resource leases safely."
          actions={
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={loading}
              onClick={() => void loadSessions()}
            >
              {loading ? 'Loading...' : 'Refresh sessions'}
            </Button>
          }
        />

        <AdminSubNav />

        {error && <ErrorAlert message={error} onRetry={() => void loadSessions()} />}

        <Card>
          <SectionHeading
            title={`Workspace live sessions (${sessions.length})`}
            action={
              <select
                className="cip-select"
                aria-label="Filter live sessions by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="">All statuses</option>
                <option value="running">running</option>
                <option value="paused">paused</option>
                <option value="completed">completed</option>
                <option value="cancelled">cancelled</option>
                <option value="expired">expired</option>
              </select>
            }
          />

          {sessions.length === 0 ? (
            <EmptyState
              title="No live sessions match current filter"
              description="Live sessions started from desktop Live Studio or paired mobile companions appear here."
            />
          ) : (
            <div className="cip-pub-table-wrap">
              <table className="cip-table">
                <thead>
                  <tr>
                    <th>Session ID</th>
                    <th>Task Pack</th>
                    <th>Source</th>
                    <th>Status</th>
                    <th>Started</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((ses) => (
                    <tr key={ses.id}>
                      <td className="mono">{ses.id}</td>
                      <td className="mono">
                        {ses.task_pack_id}@{ses.task_pack_version}
                      </td>
                      <td>{ses.source_label}</td>
                      <td>
                        <StatusPill
                          tone={
                            ses.status === 'running'
                              ? 'success'
                              : ses.status === 'failed' || ses.status === 'cancelled'
                                ? 'danger'
                                : 'neutral'
                          }
                        >
                          {ses.status}
                        </StatusPill>
                      </td>
                      <td className="mono small">{ses.started_at ?? ses.created_at}</td>
                      <td>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <Link
                            to="/live/session/$sessionId"
                            params={{ sessionId: ses.id }}
                            className="cip-btn cip-btn-secondary cip-btn-sm"
                          >
                            Inspect
                          </Link>
                          {TERMINABLE_STATES.has(ses.status) && (
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              disabled={terminatingId === ses.id}
                              onClick={() => void handleTerminate(ses.id)}
                            >
                              {terminatingId === ses.id ? 'Stopping...' : 'Terminate'}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </AdminAccessGate>
  );
}

/** ADM-03 / ADM-06 · Admin Users & Workspaces (`/admin/users`, `/admin/workspaces`). */
export function AdminUsersWorkspacesPage() {
  const { selectedWorkspace } = useStudio();
  const [workspaces, setWorkspaces] = useState<AdminWorkspaceRow[]>([]);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isAuthorized = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';

  const loadData = useCallback(async () => {
    if (!isAuthorized) return;
    setLoading(true);
    setError(null);
    try {
      const [wsRows, userRows] = await Promise.all([listAdminWorkspaces(), listAdminUsers()]);
      setWorkspaces(wsRows);
      setUsers(userRows);
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [isAuthorized]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.display_name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.id.toLowerCase().includes(q)
    );
  }, [search, users]);

  return (
    <AdminAccessGate>
      <div className="cip-page-stack" data-testid="admin-users-workspaces-page">
        <PageHeader
          context="ADMINISTRATION · USERS & WORKSPACES (ADM-03 / ADM-06)"
          title="Users & workspaces"
          subtitle="Inventory workspaces you administer and review active operator memberships."
          actions={
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={loading}
              onClick={() => void loadData()}
            >
              {loading ? 'Refreshing...' : 'Refresh'}
            </Button>
          }
        />

        <AdminSubNav />

        {error && <ErrorAlert message={error} onRetry={() => void loadData()} />}

        <Card>
          <SectionHeading title={`Authorized workspaces (${workspaces.length})`} />
          {workspaces.length === 0 ? (
            <EmptyState
              title="No workspaces found"
              description="Only workspaces where your account holds owner or admin role are listed."
            />
          ) : (
            <div className="cip-pub-table-wrap">
              <table className="cip-table">
                <thead>
                  <tr>
                    <th>Workspace</th>
                    <th>Your Role</th>
                    <th>Members</th>
                    <th>Projects</th>
                    <th>Devices</th>
                    <th>Assets</th>
                  </tr>
                </thead>
                <tbody>
                  {workspaces.map((ws) => (
                    <tr key={ws.id}>
                      <td>
                        <strong>{ws.name}</strong>
                        <div className="small muted mono">{ws.id}</div>
                      </td>
                      <td>
                        <StatusPill tone="info">{ws.role.toUpperCase()}</StatusPill>
                      </td>
                      <td className="mono">{ws.member_count}</td>
                      <td className="mono">{ws.project_count}</td>
                      <td className="mono">{ws.device_count}</td>
                      <td className="mono">{ws.asset_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card>
          <SectionHeading
            title={`Scoped users (${filteredUsers.length})`}
            action={
              <input
                type="search"
                className="cip-input"
                aria-label="Filter admin users"
                placeholder="Filter by email or name..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            }
          />
          {filteredUsers.length === 0 ? (
            <EmptyState
              title="No matching users"
              description="Adjust your search filter or manage invitations under Workspace settings."
            />
          ) : (
            <div className="cip-pub-table-wrap">
              <table className="cip-table">
                <thead>
                  <tr>
                    <th>Operator</th>
                    <th>Email</th>
                    <th>Authorized Memberships</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <strong>{u.display_name}</strong>
                        <div className="small muted mono">{u.id}</div>
                      </td>
                      <td className="mono">{u.email}</td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {u.workspaces.map((m) => (
                            <StatusPill key={`${u.id}-${m.workspace_id}`} tone="neutral">
                              {m.workspace_name}: {m.role}
                            </StatusPill>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </AdminAccessGate>
  );
}

/** ADM-16 / ADM-18 · Admin Jobs & Devices (`/admin/jobs`, `/admin/devices`). */
export function AdminJobsDevicesPage() {
  const { selectedWorkspace } = useStudio();
  const { notify } = useNotifications();
  const [jobs, setJobs] = useState<AdminJobRow[]>([]);
  const [devices, setDevices] = useState<AdminDeviceRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isAuthorized = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';

  const loadData = useCallback(async () => {
    if (!isAuthorized) return;
    setLoading(true);
    setError(null);
    try {
      const [jobRows, devRows] = await Promise.all([
        listAdminJobs({ limit: 80 }),
        listAdminDevices()
      ]);
      setJobs(jobRows);
      setDevices(devRows);
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [isAuthorized]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleRevokeDevice(deviceId: string) {
    setRevokingId(deviceId);
    setError(null);
    try {
      await revokeWorkspaceDevice(deviceId);
      notify({
        title: 'Paired device revoked',
        message: `Device ${deviceId} revoked and active live sockets disconnected.`,
        severity: 'warning'
      });
      await loadData();
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <AdminAccessGate>
      <div className="cip-page-stack" data-testid="admin-jobs-devices-page">
        <PageHeader
          context="ADMINISTRATION · JOBS & DEVICES (ADM-16 / ADM-18)"
          title="Jobs & paired devices"
          subtitle="Inspect batch analysis queue telemetry and revoke compromised or retired mobile capture devices."
          actions={
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={loading}
              onClick={() => void loadData()}
            >
              {loading ? 'Refreshing...' : 'Refresh'}
            </Button>
          }
        />

        <AdminSubNav />

        {error && <ErrorAlert message={error} onRetry={() => void loadData()} />}

        <Card>
          <SectionHeading title={`Paired & retired devices (${devices.length})`} />
          {devices.length === 0 ? (
            <EmptyState
              title="No paired devices in scope"
              description="Mobile devices paired via QR code appear here for central revocation oversight."
            />
          ) : (
            <div className="cip-pub-table-wrap">
              <table className="cip-table">
                <thead>
                  <tr>
                    <th>Device</th>
                    <th>Platform</th>
                    <th>Status</th>
                    <th>Last Seen</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {devices.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <strong>{d.label}</strong>
                        <div className="small muted mono">{d.id}</div>
                      </td>
                      <td className="small">
                        {d.platform} · {d.browser}
                      </td>
                      <td>
                        <StatusPill tone={d.status === 'active' ? 'success' : 'danger'}>
                          {d.status}
                        </StatusPill>
                      </td>
                      <td className="mono small">{d.last_seen_at ?? '—'}</td>
                      <td>
                        {d.status === 'active' && (
                          <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            disabled={revokingId === d.id}
                            onClick={() => void handleRevokeDevice(d.id)}
                          >
                            {revokingId === d.id ? 'Revoking...' : 'Revoke'}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card>
          <SectionHeading title={`Recent durable batch jobs (${jobs.length})`} />
          {jobs.length === 0 ? (
            <EmptyState
              title="No batch jobs recorded"
              description="Queued and historical batch jobs across authorized workspaces appear here."
            />
          ) : (
            <div className="cip-pub-table-wrap">
              <table className="cip-table">
                <thead>
                  <tr>
                    <th>Job ID</th>
                    <th>Task Pack</th>
                    <th>State</th>
                    <th>Progress</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((j) => (
                    <tr key={j.id}>
                      <td className="mono">{j.id}</td>
                      <td className="mono">
                        {j.task_pack_id}@{j.task_pack_version}
                      </td>
                      <td>
                        <StatusPill
                          tone={
                            j.state === 'succeeded'
                              ? 'success'
                              : j.state === 'failed'
                                ? 'danger'
                                : 'info'
                          }
                        >
                          {j.state}
                        </StatusPill>
                      </td>
                      <td className="mono">{j.progress_percent}%</td>
                      <td className="mono small">{j.updated_at}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </AdminAccessGate>
  );
}

/** ADM-21 / ADM-23 · Admin Audit Explorer & Security Policy (`/admin/audit`, `/admin/security`). */
export function AdminAuditSecurityPage() {
  const { selectedWorkspace } = useStudio();
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [actionFilter, setActionFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isAuthorized = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';

  const loadAudit = useCallback(async () => {
    if (!isAuthorized) return;
    setLoading(true);
    setError(null);
    try {
      const list = await listAdminAuditEvents({
        ...(actionFilter.trim() ? { action: actionFilter.trim() } : {}),
        limit: 100
      });
      setEvents(list);
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [actionFilter, isAuthorized]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  return (
    <AdminAccessGate>
      <div className="cip-page-stack" data-testid="admin-audit-security-page">
        <PageHeader
          context="ADMINISTRATION · AUDIT & SECURITY (ADM-21 / ADM-23)"
          title="Audit explorer & policy"
          subtitle="Inspect append-only PostgreSQL audit records and security posture across authorized workspaces."
          actions={
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={loading}
              onClick={() => void loadAudit()}
            >
              {loading ? 'Refreshing...' : 'Refresh log'}
            </Button>
          }
        />

        <AdminSubNav />

        {error && <ErrorAlert message={error} onRetry={() => void loadAudit()} />}

        <Card>
          <SectionHeading
            title={`Immutable audit trail (${events.length})`}
            action={
              <input
                type="search"
                className="cip-input"
                aria-label="Filter by exact audit action"
                placeholder="Exact action (e.g. device.revoked)..."
                value={actionFilter}
                onChange={(e) => setActionFilter(e.target.value)}
              />
            }
          />
          {events.length === 0 ? (
            <EmptyState
              title="No matching audit events"
              description="Clear the action filter or perform workspace operations to inspect recorded events."
            />
          ) : (
            <div className="cip-pub-table-wrap">
              <table className="cip-table">
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Action</th>
                    <th>Resource</th>
                    <th>Actor</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((evt) => (
                    <tr key={evt.id}>
                      <td className="mono small">{evt.created_at}</td>
                      <td className="mono">{evt.action}</td>
                      <td className="mono small">
                        {evt.resource_type}:{evt.resource_id}
                      </td>
                      <td className="mono small">{evt.actor_user_id ?? 'system'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </AdminAccessGate>
  );
}

/** ADM-22 · Admin Diagnostics Console (`/admin/diagnostics`). */
export function AdminDiagnosticsConsolePage() {
  return (
    <AdminAccessGate>
      <div className="cip-page-stack" data-testid="admin-diagnostics-console-page">
        <AdminSubNav />
        <LocalNodeOpsPage includeSubNav={false} />
      </div>
    </AdminAccessGate>
  );
}
