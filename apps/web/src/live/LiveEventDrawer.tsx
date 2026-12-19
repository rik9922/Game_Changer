import { Link } from '@tanstack/react-router';
import { Button, Drawer, StatusPill } from '../components/ui/index.js';
import type { LiveTimelineEvent } from './liveSessionMachine.js';

export function LiveEventDrawer({
  event,
  projectId,
  onClose
}: {
  event: LiveTimelineEvent | null;
  projectId: string | null;
  onClose: () => void;
}) {
  if (!event) return null;

  const badgeTone =
    event.severity === 'danger'
      ? 'danger'
      : event.severity === 'warning'
        ? 'warning'
        : event.severity === 'success'
          ? 'success'
          : 'info';

  return (
    <Drawer
      open={Boolean(event)}
      onClose={onClose}
      title={event.title}
      subtitle={`Seq #${event.seq} · Elapsed ${event.elapsedSec}s · ${event.timestampIso}`}
      footer={
        <Button variant="primary" size="md" onClick={onClose}>
          Close Event Inspector
        </Button>
      }
    >
      <div className="stack" style={{ gap: 14 }} data-testid="live-event-drawer">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <StatusPill tone={badgeTone} dot>
            {event.kind.toUpperCase()}
          </StatusPill>
          {event.isHarnessTest && (
            <StatusPill tone="violet">UI HARNESS TEST · NOT WORKER INFERENCE</StatusPill>
          )}
          {event.coordinateSpace && (
            <StatusPill
              tone={
                event.coordinateSpace === 'planar_mm' || event.coordinateSpace === 'calibrated_um'
                  ? 'success'
                  : 'neutral'
              }
            >
              Basis: {event.coordinateSpace}
            </StatusPill>
          )}
        </div>

        <p
          style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: 'var(--cip-text-secondary)' }}
        >
          {event.detail}
        </p>

        {event.snapshotAssetId && projectId && (
          <div className="cip-pub-card" style={{ padding: 14 }}>
            <div className="cip-eyebrow">P15 PROMOTED SNAPSHOT</div>
            <div className="mono small" style={{ marginTop: 6 }}>
              Asset ID: {event.snapshotAssetId}
            </div>
            <div style={{ marginTop: 10 }}>
              <Link
                to="/projects/$projectId/media/$assetId"
                params={{ projectId, assetId: event.snapshotAssetId }}
                className="cip-btn cip-btn-secondary cip-btn-sm"
              >
                Inspect Verified Asset →
              </Link>
            </div>
          </div>
        )}

        {event.detections && event.detections.length > 0 && (
          <div>
            <div className="cip-eyebrow" style={{ marginBottom: 8 }}>
              SNAPSHOT DETECTIONS (CONFIDENCE IS HEURISTIC UNLESS P38 QUALIFIED)
            </div>
            <div className="cip-pub-table-wrap">
              <table className="cip-table">
                <thead>
                  <tr>
                    <th>Track</th>
                    <th>Class</th>
                    <th>Score</th>
                    <th>Geometry</th>
                  </tr>
                </thead>
                <tbody>
                  {event.detections.map((d) => (
                    <tr key={`${d.trackId}-${d.label}`}>
                      <td className="mono">#{d.trackId}</td>
                      <td>{d.label}</td>
                      <td className="mono">
                        {Math.round(d.confidence * 100)}% ({d.confidenceKind})
                      </td>
                      <td className="mono">
                        {d.diameterMm !== null
                          ? `${d.diameterMm.toFixed(2)} mm`
                          : `${d.areaPx} px²`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
}
