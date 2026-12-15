import { Button, StatusPill } from '../components/ui/index.js';
import { LIVE_STATUS_CATALOG, type LiveStatusCode } from './liveSessionMachine.js';

export function LiveStatusStrip({
  statusCode,
  cameraActive,
  resolutionLabel,
  workerConnected,
  focusMode,
  onToggleFocus
}: {
  statusCode: LiveStatusCode;
  cameraActive: boolean;
  resolutionLabel: string | null;
  workerConnected: boolean;
  focusMode: boolean;
  onToggleFocus: () => void;
}) {
  const desc = LIVE_STATUS_CATALOG[statusCode];

  return (
    <output className="cip-live-status-strip" aria-live="polite" data-testid="live-status-strip">
      <div className="cip-live-status-left">
        <StatusPill tone={desc.tone} dot title={desc.meaning}>
          <span aria-hidden="true">{desc.glyph}</span> {desc.label}
        </StatusPill>

        <StatusPill tone={cameraActive ? 'success' : 'neutral'}>
          {cameraActive
            ? `HARDWARE CAM ON${resolutionLabel ? ` · ${resolutionLabel}` : ''}`
            : 'CAMERA OFF'}
        </StatusPill>

        <StatusPill tone={workerConnected ? 'info' : 'neutral'}>
          {workerConnected ? 'Local Workstation Node' : 'Browser Preview Only'}
        </StatusPill>

        <StatusPill tone="neutral">Frames Ephemeral (Not Saved)</StatusPill>
      </div>

      <div className="cip-live-status-right">
        <Button
          variant={focusMode ? 'primary' : 'secondary'}
          size="sm"
          aria-pressed={focusMode}
          onClick={onToggleFocus}
          data-testid="live-focus-toggle"
        >
          {focusMode ? 'Exit Focus (F)' : 'Focus Mode (F)'}
        </Button>
      </div>
    </output>
  );
}
