import type { ReactNode } from 'react';

export type IconName =
  | 'camera'
  | 'live-session'
  | 'task-pack'
  | 'model'
  | 'detection'
  | 'segmentation'
  | 'tracking'
  | 'calibration'
  | 'measurement'
  | 'datasets'
  | 'reports'
  | 'device'
  | 'transfer'
  | 'review'
  | 'admin'
  | 'security'
  | 'storage'
  | 'worker';

export interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
}

const ICON_PATHS: Record<IconName, ReactNode> = {
  camera: (
    <>
      <path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8z" />
      <circle cx="12" cy="12.5" r="3.5" />
    </>
  ),
  'live-session': (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
      <path d="M5.5 5.5a9.2 9.2 0 0 1 13 0M5.5 18.5a9.2 9.2 0 0 0 13 0" />
    </>
  ),
  'task-pack': (
    <>
      <path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5v-9z" />
      <path d="M4 7.5 12 12l8-4.5M12 12v9" />
    </>
  ),
  model: (
    <>
      <rect x="5" y="5" width="14" height="14" rx="2.5" />
      <path d="M9 9h6v6H9zM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3" />
    </>
  ),
  detection: (
    <>
      <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" />
      <rect x="8" y="8" width="8" height="8" rx="1" />
    </>
  ),
  segmentation: (
    <>
      <path d="M5 10c0-3 3-5 7-5s7 2 7 6-2.5 8-6 8-4-2-5.5-4S5 13 5 10z" />
      <circle cx="12" cy="11" r="2.2" />
    </>
  ),
  tracking: (
    <>
      <circle cx="7" cy="16" r="2" />
      <circle cx="13" cy="9" r="2" />
      <circle cx="18" cy="13" r="2" />
      <path d="M8.5 14.5 11.7 10.7M14.6 10.2l1.8 1.5" />
    </>
  ),
  calibration: (
    <>
      <path d="M4 4h16v16H4z" />
      <path d="M9.3 4v16M14.7 4v16M4 9.3h16M4 14.7h16" />
    </>
  ),
  measurement: (
    <>
      <path d="M4 15.5 15.5 4 20 8.5 8.5 20 4 15.5z" />
      <path d="M12.5 7 14 8.5M9.5 10 11 11.5M6.5 13 8 14.5" />
    </>
  ),
  datasets: (
    <>
      <ellipse cx="12" cy="6" rx="7" ry="2.8" />
      <path d="M5 6v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6" />
      <path d="M5 12v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-6" />
    </>
  ),
  reports: (
    <>
      <path d="M7 3h7l5 5v13a1 1 0 0 1-1 1H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
      <path d="M14 3v5h5M8.5 14h7M8.5 17.5h4.5" />
    </>
  ),
  device: (
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="2.2" />
      <path d="M11 18h2" />
    </>
  ),
  transfer: (
    <>
      <path d="M6 16a4 4 0 0 1 .4-7.9A5.5 5.5 0 0 1 17 9a3.5 3.5 0 0 1 1 6.9" />
      <path d="M12 19v-7M9.5 14.5 12 12l2.5 2.5" />
    </>
  ),
  review: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m8.8 12.2 2.2 2.2 4.5-4.7" />
    </>
  ),
  admin: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3h.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>
  ),
  security: (
    <>
      <path d="M12 3 5 6v5.5c0 4.5 3 8.5 7 9.5 4-1 7-5 7-9.5V6l-7-3z" />
      <path d="m9.5 12 1.8 1.8 3.4-3.6" />
    </>
  ),
  storage: (
    <>
      <rect x="3.5" y="4.5" width="17" height="6" rx="1.5" />
      <rect x="3.5" y="13.5" width="17" height="6" rx="1.5" />
      <circle cx="7" cy="7.5" r=".8" fill="currentColor" stroke="none" />
      <circle cx="7" cy="16.5" r=".8" fill="currentColor" stroke="none" />
    </>
  ),
  worker: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M8.5 9.5 11 12l-2.5 2.5M12.5 14.5h3.5" />
    </>
  )
};

export function Icon({ name, size = 16, className = '' }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {ICON_PATHS[name]}
    </svg>
  );
}
