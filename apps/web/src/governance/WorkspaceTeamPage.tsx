import type { AssignableWorkspaceRole, WorkspaceMember } from '@camera-intel/api-contracts';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import {
  Button,
  Card,
  DarkHighlightCard,
  EmptyState,
  ErrorAlert,
  Modal,
  PageHeader,
  SectionHeading,
  StatusPill,
  TextField
} from '../components/ui/index.js';
import { addWorkspaceMember, listWorkspaceMembers, revokeWorkspaceMember } from '../lib/api.js';
import { getStudioErrorMessage, useStudio } from '../studio/StudioContext.js';
import { ThemeToggle } from '../theme/ThemeContext.js';
import { SettingsSubNav } from './SettingsSubNav.js';

const PERMISSIONS_MATRIX = [
  {
    capability: 'Capture & Live Analysis',
    owner: 'Full',
    admin: 'Full',
    member: 'Full',
    viewer: 'Read-only'
  },
  {
    capability: 'Batch Analysis & Calibration',
    owner: 'Full',
    admin: 'Full',
    member: 'Full',
    viewer: 'Read-only'
  },
  {
    capability: 'Reviews & Official Approvals',
    owner: 'Approve',
    admin: 'Approve',
    member: 'Annotate',
    viewer: 'View'
  },
  {
    capability: 'Datasets & Training Runs',
    owner: 'Full',
    admin: 'Full',
    member: 'Curate/Train',
    viewer: 'View'
  },
  {
    capability: 'Model Deployments & Rollback',
    owner: 'Full',
    admin: 'Full',
    member: 'View',
    viewer: 'View'
  },
  {
    capability: 'Members, Audit & Node Ops',
    owner: 'Full',
    admin: 'Full',
    member: 'Denied',
    viewer: 'Denied'
  }
];

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

