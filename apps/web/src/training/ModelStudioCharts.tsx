import type {
  ModelEvaluation,
  TrainedModelDetailResponse,
  TrainingRun
} from '@camera-intel/api-contracts';
import { useId } from 'react';

export interface CalibrationBin {
  bin_index: number;
  lower: number;
  upper: number;
  count: number;
  avg_confidence: number;
  avg_accuracy: number;
}

export interface EpochPoint {
  epoch: number;
  train_loss: number | null;
  val_loss: number | null;
  train_accuracy: number | null;
  val_accuracy: number | null;
}

export interface ComparableModelMetrics {
  modelId: string;
  label: string;
  architecture: string;
  artifactKind: string;
  valAccuracy: number | null;
  testAccuracy: number | null;
  testMacroF1: number | null;
  testEce: number | null;
  testMeanMs: number | null;
  testP50Ms: number | null;
  peakRssMb: number | null;
  onnxParityDiff: number | null;
}

function asNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function parseEpochSeries(run: TrainingRun | null): EpochPoint[] {
  if (!run || !Array.isArray(run.epoch_metrics)) return [];
  return run.epoch_metrics
    .map((raw, idx) => ({
      epoch: asNum(raw.epoch) ?? idx + 1,
      train_loss: asNum(raw.train_loss),
      val_loss: asNum(raw.val_loss),
      train_accuracy: asNum(raw.train_accuracy),
      val_accuracy: asNum(raw.val_accuracy)
    }))
    .filter((pt) => pt.train_loss !== null || pt.train_accuracy !== null);
}

