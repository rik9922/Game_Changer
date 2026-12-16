import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Card, PageHeader, StatusPill } from '../components/ui/index.js';
import { useStudio } from '../studio/StudioContext.js';

export function AdminAccessGate({ children }: { children: ReactNode }) {
  const { selectedWorkspace } = useStudio();
  const isAuthorized = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';

  if (!isAuthorized) {
    return (
      <div className="cip-page-stack" data-testid="admin-access-denied">
        <PageHeader
          context="ADMINISTRATION · ACCESS RESTRICTED (ADM-01)"
          title="Administrator role required"
          subtitle="This console is restricted to workspace owners and administrators. Standard members and viewers receive 403 FORBIDDEN on /api/v1/admin/* endpoints."
          badges={
            <StatusPill tone="danger">
              ROLE: {selectedWorkspace?.role.toUpperCase() ?? 'UNAUTHORIZED'}
            </StatusPill>
          }
          actions={
            <Link to="/overview" className="cip-btn cip-btn-primary cip-btn-md">
              Return to Overview
            </Link>
          }
        />

        <Card>
          <p className="small muted" style={{ margin: 0 }}>
            Request workspace administrator or owner delegation if you need access to resource slot
            controls, global device revocation, or audit exploration.
          </p>
        </Card>
      </div>
    );
  }

  return <>{children}</>;
}
