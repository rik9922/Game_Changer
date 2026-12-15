export interface BrandMarkProps {
  size?: number;
  variant?: 'forest' | 'inverted' | 'nav';
  className?: string;
}

const BLADE_ANGLES = [0, 60, 120, 180, 240, 300] as const;

function bladePath(idx: number): string {
  const cx = 32;
  const cy = 32;
  const outerR = 22;
  const innerR = 8.2;
  const baseDeg = idx * 60;
  const a0 = ((baseDeg - 15) * Math.PI) / 180;
  const a1 = ((baseDeg + 36) * Math.PI) / 180;
  const a2 = ((baseDeg + 42) * Math.PI) / 180;
  const a3 = ((baseDeg - 6) * Math.PI) / 180;
  const x0 = (cx + outerR * Math.cos(a0)).toFixed(2);
  const y0 = (cy + outerR * Math.sin(a0)).toFixed(2);
  const x1 = (cx + outerR * Math.cos(a1)).toFixed(2);
  const y1 = (cy + outerR * Math.sin(a1)).toFixed(2);
  const x2 = (cx + innerR * Math.cos(a2)).toFixed(2);
  const y2 = (cy + innerR * Math.sin(a2)).toFixed(2);
  const x3 = (cx + innerR * Math.cos(a3)).toFixed(2);
  const y3 = (cy + innerR * Math.sin(a3)).toFixed(2);
  return `M ${x0} ${y0} A ${outerR} ${outerR} 0 0 1 ${x1} ${y1} L ${x2} ${y2} A ${innerR} ${innerR} 0 0 0 ${x3} ${y3} Z`;
}

/** 6-blade optical aperture emblem from Phase 3 Redesign v2 (`BRAND-SYMBOL`). */
export function BrandMark({ size = 34, variant = 'forest', className }: BrandMarkProps) {
  const bladePrimary =
    variant === 'nav'
      ? 'var(--cip-nav-active-text)'
      : variant === 'inverted'
        ? 'var(--cip-text-on-nav)'
        : 'var(--cip-action-primary)';
  const bladeSecondary =
    variant === 'nav'
      ? 'var(--cip-text-on-nav)'
      : variant === 'inverted'
        ? 'var(--cip-action-primary-tint)'
        : 'var(--cip-text-primary)';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle
        cx="32"
        cy="32"
        r="25.2"
        stroke={bladeSecondary}
        strokeWidth="1.6"
        strokeOpacity="0.28"
      />
      {BLADE_ANGLES.map((_, idx) => (
        <path
          key={BLADE_ANGLES[idx]}
          d={bladePath(idx)}
          fill={idx % 2 === 0 ? bladePrimary : bladeSecondary}
        />
      ))}
      <circle cx="32" cy="32" r="3.2" fill={bladePrimary} />
    </svg>
  );
}

export function BrandLockup({
  size = 34,
  subtitle,
  variant = 'forest',
  compact = false
}: {
  size?: number;
  subtitle?: string;
  variant?: 'forest' | 'inverted' | 'nav';
  compact?: boolean;
}) {
  return (
    <div className="cip-brand-lockup">
      <BrandMark size={size} variant={variant} />
      {!compact && (
        <div className="cip-brand-text">
          <span
            className="cip-brand-wordmark"
            style={
              variant === 'nav' || variant === 'inverted'
                ? { color: 'var(--cip-text-on-nav)' }
                : undefined
            }
          >
            CAMERA
            <br />
            INTELLIGENCE
          </span>
          {subtitle && (
            <span
              className="cip-brand-sub"
              style={
                variant === 'nav' || variant === 'inverted'
                  ? { color: 'var(--cip-text-on-nav-muted)' }
                  : undefined
              }
            >
              {subtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
