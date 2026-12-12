import { type FormEvent, useId, useState } from 'react';
import {
  Button,
  ErrorAlert,
  InfoBanner,
  Modal,
  StatusPill,
  TextField
} from '../components/ui/index.js';

export type LegalDocTopic = 'terms' | 'privacy' | 'help' | 'recovery' | null;

export function PublicInfoModal({
  topic,
  onClose
}: {
  topic: LegalDocTopic;
  onClose: () => void;
}) {
  if (!topic) return null;

  const copy: Record<Exclude<LegalDocTopic, null>, { title: string; body: string[] }> = {
    terms: {
      title: 'Local Node Operating Terms',
      body: [
        'Camera Intelligence runs as a self-hosted, local-first node on your machine and private LAN.',
        'All captured original images, derivatives, calibration profiles, and analysis provenance remain under your local storage root unless explicitly exported by an authorized user.'
      ]
    },
    privacy: {
      title: 'Local-First Privacy & Retention',
      body: [
        'Media uploads are verified locally via SHA-256 and ffprobe/Pillow probing and never leave your machine.',
        'Source media enters dataset curation only when explicitly authorized per project/session/asset and not marked ephemeral.'
      ]
    },
    help: {
      title: 'Operator Help & Local Diagnostics',
      body: [
        'Ensure PostgreSQL, the Fastify API server (port 4000), and the Python Vision Worker are running before running analysis jobs.',
        'Mobile pairing over LAN requires HTTPS or localhost trust so WebRTC getUserMedia permissions can be granted by mobile browsers.'
      ]
    },
    recovery: {
      title: 'Local Account Password Recovery',
      body: [
        'Because Camera Intelligence operates offline without an external email/SMTP service, password resets are performed directly on the local node.',
        'Run `pnpm auth:reset-password` from the project root on the host machine, or ask a workspace owner/admin to update access.'
      ]
    }
  };

  const doc = copy[topic];

  return (
    <Modal
      open={Boolean(topic)}
      onClose={onClose}
      title={doc.title}
      footer={
        <Button variant="primary" size="md" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="stack">
        {doc.body.map((p) => (
          <p key={p} style={{ margin: 0, color: 'var(--cip-ink-700)', lineHeight: 1.55 }}>
            {p}
          </p>
        ))}
      </div>
    </Modal>
  );
}

const AUTH_PARTICLES: Array<{ id: string; cx: number; cy: number; r: number; fill: string }> = [
  { id: '0-0', cx: 34, cy: 34, r: 6, fill: '#B6C7B5' },
  { id: '0-1', cx: 34, cy: 82, r: 6, fill: '#91A990' },
  { id: '0-2', cx: 34, cy: 130, r: 6, fill: '#B6C7B5' },
  { id: '0-3', cx: 34, cy: 178, r: 6, fill: '#91A990' },
  { id: '1-0', cx: 84, cy: 34, r: 6, fill: '#91A990' },
  { id: '1-1', cx: 84, cy: 82, r: 6.5, fill: '#B6C7B5' },
  { id: '1-2', cx: 84, cy: 130, r: 7, fill: '#91A990' },
  { id: '1-3', cx: 84, cy: 178, r: 7.5, fill: '#B6C7B5' },
  { id: '2-0', cx: 134, cy: 34, r: 6, fill: '#B6C7B5' },
  { id: '2-1', cx: 134, cy: 82, r: 7, fill: '#91A990' },
  { id: '2-2', cx: 134, cy: 130, r: 8, fill: '#B6C7B5' },
  { id: '2-3', cx: 134, cy: 178, r: 9, fill: '#91A990' },
  { id: '3-0', cx: 184, cy: 34, r: 6, fill: '#91A990' },
  { id: '3-1', cx: 184, cy: 82, r: 7.5, fill: '#B6C7B5' },
  { id: '3-2', cx: 184, cy: 130, r: 9, fill: '#91A990' },
  { id: '3-3', cx: 184, cy: 178, r: 6.5, fill: '#B6C7B5' },
  { id: '4-0', cx: 234, cy: 34, r: 6, fill: '#B6C7B5' },
  { id: '4-1', cx: 234, cy: 82, r: 8, fill: '#91A990' },
  { id: '4-2', cx: 234, cy: 130, r: 6, fill: '#B6C7B5' },
  { id: '4-3', cx: 234, cy: 178, r: 8, fill: '#91A990' }
];

const HERO_PARTICLES: Array<{ id: string; cx: number; cy: number; r: number; fill: string }> = [
  { id: 'h-0-0', cx: 38, cy: 40, r: 4, fill: '#A9B8A5' },
  { id: 'h-0-1', cx: 48, cy: 81, r: 5.5, fill: '#8EA38F' },
  { id: 'h-0-2', cx: 41, cy: 121, r: 7, fill: '#8EA38F' },
  { id: 'h-0-3', cx: 50, cy: 162, r: 8.5, fill: '#C5CEC1' },
  { id: 'h-0-4', cx: 44, cy: 202, r: 10, fill: '#8EA38F' },
  { id: 'h-0-5', cx: 47, cy: 241, r: 5, fill: '#A9B8A5' },
  { id: 'h-1-0', cx: 86, cy: 48, r: 7.5, fill: '#8EA38F' },
  { id: 'h-1-1', cx: 95, cy: 89, r: 9, fill: '#8EA38F' },
  { id: 'h-1-2', cx: 82, cy: 124, r: 4, fill: '#C5CEC1' },
  { id: 'h-1-3', cx: 92, cy: 165, r: 5.5, fill: '#8EA38F' },
  { id: 'h-1-4', cx: 85, cy: 204, r: 7, fill: '#A9B8A5' },
  { id: 'h-1-5', cx: 95, cy: 245, r: 8.5, fill: '#C5CEC1' },
  { id: 'h-2-0', cx: 127, cy: 50, r: 4.5, fill: '#8EA38F' },
  { id: 'h-2-1', cx: 136, cy: 91, r: 6, fill: '#C5CEC1' },
  { id: 'h-2-2', cx: 130, cy: 132, r: 7.5, fill: '#8EA38F' },
  { id: 'h-2-3', cx: 139, cy: 172, r: 9, fill: '#A9B8A5' },
  { id: 'h-2-4', cx: 126, cy: 206, r: 4, fill: '#C5CEC1' },
  { id: 'h-2-5', cx: 136, cy: 247, r: 5.5, fill: '#8EA38F' },
  { id: 'h-3-0', cx: 174, cy: 44, r: 8, fill: '#C5CEC1' },
  { id: 'h-3-1', cx: 184, cy: 85, r: 9.5, fill: '#8EA38F' },
  { id: 'h-3-2', cx: 171, cy: 119, r: 4.5, fill: '#A9B8A5' },
  { id: 'h-3-3', cx: 180, cy: 160, r: 6, fill: '#C5CEC1' },
  { id: 'h-3-4', cx: 174, cy: 200, r: 7.5, fill: '#8EA38F' },
  { id: 'h-3-5', cx: 183, cy: 240, r: 9, fill: '#8EA38F' },
  { id: 'h-4-0', cx: 215, cy: 46, r: 5, fill: '#8EA38F' },
  { id: 'h-4-1', cx: 225, cy: 87, r: 6.5, fill: '#A9B8A5' },
  { id: 'h-4-2', cx: 218, cy: 127, r: 8, fill: '#C5CEC1' },
  { id: 'h-4-3', cx: 228, cy: 168, r: 9.5, fill: '#8EA38F' },
  { id: 'h-4-4', cx: 215, cy: 202, r: 4.5, fill: '#8EA38F' },
  { id: 'h-4-5', cx: 224, cy: 242, r: 6, fill: '#C5CEC1' },
  { id: 'h-5-0', cx: 263, cy: 55, r: 8.5, fill: '#A9B8A5' },
  { id: 'h-5-1', cx: 272, cy: 95, r: 10, fill: '#C5CEC1' },
  { id: 'h-5-2', cx: 259, cy: 129, r: 5, fill: '#8EA38F' },
  { id: 'h-5-3', cx: 269, cy: 170, r: 6.5, fill: '#8EA38F' },
  { id: 'h-5-4', cx: 262, cy: 210, r: 8, fill: '#C5CEC1' },
  { id: 'h-5-5', cx: 272, cy: 251, r: 9.5, fill: '#A9B8A5' },
  { id: 'h-6-0', cx: 304, cy: 42, r: 5.5, fill: '#C5CEC1' },
  { id: 'h-6-1', cx: 313, cy: 82, r: 7, fill: '#8EA38F' },
  { id: 'h-6-2', cx: 307, cy: 123, r: 8.5, fill: '#8EA38F' },
  { id: 'h-6-3', cx: 316, cy: 163, r: 10, fill: '#C5CEC1' },
  { id: 'h-6-4', cx: 303, cy: 197, r: 5, fill: '#A9B8A5' },
  { id: 'h-6-5', cx: 313, cy: 238, r: 6.5, fill: '#8EA38F' },
  { id: 'h-7-0', cx: 351, cy: 50, r: 9, fill: '#8EA38F' },
  { id: 'h-7-1', cx: 354, cy: 84, r: 4, fill: '#8EA38F' },
  { id: 'h-7-2', cx: 348, cy: 125, r: 5.5, fill: '#C5CEC1' },
  { id: 'h-7-3', cx: 357, cy: 165, r: 7, fill: '#A9B8A5' },
  { id: 'h-7-4', cx: 351, cy: 206, r: 8.5, fill: '#8EA38F' },
  { id: 'h-7-5', cx: 360, cy: 246, r: 10, fill: '#C5CEC1' }
];

export function HeroSampleCanvasSvg() {
  return (
    <svg
      viewBox="0 0 382 290"
      width="100%"
      height="100%"
      role="img"
      aria-label="Illustrative calibrated particle detection canvas"
      style={{ display: 'block', borderRadius: 9, background: '#DDE4DB' }}
    >
      {HERO_PARTICLES.map((p) => (
        <circle key={p.id} cx={p.cx} cy={p.cy} r={p.r} fill={p.fill} />
      ))}
      <rect
        x="80"
        y="75"
        width="90"
        height="72"
        rx="8"
        fill="none"
        stroke="#4C7892"
        strokeWidth="1.2"
      />
      <rect
        x="216"
        y="144"
        width="100"
        height="84"
        rx="8"
        fill="none"
        stroke="#347A58"
        strokeWidth="1.2"
      />
      <line x1="34" y1="261" x2="320" y2="261" stroke="#21483C" strokeWidth="2" />
      <circle cx="34" cy="261" r="6" fill="#21483C" />
      <circle cx="320" cy="261" r="6" fill="#21483C" />
      <rect x="130" y="234" width="90" height="27" rx="13.5" fill="#FFFFFF" />
      <text
        x="175"
        y="251"
        textAnchor="middle"
        fill="#21483C"
        fontSize="11"
        fontWeight="600"
        fontFamily="Geist Mono Variable, monospace"
      >
        3.42 mm
      </text>
    </svg>
  );
}

export function AuthSamplePreviewCard() {
  return (
    <div className="cip-auth-preview-frame">
      <div className="cip-auth-particle-well">
        <svg
          viewBox="0 0 300 250"
          width="100%"
          height="100%"
          role="img"
          aria-label="Source sample visual evidence illustration"
          style={{ display: 'block' }}
        >
          {AUTH_PARTICLES.map((p) => (
            <circle key={p.id} cx={p.cx} cy={p.cy} r={p.r} fill={p.fill} />
          ))}
        </svg>
      </div>
      <div className="cip-auth-verified-card">
        <div className="cip-eyebrow">SOURCE</div>
        <div className="cip-auth-verified-title">
          Verified
          <br />
          asset
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 14 }}>
          <StatusPill tone="success">SHA-256</StatusPill>
          <StatusPill tone="info">ORIGINAL</StatusPill>
        </div>
      </div>
    </div>
  );
}

