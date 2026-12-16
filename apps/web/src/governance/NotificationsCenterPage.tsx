import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import {
  Button,
  Card,
  EmptyState,
  PageHeader,
  SectionHeading,
  StatusPill,
  Tabs,
  useNotifications
} from '../components/ui/index.js';
import { useStudio } from '../studio/StudioContext.js';
import { SettingsSubNav } from './SettingsSubNav.js';

type FilterSeverity = 'all' | 'danger' | 'warning' | 'info' | 'success';

/** SET-06 · Notification centre (`/notifications`). */
export function NotificationsCenterPage() {
  const { items, unreadCount, markAllRead, clearAll } = useNotifications();
  const { readyState, nodeInfo, healthError, browserOffline, offlinePendingCount } = useStudio();

  const [filter, setFilter] = useState<FilterSeverity>('all');

  const workerReady = Boolean(nodeInfo?.capabilities.vision_worker_connected);

  const systemAlerts = useMemo(() => {
    const alerts: Array<{
      id: string;
      title: string;
      detail: string;
      severity: 'danger' | 'warning' | 'info' | 'success';
      href?: '/settings/node' | '/settings/sync';
    }> = [];

    if (healthError) {
      alerts.push({
        id: 'sys-node-offline',
        title: 'Local Processing Node Offline',
        detail: 'API readiness check failed. Check Fastify API and PostgreSQL service health.',
        severity: 'danger',
        href: '/settings/node'
      });
    } else if (!workerReady) {
      alerts.push({
        id: 'sys-worker-idle',
        title: 'Python Vision Worker Disconnected',
        detail:
          'Start `vision_worker` to run automated quarantine probes, analysis jobs, and training.',
        severity: 'warning',
        href: '/settings/node'
      });
    } else if (readyState?.status === 'ready') {
      alerts.push({
        id: 'sys-node-healthy',
        title: 'Local Processing Node Healthy',
        detail: 'PostgreSQL, filesystem quarantine custody, and Python vision worker connected.',
        severity: 'success',
        href: '/settings/node'
      });
    }

    if (browserOffline || offlinePendingCount > 0) {
      alerts.push({
        id: 'sys-offline-sync',
        title: browserOffline ? 'Browser Offline Mode Active' : 'Pending Offline Sync Queue',
        detail: `${offlinePendingCount} local draft/outbox operation(s) stored safely in IndexedDB.`,
        severity: 'warning',
        href: '/settings/sync'
      });
    }

    return alerts;
  }, [browserOffline, healthError, offlinePendingCount, readyState?.status, workerReady]);

  const filteredItems = useMemo(() => {
    if (filter === 'all') return items;
    return items.filter((item) => item.severity === filter);
  }, [filter, items]);

  const filteredAlerts = useMemo(() => {
    if (filter === 'all') return systemAlerts;
    return systemAlerts.filter((a) => a.severity === filter);
  }, [filter, systemAlerts]);

  return (
    <div className="cip-page-stack" data-testid="notifications-center-page">
      <PageHeader
        context="GOVERNANCE & SETTINGS (SET-06)"
        title="Notification centre"
        subtitle="Inspect live workspace alerts, worker readiness signals, offline sync notices, and recent activity feed items."
        badges={
          <StatusPill tone={unreadCount > 0 ? 'warning' : 'success'}>
            {unreadCount} unread
          </StatusPill>
        }
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={unreadCount === 0}
              onClick={markAllRead}
            >
              Mark all read
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={items.length === 0}
              onClick={clearAll}
            >
              Clear feed
            </Button>
          </>
        }
      />

      <SettingsSubNav />

      <div className="cip-card cip-card-pad-compact">
        <Tabs
          activeId={filter}
          onChange={(id) => setFilter(id as FilterSeverity)}
          ariaLabel="Filter notifications by severity"
          items={[
            { id: 'all', label: 'All', count: items.length + systemAlerts.length },
            { id: 'danger', label: 'Critical' },
            { id: 'warning', label: 'Warnings' },
            { id: 'info', label: 'Info' },
            { id: 'success', label: 'Success' }
          ]}
        />
      </div>

      <Card>
        <SectionHeading
          title={`Live system alerts (${filteredAlerts.length})`}
          action={
            <Link to="/settings/node" className="cip-btn cip-btn-secondary cip-btn-sm">
              Node diagnostics →
            </Link>
          }
        />
        {filteredAlerts.length === 0 ? (
          <EmptyState
            title="No system alerts in this filter"
            description="All workspace subsystems are operating cleanly for the selected severity filter."
          />
        ) : (
          <div className="stack" style={{ gap: 10 }}>
            {filteredAlerts.map((alert) => (
              <div key={alert.id} className="cip-pack-readiness-row">
                <div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <StatusPill tone={alert.severity}>{alert.severity.toUpperCase()}</StatusPill>
                    <strong style={{ fontSize: 13 }}>{alert.title}</strong>
                  </div>
                  <p className="small muted" style={{ margin: '4px 0 0 0' }}>
                    {alert.detail}
                  </p>
                </div>
                {alert.href && (
                  <Link to={alert.href} className="cip-btn cip-btn-secondary cip-btn-sm">
                    Inspect →
                  </Link>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <SectionHeading
          title={`Activity & operator feed (${filteredItems.length})`}
          action={
            <Link to="/settings/sync" className="cip-btn cip-btn-secondary cip-btn-sm">
              Offline &amp; sync centre →
            </Link>
          }
        />
        {filteredItems.length === 0 ? (
          <EmptyState
            title="No notifications in feed"
            description="Events triggered during capture, live analysis, uploads, and approvals appear here automatically."
          />
        ) : (
          <div className="stack" style={{ gap: 10 }}>
            {filteredItems.map((item) => (
              <div key={item.id} className="cip-pack-readiness-row">
                <div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <StatusPill tone={item.severity}>{item.severity.toUpperCase()}</StatusPill>
                    <strong style={{ fontSize: 13 }}>{item.title}</strong>
                    {!item.read && <StatusPill tone="info">UNREAD</StatusPill>}
                  </div>
                  {item.message && (
                    <p className="small muted" style={{ margin: '4px 0 0 0' }}>
                      {item.message}
                    </p>
                  )}
                </div>
                <span className="small muted mono">{item.createdAt.slice(11, 19)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
