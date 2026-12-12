export interface BrandMarkProps {
  size?: number;
  variant?: 'forest' | 'inverted';
  className?: string;
}

/** Concentric optical emblem from Figma CIP / Brand foundation (2:43, 13:8). */
export function BrandMark({ size = 34, variant = 'forest', className }: BrandMarkProps) {
  const discFill = variant === 'inverted' ? '#FFFFFF' : '#21483C';
  const accentFill = variant === 'inverted' ? '#21483C' : '#B8C8B8';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 34 34"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle cx="17" cy="17" r="17" fill={discFill} />
      <circle cx="17" cy="17" r="8" stroke={accentFill} strokeWidth="2" />
      <circle cx="17" cy="17" r="3" fill={accentFill} />
    </svg>
  );
}

export function BrandLockup({
  size = 34,
  subtitle,
  variant = 'forest'
}: {
  size?: number;
  subtitle?: string;
  variant?: 'forest' | 'inverted';
}) {
  return (
    <div className="cip-brand-lockup">
      <BrandMark size={size} variant={variant} />
      <div className="cip-brand-text">
        <span className="cip-brand-wordmark">
          CAMERA
          <br />
          INTELLIGENCE
        </span>
        {subtitle && <span className="cip-brand-sub">{subtitle}</span>}
      </div>
    </div>
  );
}
