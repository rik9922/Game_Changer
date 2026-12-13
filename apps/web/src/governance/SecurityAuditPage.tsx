import type { AuditEvent, NodeDiagnosticsResponse } from '@camera-intel/api-contracts';
import { useCallback, useEffect, useState } from 'react';
import {
  Card,
  DarkHighlightCard,
  EmptyState,
  ErrorAlert,
  PageHeader,
  SearchInput,
  SectionHeading,
  StatusPill
} from '../components/ui/index.js';
import { getNodeDiagnostics, listAuditEvents } from '../lib/api.js';
import { getStudioErrorMessage, useStudio } from '../studio/StudioContext.js';
import { SettingsSubNav } from './SettingsSubNav.js';

/** 21 · App / Security, retention & audit (Figma node 18:952). */
export function SecurityAuditPage() {
  const { selectedWorkspaceId, selectedWorkspace } = useStudio();
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [diagnostics, setDiagnostics] = useState<NodeDiagnosticsResponse | null>(null);
  const [filterText, setFilterText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canManage = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';

  const loadSecurityData = useCallback(async () => {
    if (!selectedWorkspaceId || !canManage) {
      setEvents([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [auditList, diag] = await Promise.all([
        listAuditEvents(selectedWorkspaceId),
        getNodeDiagnostics().catch(() => null)
      ]);
      setEvents(auditList);
      setDiagnostics(diag);
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [canManage, selectedWorkspaceId]);

  useEffect(() => {
    void loadSecurityData();
  }, [loadSecurityData]);

  if (!selectedWorkspaceId || !selectedWorkspace) {
    return (
      <EmptyState
        title="No workspace selected"
        description="Select a workspace before inspecting security and audit policy."
      />
    );
  }

  const filtered = events.filter((ev) => {
    if (!filterText.trim()) return true;
    const q = filterText.trim().toLowerCase();
    return (
      ev.action.toLowerCase().includes(q) ||
      ev.resource_type.toLowerCase().includes(q) ||
      ev.resource_id.toLowerCase().includes(q)
    );
  });

  const policyRows = [
    { label: 'Original media retention', value: 'Retain until owner-authorised deletion' },
    { label: 'Ephemeral media', value: 'Excluded from dataset training' },
    { label: 'Training authorisation', value: 'Explicit human grant required' },
    { label: 'Withdrawal precedence', value: 'Withdrawal blocks broader grants' },
    { label: 'Model approvals', value: 'Workspace owner/admin approval required' },
    {
      label: 'Signed deployment',
      value: diagnostics?.security_policy?.require_signed_model_deployments
        ? 'Strict Ed25519 signature enforced'
        : 'Verification checked (local dev optional mode)'
    }
  ];

  return (
    <div className="cip-page-stack" data-testid="security-audit-page">
      <SettingsSubNav />

      <PageHeader
        context={selectedWorkspace.name}
        title="Security, retention & audit"
        subtitle="Policy controls for access, source-media retention, training permissions and administrative events."
      />

      {error && <ErrorAlert message={error} />}

      <DarkHighlightCard>
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 16 }}>
          <div>
            <div className="cip-eyebrow" style={{ color: 'var(--cip-brand-300)' }}>
              WORKSPACE SECURITY POSTURE
            </div>
            <h2 className="cip-h2" style={{ color: '#FFFFFF', margin: '8px 0 0 0' }}>
              Core access controls are enabled
            </h2>
          </div>

          <div className="row">
            <StatusPill tone="forest">RBAC ACTIVE</StatusPill>
            <StatusPill tone="forest">AUDIT ENABLED</StatusPill>
            <span className="cip-pill cip-pill-info" data-testid="admin-signed-policy-badge">
              Signed Deployments:{' '}
              {diagnostics?.security_policy?.require_signed_model_deployments
                ? 'Strict Ed25519'
                : 'Optional (Dev)'}
            </span>
          </div>
        </div>
      </DarkHighlightCard>

      <div className="cip-detail-two-col">
        <Card>
          <SectionHeading title="Retention & training policy" />
          <div className="stack">
            {policyRows.map((row) => (
              <div key={row.label} className="row-between small" style={{ padding: '6px 0' }}>
                <strong>{row.label}</strong>
                <span className="muted" style={{ textAlign: 'right' }}>
                  {row.value}
                </span>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <SectionHeading
            title="Recent audit events"
            action={
              <StatusPill tone={canManage ? 'success' : 'warning'}>
                {canManage ? 'LIVE' : 'RESTRICTED'}
              </StatusPill>
            }
          />

          {!canManage ? (
            <ErrorAlert
              title="Access restricted"
              message="Only workspace owners or admins can inspect append-only audit logs."
            />
          ) : (
            <>
              <div style={{ marginBottom: 12 }}>
                <SearchInput
                  aria-label="Filter audit events"
                  placeholder="Filter audit action, resource type or ID..."
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                />
              </div>

              {loading && events.length === 0 ? (
                <p className="small muted">Loading audit log...</p>
              ) : filtered.length === 0 ? (
                <p className="small muted">No matching audit events recorded.</p>
              ) : (
                <div className="stack" style={{ maxHeight: 340, overflowY: 'auto' }}>
                  {filtered.slice(0, 40).map((ev) => (
                    <div key={ev.id} className="row-between small" style={{ padding: '5px 0' }}>
                      <span className="mono muted">
                        {new Date(ev.created_at).toLocaleTimeString()}
                      </span>
                      <strong style={{ flex: 1, marginLeft: 12 }}>{ev.action}</strong>
                      <code className="muted">
                        {ev.resource_type}:{ev.resource_id.slice(0, 10)}
                      </code>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </Card>
      </div>

      <Card padding="compact">
        <p className="small muted" style={{ margin: 0 }}>
          Audit entries are append-only evidence. Access and training decisions are evaluated at the
          applicable asset, capture session, and project scope.
        </p>
      </Card>
    </div>
  );
}
