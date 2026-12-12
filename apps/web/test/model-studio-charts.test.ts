import { describe, expect, it } from 'vitest';
import {
  buildPolylinePoints,
  extractComparableModelMetrics,
  formatSignedDelta,
  parseEpochSeries
} from '../src/training/ModelStudioCharts.js';

describe('ModelStudioCharts math and comparison helpers', () => {
  it('parses epoch series and scales polyline SVG coordinates safely', () => {
    const series = parseEpochSeries({
      id: 'trun_1',
      training_job_id: 'tjob_1',
      workspace_id: 'ws_1',
      dataset_version_id: 'dver_1',
      dataset_snapshot_sha256: 'a'.repeat(64),
      seed: 42,
      backend_used: 'onnxruntime_CPUExecutionProvider',
      dependency_versions: {},
      epoch_metrics: [
        { epoch: 1, train_loss: 0.8, val_loss: 0.85, train_accuracy: 0.5, val_accuracy: 0.45 },
        { epoch: 2, train_loss: 0.2, val_loss: 0.25, train_accuracy: 0.95, val_accuracy: 0.9 }
      ],
      validation_metrics: { ece: 0.04 },
      peak_rss_mb: 112.4,
      artifact_storage_key: 'models/weights/mod_1.onnx',
      artifact_sha256: 'b'.repeat(64),
      created_at: '2026-12-12T00:00:00.000Z'
    });
    expect(series).toHaveLength(2);

    const pts = buildPolylinePoints(
      series.map((p) => p.train_accuracy),
      320,
      136,
      28,
      16,
      0,
      1
    );
    expect(pts.split(' ')).toHaveLength(2);
    expect(pts).not.toContain('NaN');
  });

  it('extracts comparable model metrics and formats signed deltas cleanly', () => {
    const comp = extractComparableModelMetrics({
      model: {
        id: 'mod_1',
        name: 'granite-model',
        version: 'v1',
        framework: 'onnxruntime_CPUExecutionProvider',
        artifact_kind: 'ml_weight_model',
        lifecycle_status: 'awaiting_approval',
        architecture: 'classical_logreg_onnx',
        training_run_id: 'trun_1',
        dataset_version_id: 'dver_1',
        storage_key: 'models/weights/mod_1.onnx',
        sha256: 'c'.repeat(64),
        checksum_intact: true,
        signature_status: 'unsigned_checksum_only',
        signing_key_id: null,
        input_spec: {},
        output_spec: {},
        provenance: {},
        created_at: '2026-12-12T00:00:00.000Z'
      },
      training_run: {
        id: 'trun_1',
        training_job_id: 'tjob_1',
        workspace_id: 'ws_1',
        dataset_version_id: 'dver_1',
        dataset_snapshot_sha256: 'a'.repeat(64),
        seed: 42,
        backend_used: 'onnxruntime_CPUExecutionProvider',
        dependency_versions: {},
        epoch_metrics: [],
        validation_metrics: { onnx_export_parity: { parity_max_abs_diff: 0.00001 } },
        peak_rss_mb: 118.5,
        artifact_storage_key: 'models/weights/mod_1.onnx',
        artifact_sha256: 'c'.repeat(64),
        created_at: '2026-12-12T00:00:00.000Z'
      },
      evaluations: [
        {
          id: 'eval_v',
          workspace_id: 'ws_1',
          model_artifact_id: 'mod_1',
          training_run_id: 'trun_1',
          dataset_version_id: 'dver_1',
          evaluated_split: 'val',
          metrics: { accuracy: 0.85, macro_f1: 0.84, ece: 0.05 },
          confusion_or_error: {},
          latency_benchmark: { p50_ms: 0.42 },
          created_at: '2026-12-12T00:00:00.000Z'
        },
        {
          id: 'eval_t',
          workspace_id: 'ws_1',
          model_artifact_id: 'mod_1',
          training_run_id: 'trun_1',
          dataset_version_id: 'dver_1',
          evaluated_split: 'test',
          metrics: { accuracy: 0.9, macro_f1: 0.89, ece: 0.03 },
          confusion_or_error: {},
          latency_benchmark: { p50_ms: 0.35, mean_ms: 0.4 },
          created_at: '2026-12-12T00:00:00.000Z'
        }
      ]
    });

    expect(comp?.testAccuracy).toBe(0.9);
    expect(comp?.testEce).toBe(0.03);
    expect(comp?.onnxParityDiff).toBe(0.00001);
    expect(formatSignedDelta(0.8, 0.9, 2)).toEqual({ text: '+0.10', tone: 'better' });
    expect(formatSignedDelta(0.05, 0.02, 2)).toEqual({ text: '-0.03', tone: 'worse' });
  });
});