export function buildPolylinePoints(
  values: Array<number | null>,
  width: number,
  height: number,
  padX: number,
  padY: number,
  minVal: number,
  maxVal: number
): string {
  const valid = values
    .map((v, i) => ({ v, i }))
    .filter((item): item is { v: number; i: number } => item.v !== null);
  if (valid.length === 0) return '';

  const spanX = Math.max(1, width - padX * 2);
  const spanY = Math.max(1, height - padY * 2);
  const n = Math.max(1, values.length - 1);
  const range = maxVal - minVal > 1e-9 ? maxVal - minVal : 1.0;

  return valid
    .map(({ v, i }) => {
      const x = padX + (values.length <= 1 ? spanX / 2 : (i / n) * spanX);
      const normY = Math.max(0, Math.min(1, (v - minVal) / range));
      const y = height - padY - normY * spanY;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export function extractComparableModelMetrics(
  detail: TrainedModelDetailResponse | undefined
): ComparableModelMetrics | null {
  if (!detail) return null;
  const valEval = detail.evaluations.find((e) => e.evaluated_split === 'val');
  const testEval = detail.evaluations.find((e) => e.evaluated_split === 'test');
  const parityObj = (detail.training_run?.validation_metrics as Record<string, unknown> | undefined)
    ?.onnx_export_parity as Record<string, unknown> | undefined;

  return {
    modelId: detail.model.id,
    label: `${detail.model.name} (${detail.model.version})`,
    architecture: detail.model.architecture ?? 'unknown',
    artifactKind: detail.model.artifact_kind,
    valAccuracy: asNum(valEval?.metrics.accuracy),
    testAccuracy: asNum(testEval?.metrics.accuracy),
    testMacroF1: asNum(testEval?.metrics.macro_f1),
    testEce: asNum(testEval?.metrics.ece),
    testMeanMs: asNum(testEval?.latency_benchmark.mean_ms),
    testP50Ms: asNum(testEval?.latency_benchmark.p50_ms),
    peakRssMb: asNum(detail.training_run?.peak_rss_mb),
    onnxParityDiff: asNum(parityObj?.parity_max_abs_diff)
  };
}

export function formatSignedDelta(
  baseline: number | null,
  candidate: number | null,
  decimals = 4,
  suffix = ''
): { text: string; tone: 'better' | 'worse' | 'neutral' } {
  if (baseline === null || candidate === null) {
    return { text: '-', tone: 'neutral' };
  }
  const delta = candidate - baseline;
  if (Math.abs(delta) < 10 ** -(decimals + 1)) {
    return { text: `0.${'0'.repeat(decimals)}${suffix}`, tone: 'neutral' };
  }
  const sign = delta > 0 ? '+' : '';
  return {
    text: `${sign}${delta.toFixed(decimals)}${suffix}`,
    tone: delta > 0 ? 'better' : 'worse'
  };
}

export function TrainingCurvesChart({ run }: { run: TrainingRun | null }) {
  const series = parseEpochSeries(run);
  if (series.length === 0) {
    return (
      <div className="svg-chart-card" data-testid="svg-training-curves">
        <h5>Epoch Loss &amp; Accuracy Curves</h5>
        <p className="ml-muted small">No epoch telemetry recorded for this run.</p>
      </div>
    );
  }

  const w = 320;
  const h = 136;
  const padX = 28;
  const padY = 16;

  const losses = series.flatMap((p) =>
    [p.train_loss, p.val_loss].filter((v): v is number => v !== null)
  );
  const maxLoss = Math.max(0.1, ...losses);

  const trainLossPts = buildPolylinePoints(
    series.map((p) => p.train_loss),
    w,
    h,
    padX,
    padY,
    0,
    maxLoss
  );
  const valLossPts = buildPolylinePoints(
    series.map((p) => p.val_loss),
    w,
    h,
    padX,
    padY,
    0,
    maxLoss
  );
  const trainAccPts = buildPolylinePoints(
    series.map((p) => p.train_accuracy),
    w,
    h,
    padX,
    padY,
    0,
    1
  );
  const valAccPts = buildPolylinePoints(
    series.map((p) => p.val_accuracy),
    w,
    h,
    padX,
    padY,
    0,
    1
  );

  const last = series[series.length - 1]!;

  return (
    <div className="svg-chart-card" data-testid="svg-training-curves">
      <h5>Epoch Loss &amp; Accuracy ({series.length} epochs)</h5>
      <div className="p28-dual-svg">
        <div>
          <p className="ml-muted small">
            Loss (train: {last.train_loss?.toFixed(3) ?? '-'}
            {last.val_loss !== null ? `, val: ${last.val_loss.toFixed(3)}` : ''})
          </p>
          <svg
            viewBox={`0 0 ${w} ${h}`}
            width="100%"
            height={136}
            role="img"
            aria-label="Training and validation loss curves"
          >
            <line x1={padX} y1={h - padY} x2={w - padX} y2={h - padY} stroke="#E1E6DF" />
            <line x1={padX} y1={padY} x2={padX} y2={h - padY} stroke="#E1E6DF" />
            {trainLossPts && (
              <polyline fill="none" stroke="#4C7892" strokeWidth={2} points={trainLossPts} />
            )}
            {valLossPts && (
              <polyline
                fill="none"
                stroke="#A96F2B"
                strokeWidth={2}
                strokeDasharray="4 3"
                points={valLossPts}
              />
            )}
            <text x={4} y={padY + 6} fontSize={9} fill="#68766F">
              {maxLoss.toFixed(2)}
            </text>
            <text x={8} y={h - padY} fontSize={9} fill="#68766F">
              0
            </text>
          </svg>
        </div>

        <div>
          <p className="ml-muted small">
            Accuracy (train: {last.train_accuracy?.toFixed(3) ?? '-'}
            {last.val_accuracy !== null ? `, val: ${last.val_accuracy.toFixed(3)}` : ''})
          </p>
          <svg
            viewBox={`0 0 ${w} ${h}`}
            width="100%"
            height={136}
            role="img"
            aria-label="Training and validation accuracy curves"
          >
            <line x1={padX} y1={h - padY} x2={w - padX} y2={h - padY} stroke="#E1E6DF" />
            <line x1={padX} y1={padY} x2={padX} y2={h - padY} stroke="#E1E6DF" />
            {trainAccPts && (
              <polyline fill="none" stroke="#347A58" strokeWidth={2} points={trainAccPts} />
            )}
            {valAccPts && (
              <polyline
                fill="none"
                stroke="#21483C"
                strokeWidth={2}
                strokeDasharray="4 3"
                points={valAccPts}
              />
            )}
            <text x={8} y={padY + 6} fontSize={9} fill="#68766F">
              1.0
            </text>
            <text x={8} y={h - padY} fontSize={9} fill="#68766F">
              0.0
            </text>
          </svg>
        </div>
      </div>
    </div>
  );
}

export function CalibrationChart({ evaluation }: { evaluation: ModelEvaluation | undefined }) {
  const metrics = (evaluation?.metrics ?? {}) as Record<string, unknown>;
  const ece = asNum(metrics.ece);
  const rawBins = Array.isArray(metrics.calibration_bins)
    ? (metrics.calibration_bins as CalibrationBin[])
    : [];

  if (!evaluation || rawBins.length === 0) {
    return (
      <div className="svg-chart-card" data-testid="svg-calibration-chart">
        <h5>Confidence Calibration (ECE)</h5>
        <p className="ml-muted small">No calibration bins recorded for this split.</p>
      </div>
    );
  }

  const w = 320;
  const h = 152;
  const padX = 28;
  const padY = 18;
  const plotW = w - padX * 2;
  const plotH = h - padY * 2;
  const barW = plotW / rawBins.length;

  return (
    <div className="svg-chart-card" data-testid="svg-calibration-chart">
      <h5>
        Confidence Calibration ({evaluation.evaluated_split}) · ECE ={' '}
        <strong>{ece !== null ? ece.toFixed(4) : '-'}</strong>
      </h5>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        width="100%"
        height={152}
        role="img"
        aria-label="Confidence reliability calibration chart"
      >
        <line x1={padX} y1={h - padY} x2={w - padX} y2={h - padY} stroke="#E1E6DF" />
        <line x1={padX} y1={padY} x2={padX} y2={h - padY} stroke="#E1E6DF" />
        <line
          x1={padX}
          y1={h - padY}
          x2={w - padX}
          y2={padY}
          stroke="#8B9690"
          strokeDasharray="4 3"
        />
        {rawBins.map((bin, idx) => {
          const acc = Math.max(0, Math.min(1, Number(bin.avg_accuracy ?? 0)));
          const barH = acc * plotH;
          const x = padX + idx * barW + 2;
          const y = h - padY - barH;
          return (
            <g key={bin.bin_index}>
              <rect
                x={x}
                y={y}
                width={Math.max(4, barW - 4)}
                height={barH}
                fill={bin.count > 0 ? '#4C7892' : '#E1E6DF'}
                opacity={bin.count > 0 ? 0.8 : 0.35}
                rx={2}
              >
                <title>
                  {`Bin [${bin.lower}, ${bin.upper}]: n=${bin.count}, acc=${acc.toFixed(3)}, conf=${Number(bin.avg_confidence ?? 0).toFixed(3)}`}
                </title>
              </rect>
            </g>
          );
        })}
        <text x={8} y={padY + 6} fontSize={9} fill="#68766F">
          1.0
        </text>
        <text x={8} y={h - padY} fontSize={9} fill="#68766F">
          0.0
        </text>
        <text x={w - padX - 24} y={h - 4} fontSize={9} fill="#68766F">
          conf
        </text>
      </svg>
    </div>
  );
}

export function ConfusionMatrixView({ evaluation }: { evaluation: ModelEvaluation | undefined }) {
  const raw = (evaluation?.confusion_or_error ?? {}) as Record<string, unknown>;
  const classes = Array.isArray(raw.classes) ? raw.classes.map((c) => String(c)) : [];
  const matrix = Array.isArray(raw.matrix)
    ? raw.matrix.map((row) => (Array.isArray(row) ? row.map((v) => Number(v) || 0) : []))
    : [];

  if (!evaluation || classes.length === 0 || matrix.length === 0) {
    return (
      <div className="svg-chart-card" data-testid="confusion-matrix-view">
        <h5>Confusion Matrix</h5>
        <p className="ml-muted small">No confusion matrix available for this evaluation.</p>
      </div>
    );
  }

  return (
    <div className="svg-chart-card" data-testid="confusion-matrix-view">
      <h5>Confusion Matrix ({evaluation.evaluated_split})</h5>
      <div className="table-scroll">
        <table className="p28-matrix-table">
          <thead>
            <tr>
              <th>Actual \ Pred</th>
              {classes.map((cls) => (
                <th key={cls}>{cls}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {classes.map((rowCls, rIdx) => (
              <tr key={rowCls}>
                <th>{rowCls}</th>
                {classes.map((colCls, cIdx) => {
                  const val = matrix[rIdx]?.[cIdx] ?? 0;
                  const clsName = val === 0 ? 'cm-zero' : rIdx === cIdx ? 'cm-diag' : 'cm-off';
                  return (
                    <td key={colCls} className={clsName}>
                      {val}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function PerClassMetricsTable({ evaluation }: { evaluation: ModelEvaluation | undefined }) {
  const perClass = (evaluation?.metrics.per_class ?? {}) as Record<
    string,
    { precision?: number; recall?: number; f1?: number; support?: number }
  >;
  const entries = Object.entries(perClass);

  return (
    <div className="svg-chart-card" data-testid="per-class-metrics-table">
      <h5>Per-Class Precision / Recall / F1 ({evaluation?.evaluated_split ?? '-'})</h5>
      {entries.length === 0 ? (
        <p className="ml-muted small">No per-class breakdown recorded.</p>
      ) : (
        <div className="table-scroll">
          <table className="p28-metrics-table">
            <thead>
              <tr>
                <th>Class</th>
                <th>Precision</th>
                <th>Recall</th>
                <th>F1</th>
                <th>Support</th>
              </tr>
            </thead>
            <tbody>
              {entries.map(([label, stats]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td>{Number(stats.precision ?? 0).toFixed(3)}</td>
                  <td>{Number(stats.recall ?? 0).toFixed(3)}</td>
                  <td>{Number(stats.f1 ?? 0).toFixed(3)}</td>
                  <td>{stats.support ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

interface ModelComparisonConsoleProps {
  modelOptions: Array<{ id: string; label: string }>;
  details: Record<string, TrainedModelDetailResponse>;
  compareAId: string;
  compareBId: string;
  onChangeA: (id: string) => void;
  onChangeB: (id: string) => void;
}

export function ModelComparisonConsole({
  modelOptions,
  details,
  compareAId,
  compareBId,
  onChangeA,
  onChangeB
}: ModelComparisonConsoleProps) {
  const uid = useId();
  if (modelOptions.length < 2) {
    return (
      <div className="ml-subcard" data-testid="model-comparison-console">
        <h4>4. Side-by-Side Model Evaluation Comparison</h4>
        <p className="ml-muted small">
          Train at least 2 models to compare accuracy, Macro-F1, ECE calibration, latency, and peak
          RSS side by side.
        </p>
      </div>
    );
  }

  const mA = extractComparableModelMetrics(details[compareAId]);
  const mB = extractComparableModelMetrics(details[compareBId]);

  const rows: Array<{
    metric: string;
    aVal: string;
    bVal: string;
    delta: { text: string; tone: 'better' | 'worse' | 'neutral' };
    invertDelta?: boolean;
  }> =
    mA && mB
      ? [
          {
            metric: 'Architecture / Kind',
            aVal: `${mA.architecture} (${mA.artifactKind})`,
            bVal: `${mB.architecture} (${mB.artifactKind})`,
            delta: {
              text: mA.architecture === mB.architecture ? 'same' : 'changed',
              tone: 'neutral'
            }
          },
          {
            metric: 'Validation Accuracy',
            aVal: mA.valAccuracy !== null ? mA.valAccuracy.toFixed(4) : '-',
            bVal: mB.valAccuracy !== null ? mB.valAccuracy.toFixed(4) : '-',
            delta: formatSignedDelta(mA.valAccuracy, mB.valAccuracy, 4)
          },
          {
            metric: 'Test Accuracy',
            aVal: mA.testAccuracy !== null ? mA.testAccuracy.toFixed(4) : '-',
            bVal: mB.testAccuracy !== null ? mB.testAccuracy.toFixed(4) : '-',
            delta: formatSignedDelta(mA.testAccuracy, mB.testAccuracy, 4)
          },
          {
            metric: 'Test Macro-F1',
            aVal: mA.testMacroF1 !== null ? mA.testMacroF1.toFixed(4) : '-',
            bVal: mB.testMacroF1 !== null ? mB.testMacroF1.toFixed(4) : '-',
            delta: formatSignedDelta(mA.testMacroF1, mB.testMacroF1, 4)
          },
          {
            metric: 'Test ECE (Lower Better)',
            aVal: mA.testEce !== null ? mA.testEce.toFixed(4) : '-',
            bVal: mB.testEce !== null ? mB.testEce.toFixed(4) : '-',
            delta: formatSignedDelta(mA.testEce, mB.testEce, 4),
            invertDelta: true
          },
          {
            metric: 'Test Latency p50 (ms, Lower Better)',
            aVal: mA.testP50Ms !== null ? `${mA.testP50Ms.toFixed(3)} ms` : '-',
            bVal: mB.testP50Ms !== null ? `${mB.testP50Ms.toFixed(3)} ms` : '-',
            delta: formatSignedDelta(mA.testP50Ms, mB.testP50Ms, 3, ' ms'),
            invertDelta: true
          },
          {
            metric: 'Peak Memory RSS (MB, Lower Better)',
            aVal: mA.peakRssMb !== null ? `${mA.peakRssMb.toFixed(1)} MB` : '-',
            bVal: mB.peakRssMb !== null ? `${mB.peakRssMb.toFixed(1)} MB` : '-',
            delta: formatSignedDelta(mA.peakRssMb, mB.peakRssMb, 1, ' MB'),
            invertDelta: true
          },
          {
            metric: 'ONNX Export Max Diff',
            aVal: mA.onnxParityDiff !== null ? mA.onnxParityDiff.toExponential(2) : 'n/a (JSON)',
            bVal: mB.onnxParityDiff !== null ? mB.onnxParityDiff.toExponential(2) : 'n/a (JSON)',
            delta: { text: '-', tone: 'neutral' }
          }
        ]
      : [];

  return (
    <div className="ml-subcard" data-testid="model-comparison-console">
      <h4>4. Side-by-Side Model Evaluation Comparison (B − A)</h4>
      <div className="ml-inline-form">
        <div className="ml-field">
          <label htmlFor={`${uid}-cmp-a`}>Baseline Model A</label>
          <select
            id={`${uid}-cmp-a`}
            value={compareAId}
            onChange={(e) => onChangeA(e.target.value)}
          >
            {modelOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="ml-field">
          <label htmlFor={`${uid}-cmp-b`}>Candidate Model B</label>
          <select
            id={`${uid}-cmp-b`}
            value={compareBId}
            onChange={(e) => onChangeB(e.target.value)}
          >
            {modelOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {mA && mB && (
        <div className="table-scroll">
          <table className="p28-metrics-table" data-testid="model-comparison-table">
            <thead>
              <tr>
                <th>Metric</th>
                <th>Model A</th>
                <th>Model B</th>
                <th>Delta (B − A)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const effectiveTone =
                  r.delta.tone === 'neutral'
                    ? 'neutral'
                    : r.invertDelta
                      ? r.delta.tone === 'better'
                        ? 'worse'
                        : 'better'
                      : r.delta.tone;
                return (
                  <tr key={r.metric}>
                    <td>{r.metric}</td>
                    <td>{r.aVal}</td>
                    <td>{r.bVal}</td>
                    <td>
                      <span
                        className={`ml-pill ${
                          effectiveTone === 'better'
                            ? 'ml-pill-ok'
                            : effectiveTone === 'worse'
                              ? 'ml-pill-warn'
                              : 'ml-pill-neutral'
                        }`}
                      >
                        {r.delta.text}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
