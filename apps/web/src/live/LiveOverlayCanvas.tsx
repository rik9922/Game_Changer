import { StatusPill } from '../components/ui/index.js';
import {
  type LiveDetectionBox,
  type LiveTelemetryMetrics,
  isOverlayStale
} from './liveSessionMachine.js';

export function LiveOverlayCanvas({
  detections,
  metrics
}: {
  detections: LiveDetectionBox[];
  metrics: LiveTelemetryMetrics;
}) {
  const stale = isOverlayStale(metrics.resultAgeMs, metrics.staleAfterMs);
  const ageSec = metrics.resultAgeMs !== null ? (metrics.resultAgeMs / 1000).toFixed(1) : null;

  return (
    <div
      className={`cip-live-overlay-layer ${stale ? 'stale' : ''}`.trim()}
      data-testid="live-overlay-canvas"
      aria-label="Live inference overlay canvas"
    >
      <div className="cip-live-overlay-top-badges">
        {metrics.sourceMode === 'labelled_ui_harness' && (
          <StatusPill tone="violet" dot>
            UI HARNESS TEST EVENT · NOT LIVE INFERENCE
          </StatusPill>
        )}
        {stale && ageSec && (
          <StatusPill tone="warning" dot>
            Stale: {ageSec}s ago
          </StatusPill>
        )}
        {metrics.trackingDegraded && (
          <StatusPill
            tone="warning"
            dot
            title={
              metrics.degradationReasons?.length
                ? metrics.degradationReasons.join(', ')
                : 'Tracking stability degraded due to quality, pan, or frame drops'
            }
          >
            Tracking Degraded
          </StatusPill>
        )}
        {metrics.coordinateSpace === 'planar_mm' ? (
          <StatusPill tone="success">
            Calibrated Planar mm (±{metrics.uncertaintyMm ?? 0.08} mm)
          </StatusPill>
        ) : metrics.coordinateSpace === 'calibrated_um' ? (
          <StatusPill tone="success">Calibrated Stage Micrometer (um)</StatusPill>
        ) : (
          <StatusPill tone="neutral">Pixel Geometry (px · Uncalibrated)</StatusPill>
        )}
      </div>

      {metrics.abstained && (
        <div className="cip-live-abstention-banner" data-testid="live-abstention-banner">
          <StatusPill tone="warning" dot>
            Insufficient Evidence / Quality Gate
          </StatusPill>
          <span>
            {metrics.qualityWarnings.length > 0
              ? `Warnings: ${metrics.qualityWarnings.join(', ')}`
              : 'Quality threshold unmet — detections suppressed honestly.'}
          </span>
        </div>
      )}

      {!metrics.abstained &&
        detections.map((box) => {
          const [x, y, w, h] = box.bboxNorm;
          const unitTag =
            box.diameterMm !== null
              ? `${box.diameterMm.toFixed(2)} mm`
              : typeof box.diameterUm === 'number'
                ? `${box.diameterUm.toFixed(1)} µm`
                : `${box.areaPx} px²`;
          const scoreLabel =
            box.confidenceKind === 'calibrated'
              ? `${Math.round(box.confidence * 100)}% cal`
              : `${Math.round(box.confidence * 100)}% heuristic`;

          return (
            <div
              key={`${box.trackId}-${box.label}`}
              className={`cip-live-bbox cip-live-bbox-${box.category}`}
              style={{
                left: `${Math.max(0, Math.min(92, x * 100))}%`,
                top: `${Math.max(0, Math.min(90, y * 100))}%`,
                width: `${Math.max(6, Math.min(90, w * 100))}%`,
                height: `${Math.max(6, Math.min(90, h * 100))}%`
              }}
              data-testid={`live-bbox-${box.trackId}`}
            >
              <span className={`cip-live-bbox-tag cip-live-bbox-tag-${box.category}`}>
                <strong className="mono">#{box.trackId}</strong> {box.label} · {scoreLabel} ·{' '}
                <span className="mono">{unitTag}</span>
              </span>
            </div>
          );
        })}
    </div>
  );
}
