import type { HTMLAttributes, ReactNode } from 'react';

export interface CardProps extends HTMLAttributes<HTMLElement> {
  children: ReactNode;
  padding?: 'compact' | 'default' | 'spacious';
}

export function Card({ children, padding = 'default', className = '', ...rest }: CardProps) {
  return (
    <section className={`cip-card cip-card-pad-${padding} ${className}`.trim()} {...rest}>
      {children}
    </section>
  );
}

export function DarkHighlightCard({
  children,
  className = '',
  ...rest
}: HTMLAttributes<HTMLElement> & { children: ReactNode }) {
  return (
    <section className={`cip-card-dark ${className}`.trim()} {...rest}>
      {children}
    </section>
  );
}

export interface MetricCardProps {
  label: string;
  value: string | number;
  detail?: string;
  detailTone?: 'success' | 'muted' | 'warning';
}

/** Shared KPI metric tile matching CIP / Metric Card (3:16) and Overview cards (13:49). */
export function MetricCard({ label, value, detail, detailTone = 'success' }: MetricCardProps) {
  return (
    <div className="cip-metric-card">
      <div className="cip-metric-label">{label}</div>
      <div className="cip-metric-value">{value}</div>
      {detail && <div className={`cip-metric-detail cip-detail-${detailTone}`}>{detail}</div>}
    </div>
  );
}

export interface PageHeaderProps {
  context?: string;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  badges?: ReactNode;
}

/** Page header matching Figma 27px Bold heading + 12px subtitle + 9px workspace eyebrow. */
export function PageHeader({ context, title, subtitle, actions, badges }: PageHeaderProps) {
  return (
    <div className="cip-page-header">
      <div className="cip-page-header-main">
        {context && <div className="cip-eyebrow">{context}</div>}
        <h1 className="cip-page-title">{title}</h1>
        {subtitle && <p className="cip-page-subtitle">{subtitle}</p>}
        {badges && <div className="cip-page-badges">{badges}</div>}
      </div>
      {actions && <div className="cip-page-actions">{actions}</div>}
    </div>
  );
}

export function SectionHeading({
  title,
  meta,
  action
}: {
  title: string;
  meta?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="cip-section-heading">
      <div className="cip-section-heading-left">
        <h2 className="cip-h2">{title}</h2>
        {meta}
      </div>
      {action && <div>{action}</div>}
    </div>
  );
}