export function MiniWorkspacePreviewArtwork({
  projectCount,
  taskPackCount
}: {
  projectCount: number;
  taskPackCount: number;
}) {
  return (
    <div className="cip-setup-mini-app" aria-hidden="true">
      <div className="cip-setup-mini-sidebar">
        <div className="cip-setup-mini-dot" />
        <div className="cip-setup-mini-pill" />
        <div className="cip-setup-mini-pill active" />
        <div className="cip-setup-mini-pill" />
        <div className="cip-setup-mini-pill" />
        <div className="cip-setup-mini-pill" />
      </div>
      <div className="cip-setup-mini-canvas">
        <div className="cip-setup-mini-heading">Overview</div>
        <div className="cip-setup-mini-metrics">
          <div className="cip-setup-mini-metric">
            <div className="cip-setup-mini-metric-val">{String(projectCount).padStart(2, '0')}</div>
          </div>
          <div className="cip-setup-mini-metric">
            <div className="cip-setup-mini-metric-val">
              {String(taskPackCount).padStart(2, '0')}
            </div>
          </div>
          <div className="cip-setup-mini-metric">
            <div className="cip-setup-mini-metric-val">LOCAL</div>
          </div>
        </div>
        <div className="cip-setup-mini-chart-title">Recent activity</div>
        <div className="cip-setup-mini-bars">
          {[20, 33, 46, 59, 72, 85, 98, 21].map((h, idx) => (
            <div
              key={String(idx)}
              className={`cip-setup-mini-bar ${idx === 5 ? 'highlight' : ''}`.trim()}
              style={{ height: `${h}%` }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function InlineAuthPasswordField({
  id,
  name,
  label,
  placeholder,
  value,
  onChange,
  autoComplete,
  minLength,
  required
}: {
  id: string;
  name: string;
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  minLength?: number;
  required?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="cip-field">
      <label htmlFor={id} className="cip-field-label">
        {label}
      </label>
      <div className="cip-password-wrap">
        <input
          id={id}
          name={name}
          type={visible ? 'text' : 'password'}
          className="cip-input cip-input-lg"
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          minLength={minLength}
          required={required}
        />
        <button
          type="button"
          className="cip-password-toggle"
          onClick={() => setVisible((prev) => !prev)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
    </div>
  );
}

export function NodeOfflineInlineBanner({
  healthError,
  onRetry
}: {
  healthError: string | null;
  onRetry: () => void;
}) {
  if (!healthError) return null;
  return (
    <ErrorAlert
      title="Local node unreachable"
      message={healthError}
      onRetry={onRetry}
      retryLabel="Retry health check"
    />
  );
}

export function WorkspaceSetupNoticeBanner() {
  return (
    <InfoBanner tone="info" title="Local node already initialized">
      This local node already has a registered owner. Public registration is disabled by local
      security policy; sign in or ask a workspace owner/admin to add your account.
    </InfoBanner>
  );
}

export function usePublicFormIds(prefix: string) {
  const base = useId();
  return {
    emailId: `${prefix}-email-${base}`,
    passwordId: `${prefix}-password-${base}`,
    nameId: `${prefix}-name-${base}`,
    workspaceId: `${prefix}-workspace-${base}`
  };
}

export type SetupHandler = (e: FormEvent) => void;