/** 20 · App / Workspace & team (`SET-01`, `SET-02`, `SET-03`, `SET-05`). */
export function WorkspaceTeamPage() {
  const { user, selectedWorkspaceId, selectedWorkspace } = useStudio();
  const emailId = useId();
  const roleId = useId();

  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<AssignableWorkspaceRole>('member');
  const [submitting, setSubmitting] = useState(false);

  const canManage = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';

  const loadMembers = useCallback(async () => {
    if (!selectedWorkspaceId || !canManage) {
      setMembers([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const list = await listWorkspaceMembers(selectedWorkspaceId);
      setMembers(list);
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [canManage, selectedWorkspaceId]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  async function handleInvite(e: FormEvent) {
    e.preventDefault();
    if (!selectedWorkspaceId || !newEmail.trim()) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await addWorkspaceMember(selectedWorkspaceId, newEmail.trim(), newRole);
      setNotice(`Added member ${newEmail.trim()} as ${newRole}.`);
      setNewEmail('');
      setInviteOpen(false);
      await loadMembers();
    } catch (err) {
      setError(getStudioErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRevoke(userId: string) {
    if (!selectedWorkspaceId) return;
    setError(null);
    setNotice(null);
    try {
      await revokeWorkspaceMember(selectedWorkspaceId, userId);
      setNotice('Revoked workspace member access.');
      await loadMembers();
    } catch (err) {
      setError(getStudioErrorMessage(err));
    }
  }

  if (!selectedWorkspaceId || !selectedWorkspace) {
    return (
      <EmptyState
        title="No workspace selected"
        description="Select or create a workspace before managing team access."
      />
    );
  }

  return (
    <div className="cip-page-stack" data-testid="workspace-team-page">
      <SettingsSubNav />

      <PageHeader
        context={selectedWorkspace.name}
        title="Workspace & team"
        subtitle="Manage workspace members, roles, invitations and shared operational preferences."
      />

      {error && <ErrorAlert message={error} />}
      {notice && <div className="alert success">{notice}</div>}

      <div className="cip-detail-two-col">
        <div className="cip-page-stack">
          <Card>
            <SectionHeading title="Workspace identity" />
            <div className="row" style={{ alignItems: 'center', marginBottom: 14 }}>
              <div
                className="cip-device-monogram"
                style={{
                  width: 48,
                  height: 48,
                  background: 'var(--cip-brand-700)',
                  color: 'var(--cip-text-on-primary)'
                }}
              >
                {initials(selectedWorkspace.name)}
              </div>
              <div>
                <strong style={{ fontSize: 16 }}>{selectedWorkspace.name}</strong>
                <div className="small muted mono">
                  {selectedWorkspace.id.slice(0, 14)} · Created{' '}
                  {new Date(selectedWorkspace.created_at).toLocaleDateString()}
                </div>
              </div>
            </div>
            <div className="row">
              <StatusPill tone="success">PRIVATE</StatusPill>
              <StatusPill tone="info">ROLE: {selectedWorkspace.role.toUpperCase()}</StatusPill>
            </div>
          </Card>

          <Card data-testid="settings-personal-profile">
            <SectionHeading title="Personal profile & appearance (SET-05)" />
            <div className="row" style={{ alignItems: 'center', marginBottom: 12 }}>
              <div className="cip-device-monogram">
                {initials(user?.display_name ?? selectedWorkspace.name)}
              </div>
              <div>
                <strong style={{ fontSize: 15 }}>{user?.display_name ?? 'Local Operator'}</strong>
                <div className="small muted">
                  {user?.email ?? 'Authenticated workspace session'}
                </div>
              </div>
            </div>
            <div className="row" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
              <StatusPill tone="info">ROLE: {selectedWorkspace.role.toUpperCase()}</StatusPill>
              <ThemeToggle />
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Link to="/notifications" className="cip-btn cip-btn-secondary cip-btn-sm">
                Notifications centre →
              </Link>
              <Link to="/settings/sync" className="cip-btn cip-btn-secondary cip-btn-sm">
                Offline &amp; sync centre →
              </Link>
            </div>
          </Card>

          <Card data-testid="settings-permissions-matrix">
            <SectionHeading title="Role permissions matrix (SET-03)" />
            <div className="cip-pub-table-wrap">
              <table className="cip-table cip-perm-matrix">
                <thead>
                  <tr>
                    <th>Capability</th>
                    <th>Owner</th>
                    <th>Admin</th>
                    <th>Member</th>
                    <th>Viewer</th>
                  </tr>
                </thead>
                <tbody>
                  {PERMISSIONS_MATRIX.map((row) => (
                    <tr key={row.capability}>
                      <td>{row.capability}</td>
                      <td className="mono small">{row.owner}</td>
                      <td className="mono small">{row.admin}</td>
                      <td className="mono small">{row.member}</td>
                      <td className="mono small">{row.viewer}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>

        <div className="cip-page-stack">
          <Card>
            <SectionHeading
              title="Members & access"
              action={
                canManage ? (
                  <Button variant="primary" size="md" onClick={() => setInviteOpen(true)}>
                    Invite member
                  </Button>
                ) : undefined
              }
            />

            {!canManage ? (
              <p className="small muted" style={{ margin: 0 }}>
                Only workspace owners or admins can view or manage workspace member assignments.
              </p>
            ) : loading && members.length === 0 ? (
              <p className="small muted">Loading workspace members...</p>
            ) : members.length === 0 ? (
              <p className="small muted">No workspace members listed.</p>
            ) : (
              <div className="stack">
                {members.map((m) => (
                  <div key={m.user_id} className="row-between" style={{ padding: '6px 0' }}>
                    <div className="row">
                      <span className="cip-device-monogram">{initials(m.display_name)}</span>
                      <div>
                        <strong className="small">{m.display_name}</strong>
                        <div className="small muted">{m.email}</div>
                      </div>
                    </div>

                    <div className="row">
                      <span className="small muted">{m.role}</span>
                      <StatusPill tone="success">Active</StatusPill>
                      {m.role !== 'owner' && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleRevoke(m.user_id)}
                        >
                          Revoke
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <DarkHighlightCard>
            <div className="cip-eyebrow" style={{ color: 'var(--cip-brand-300)' }}>
              WORKSPACE PREFERENCES
            </div>
            <div className="stack small" style={{ color: '#FFFFFF', marginTop: 10, gap: 6 }}>
              <div>Default storage: local media root</div>
              <div>Cloud collaboration: disabled</div>
              <div>Member invitations require owner or admin approval</div>
            </div>
          </DarkHighlightCard>
        </div>
      </div>

      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Add workspace member"
        subtitle="Assign a local user account email to this workspace with explicit RBAC role."
        footer={
          <>
            <Button variant="secondary" size="md" onClick={() => setInviteOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="invite-member-form"
              variant="primary"
              size="md"
              disabled={submitting || !newEmail.trim()}
            >
              {submitting ? 'Adding...' : 'Add member'}
            </Button>
          </>
        }
      >
        <form id="invite-member-form" className="form" onSubmit={(e) => void handleInvite(e)}>
          <TextField
            id={emailId}
            type="email"
            label="User email"
            placeholder="colleague@local.dev"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            required
          />
          <label htmlFor={roleId} className="small">
            Workspace role
            <select
              id={roleId}
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as AssignableWorkspaceRole)}
            >
              <option value="viewer">viewer</option>
              <option value="member">member</option>
              <option value="admin">admin</option>
            </select>
          </label>
        </form>
      </Modal>
    </div>
  );
}
