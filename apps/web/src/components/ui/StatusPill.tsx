import type { ReactNode } from 'react';

export type StatusTone =
  | 'success'
  | 'info'
  | 'violet'
  | 'warning'
  | 'danger'
  | 'neutral'
  | 'forest'
  | 'dark';

export interface StatusPillProps {
  tone?: StatusTone;
  dot?: boolean;
  children: ReactNode;
  className?: string;
  title?: string;
}

/** Semantic status badge supporting v2 Light + Dark semantic tones. */
export function StatusPill({
  tone = 'neutral',
  dot = false,
  children,
  className = '',
  title
}: StatusPillProps) {
  return (
    <span className={`cip-pill cip-pill-${tone} ${className}`.trim()} title={title}>
      {dot && <span className="cip-pill-dot" aria-hidden="true" />}
      <span>{children}</span>
    </span>
  );
}
