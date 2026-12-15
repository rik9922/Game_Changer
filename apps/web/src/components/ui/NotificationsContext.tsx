import { type ReactNode, createContext, useCallback, useContext, useMemo, useState } from 'react';
import { Button } from './Button.js';
import { EmptyState } from './FeedbackStates.js';
import { Drawer } from './ModalDrawer.js';
import { StatusPill, type StatusTone } from './StatusPill.js';

export type NotificationSeverity = 'info' | 'success' | 'warning' | 'danger';

export interface NotificationItem {
  id: string;
  title: string;
  message?: string;
  severity: NotificationSeverity;
  createdAt: string;
  read: boolean;
}

interface NotificationsContextValue {
  items: NotificationItem[];
  toasts: NotificationItem[];
  unreadCount: number;
  notify: (input: { title: string; message?: string; severity?: NotificationSeverity }) => string;
  dismissToast: (id: string) => void;
  markAllRead: () => void;
  clearAll: () => void;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

function severityToTone(severity: NotificationSeverity): StatusTone {
  return severity;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [toasts, setToasts] = useState<NotificationItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback(
    (input: { title: string; message?: string; severity?: NotificationSeverity }) => {
      const id = `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const entry: NotificationItem = {
        id,
        title: input.title,
        message: input.message,
        severity: input.severity ?? 'info',
        createdAt: new Date().toISOString(),
        read: false
      };
      setItems((prev) => [entry, ...prev].slice(0, 50));
      setToasts((prev) => [entry, ...prev].slice(0, 4));
      return id;
    },
    []
  );

  const markAllRead = useCallback(() => {
    setItems((prev) => prev.map((item) => (item.read ? item : { ...item, read: true })));
  }, []);

  const clearAll = useCallback(() => {
    setItems([]);
    setToasts([]);
  }, []);

  const unreadCount = useMemo(
    () => items.reduce((acc, item) => acc + (item.read ? 0 : 1), 0),
    [items]
  );

  const value = useMemo(
    () => ({
      items,
      toasts,
      unreadCount,
      notify,
      dismissToast,
      markAllRead,
      clearAll
    }),
    [items, toasts, unreadCount, notify, dismissToast, markAllRead, clearAll]
  );

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotifications(): NotificationsContextValue {
  const ctx = useContext(NotificationsContext);
  if (!ctx) {
    return {
      items: [],
      toasts: [],
      unreadCount: 0,
      notify: () => 'noop',
      dismissToast: () => undefined,
      markAllRead: () => undefined,
      clearAll: () => undefined
    };
  }
  return ctx;
}

export function ToastViewport() {
  const { toasts, dismissToast } = useNotifications();
  if (toasts.length === 0) return null;

  return (
    <section
      className="cip-toast-viewport"
      aria-live="polite"
      aria-label="Live operational notifications"
      data-testid="toast-viewport"
    >
      {toasts.map((toast) => (
        <output key={toast.id} className={`cip-toast cip-toast-${toast.severity}`}>
          <div className="cip-toast-main">
            <div className="cip-toast-head">
              <StatusPill tone={severityToTone(toast.severity)} dot>
                {toast.severity.toUpperCase()}
              </StatusPill>
              <strong className="cip-toast-title">{toast.title}</strong>
            </div>
            {toast.message && <p className="cip-toast-message">{toast.message}</p>}
          </div>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Dismiss notification: ${toast.title}`}
            onClick={() => dismissToast(toast.id)}
          >
            ✕
          </Button>
        </output>
      ))}
    </section>
  );
}

export function NotificationsDrawer({
  open,
  onClose,
  systemAlerts = []
}: {
  open: boolean;
  onClose: () => void;
  systemAlerts?: Array<{ id: string; title: string; detail: string; tone: StatusTone }>;
}) {
  const { items, markAllRead, clearAll } = useNotifications();

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Notifications & Node Alerts"
      subtitle="Runtime events, offline sync status, and governance notices"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={markAllRead} disabled={items.length === 0}>
            Mark all read
          </Button>
          <Button variant="ghost" size="sm" onClick={clearAll} disabled={items.length === 0}>
            Clear history
          </Button>
        </>
      }
    >
      <div className="stack" style={{ gap: '12px' }}>
        {systemAlerts.map((alert) => (
          <div key={alert.id} className="cip-card" style={{ padding: '12px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8
              }}
            >
              <strong style={{ fontSize: 13 }}>{alert.title}</strong>
              <StatusPill tone={alert.tone} dot>
                LIVE STATE
              </StatusPill>
            </div>
            <p className="cip-page-subtitle" style={{ marginTop: 4 }}>
              {alert.detail}
            </p>
          </div>
        ))}

        {items.length === 0 && systemAlerts.length === 0 ? (
          <EmptyState
            title="No recent notifications"
            description="Session lifecycle alerts, local worker warnings, and completed job events appear here."
          />
        ) : (
          items.map((item) => (
            <div key={item.id} className="cip-card" style={{ padding: '12px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8
                }}
              >
                <StatusPill tone={severityToTone(item.severity)} dot>
                  {item.severity.toUpperCase()}
                </StatusPill>
                <span className="small muted mono">{item.createdAt.slice(11, 19)} UTC</span>
              </div>
              <div style={{ fontWeight: 600, fontSize: 13, marginTop: 6 }}>{item.title}</div>
              {item.message && (
                <p className="cip-page-subtitle" style={{ marginTop: 2 }}>
                  {item.message}
                </p>
              )}
            </div>
          ))
        )}
      </div>
    </Drawer>
  );
}
