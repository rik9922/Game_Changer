import type {
  FrameSuitabilityAdvisoryResponse,
  TaskPackVersion,
  TaskPackVersionCompareResponse
} from '@camera-intel/api-contracts';
import { useEffect, useState } from 'react';
import { Button, Card, StatusPill } from '../components/ui/index.js';
import { adviseTaskPackForAsset, compareTaskPackVersionsForAsset } from '../lib/api.js';

function compareSemverTuple(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return a.localeCompare(b);
}

export function resolveComparePairVersions(
  versions: Pick<TaskPackVersion, 'version'>[]
): { versionA: string; versionB: string } | null {
  if (versions.length < 2) return null;
  const sorted = [...versions].map((v) => v.version).sort(compareSemverTuple);
  return {
    versionA: sorted[0]!,
    versionB: sorted[sorted.length - 1]!
  };
}

export interface TaskPackAdvisorPanelProps {
  projectId: string;
  assetId: string;
  assetName?: string;
  taskPackId: string;
  versions: TaskPackVersion[];
  parameters?: Record<string, unknown>;
  onPinVersion: (version: string) => void;
}

export function TaskPackAdvisorPanel({
  projectId,
  assetId,
  assetName,
  taskPackId,
  versions,
  parameters,
  onPinVersion
}: TaskPackAdvisorPanelProps) {
  const [advisory, setAdvisory] = useState<FrameSuitabilityAdvisoryResponse | null>(null);
  const [comparison, setComparison] = useState<TaskPackVersionCompareResponse | null>(null);
  const [busyMode, setBusyMode] = useState<'advise' | 'compare' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const comparePair = resolveComparePairVersions(versions);

  // Clear stale results when asset or Task Pack changes so advice never misleads.
  useEffect(() => {
    void projectId;
    void assetId;
    void taskPackId;
    setAdvisory(null);
    setComparison(null);
    setError(null);
  }, [projectId, assetId, taskPackId]);

  async function handleAdvise() {
    if (!assetId) return;
    setBusyMode('advise');
    setError(null);
    try {
      const res = await adviseTaskPackForAsset(projectId, {
        asset_id: assetId,
        task_pack_id: taskPackId
      });
      setAdvisory(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Frame suitability check failed.');
    } finally {
      setBusyMode(null);
    }
  }

  async function handleCompare() {
    if (!assetId || !comparePair) return;
    setBusyMode('compare');
    setError(null);
    try {
      const res = await compareTaskPackVersionsForAsset(projectId, {
        asset_id: assetId,
        task_pack_id: taskPackId,
        version_a: comparePair.versionA,
        version_b: comparePair.versionB,
        ...(parameters && Object.keys(parameters).length > 0 ? { parameters } : {})
      });
      setComparison(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Version comparison failed.');
    } finally {
      setBusyMode(null);
    }
  }

  const activeRec = advisory?.recommendations.find((r) => r.task_pack_id === taskPackId) ?? null;

  return (
    <Card padding="compact" data-testid="task-pack-advisor-panel">
      <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
        <div>
          <span className="small" style={{ fontWeight: 600 }}>
            Pre-Flight Suitability &amp; Version Comparison
          </span>
          <div className="small muted">
            Heuristic advisory only — never auto-switches your pinned version.
            {assetName ? ` Target: ${assetName}` : ''}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!assetId || busyMode !== null}
            onClick={() => void handleAdvise()}
            data-testid="advisor-check-btn"
          >
            {busyMode === 'advise' ? 'Analyzing...' : 'Analyze Frame Suitability'}
          </Button>
          {comparePair && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!assetId || busyMode !== null}
              onClick={() => void handleCompare()}
              data-testid="advisor-compare-btn"
            >
              {busyMode === 'compare'
                ? 'Comparing...'
                : `Compare v${comparePair.versionA} vs v${comparePair.versionB}`}
            </Button>
          )}
        </div>
      </div>

      {!assetId && (
        <div className="small muted" style={{ marginTop: 8 }}>
          Select at least one image asset below to run suitability diagnostics or A/B version
          comparison.
        </div>
      )}

      {error && (
        <output className="alert error" style={{ marginTop: 8 }} data-testid="advisor-error">
          {error}
        </output>
      )}

      {advisory && (
        <div style={{ marginTop: 10, display: 'grid', gap: 8 }} data-testid="advisor-result">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <StatusPill
              tone={
                advisory.capture_quality_verdict === 'pass'
                  ? 'success'
                  : advisory.capture_quality_verdict === 'warning'
                    ? 'warning'
                    : 'danger'
              }
              dot
            >
              Quality: {advisory.capture_quality_verdict.toUpperCase()}
            </StatusPill>
            <StatusPill tone="info">Heuristic Advisory</StatusPill>
            {activeRec && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => onPinVersion(activeRec.recommended_version)}
                data-testid="advisor-apply-recommended-btn"
              >
                Pin Recommended v{activeRec.recommended_version}
              </Button>
            )}
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
              gap: 8,
              fontSize: 12
            }}
          >
            <div>
              <div className="muted">Sharpness</div>
              <strong className="mono">
                {advisory.metrics.sharpness_laplacian_var.toFixed(1)}
              </strong>
            </div>
            <div>
              <div className="muted">Luminance</div>
              <strong className="mono">{advisory.metrics.mean_luminance.toFixed(1)}</strong>
            </div>
            <div>
              <div className="muted">Vignette Δ</div>
              <strong className="mono">{advisory.metrics.radial_vignette_delta.toFixed(1)}</strong>
            </div>
            <div>
              <div className="muted">Glare</div>
              <strong className="mono">
                {(advisory.metrics.specular_glare_fraction * 100).toFixed(1)}%
              </strong>
            </div>
            <div>
              <div className="muted">FG Coverage</div>
              <strong className="mono">
                {(advisory.metrics.estimated_foreground_fraction * 100).toFixed(0)}%
              </strong>
            </div>
            <div>
              <div className="muted">Colorfulness</div>
              <strong className="mono">{advisory.metrics.colorfulness_index.toFixed(1)}</strong>
            </div>
          </div>

          {activeRec && (
            <div className="small" style={{ lineHeight: 1.45 }}>
              <strong>
                Suggested v{activeRec.recommended_version} ({activeRec.advisory_confidence}{' '}
                confidence):
              </strong>{' '}
              {activeRec.rationale}
            </div>
          )}

          {advisory.quality_flags.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {advisory.quality_flags.map((flag) => (
                <StatusPill key={flag} tone="warning">
                  {flag}
                </StatusPill>
              ))}
            </div>
          )}
        </div>
      )}

      {comparison && (
        <div
          style={{ marginTop: 12, display: 'grid', gap: 8 }}
          data-testid="advisor-comparison-result"
        >
          <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span className="small" style={{ fontWeight: 600 }}>
              Read-Only Side-by-Side Comparison ({comparison.task_pack_id})
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => onPinVersion(comparison.version_a.task_pack_version)}
                data-testid="compare-pin-a-btn"
              >
                Pin v{comparison.version_a.task_pack_version}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => onPinVersion(comparison.version_b.task_pack_version)}
                data-testid="compare-pin-b-btn"
              >
                Pin v{comparison.version_b.task_pack_version}
              </Button>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table className="cip-table" style={{ fontSize: 12, width: '100%' }}>
              <thead>
                <tr>
                  <th>Metric</th>
                  <th>v{comparison.version_a.task_pack_version}</th>
                  <th>v{comparison.version_b.task_pack_version}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Primary ({comparison.version_a.primary_metric_label})</td>
                  <td className="mono">{comparison.version_a.primary_count}</td>
                  <td className="mono">
                    {comparison.version_b.primary_count} (
                    {comparison.delta.primary_count_b_minus_a >= 0 ? '+' : ''}
                    {comparison.delta.primary_count_b_minus_a})
                  </td>
                </tr>
                <tr>
                  <td>Elapsed (ms)</td>
                  <td className="mono">{comparison.version_a.elapsed_ms.toFixed(1)}</td>
                  <td className="mono">
                    {comparison.version_b.elapsed_ms.toFixed(1)} (
                    {comparison.delta.elapsed_ms_b_minus_a >= 0 ? '+' : ''}
                    {comparison.delta.elapsed_ms_b_minus_a.toFixed(1)})
                  </td>
                </tr>
                <tr>
                  <td>Abstained</td>
                  <td>{comparison.version_a.abstained ? 'Yes' : 'No'}</td>
                  <td>{comparison.version_b.abstained ? 'Yes' : 'No'}</td>
                </tr>
                <tr>
                  <td>Coordinate Space</td>
                  <td className="mono">{comparison.version_a.coordinate_space}</td>
                  <td className="mono">{comparison.version_b.coordinate_space}</td>
                </tr>
                {(comparison.version_a.d50_px !== null || comparison.version_b.d50_px !== null) && (
                  <tr>
                    <td>D50 (px / µm)</td>
                    <td className="mono">
                      {comparison.version_a.d50_um !== null
                        ? `${comparison.version_a.d50_um.toFixed(2)} µm`
                        : `${comparison.version_a.d50_px?.toFixed(1) ?? '—'} px`}
                    </td>
                    <td className="mono">
                      {comparison.version_b.d50_um !== null
                        ? `${comparison.version_b.d50_um.toFixed(2)} µm`
                        : `${comparison.version_b.d50_px?.toFixed(1) ?? '—'} px`}
                    </td>
                  </tr>
                )}
                {(comparison.version_a.anomaly_score !== null ||
                  comparison.version_b.anomaly_score !== null) && (
                  <tr>
                    <td>Anomaly Score</td>
                    <td className="mono">
                      {comparison.version_a.anomaly_score?.toFixed(3) ?? '—'}
                    </td>
                    <td className="mono">
                      {comparison.version_b.anomaly_score?.toFixed(3) ?? '—'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="small muted">{comparison.limitations[0]}</div>
        </div>
      )}
    </Card>
  );
}
