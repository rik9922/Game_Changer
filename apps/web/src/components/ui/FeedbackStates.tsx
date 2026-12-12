import type { ReactNode } from 'react';
import { Button } from './Button.js';

export function LoadingState({ message = 'Loading...' }: { message?: string }) {
  return (
    <output className="cip-state-box cip-state-loading" aria-live="polite">
      <span className="cip-spinner" aria-hidden="true" />
      <span>{message}</span>
    </output>
  );
}

export function EmptyState({
  title,
  description,
  action
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="cip-state-box cip-state-empty">
      <div className="cip-state-title">{title}</div>
      {description && <p className="cip-state-desc">{description}</p>}
      {action && <div className="cip-state-action">{action}</div>}
    </div>
  );
}

export function ErrorAlert({
  title,
  message,
  onRetry,
  retryLabel = 'Retry'
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="cip-banner cip-banner-danger" role="alert">
      <div className="cip-banner-body">
        {title && <strong className="cip-banner-title">{title}</strong>}
        <span>{message}</span>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {retryLabel}
        </Button>
      )}
    </div>
  );
}

export function InfoBanner({
  tone = 'neutral',
  title,
  children,
  action
}: {
  tone?: 'neutral' | 'info' | 'warning' | 'success' | 'danger';
  title?: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className={`cip-banner cip-banner-${tone}`}>
      <div className="cip-banner-body">
        {title && <strong className="cip-banner-title">{title}</strong>}
        <div>{children}</div>
      </div>
      {action && <div>{action}</div>}
    </div>
  );
}
