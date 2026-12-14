import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { TrainingArchitecture } from '@camera-intel/api-contracts';
import { findRepoRoot } from '../../config/env.js';

const execFileAsync = promisify(execFile);

export interface TrainingManifestSample {
  asset_id: string;
  split: 'train' | 'val' | 'test';
  label: string;
  path: string;
  asset_sha256?: string;
  annotation_version_id?: string;
  annotation_payload_sha256?: string;
  annotation_type?: string;
  acquisition_group_key?: string;
  authorization_id?: string | null;
  image_width?: number | null;
  image_height?: number | null;
  numeric_target?: number;
  target_variable?: string;
  target_unit?: string;
  device_label?: string;
  spatial_targets?: {
    boxes?: Array<{ x: number; y: number; width: number; height: number; label: string }>;
    instances?: Array<{ label: string; polygons: number[][][]; mask_path?: string }>;
  };
}

export interface RunTrainingManifestInput {
  architecture: TrainingArchitecture;
  dataset_version_id?: string;
  dataset_snapshot_sha256: string;
  problem_type?: string;
  preprocessing_version?: string;
  require_snapshot_provenance?: boolean;
  hyperparameters: Record<string, unknown>;
  resource_budget: Record<string, unknown>;
  samples: TrainingManifestSample[];
  artifact_path: string;
  checkpoint_path?: string;
  resume_from_checkpoint_path?: string;
}

export interface TrainingEngineResult {
  ok: true;
  backend_used: string;
  dependency_versions: Record<string, unknown>;
  epoch_metrics: Array<Record<string, unknown>>;
  validation_metrics: Record<string, unknown>;
  val_evaluation: Record<string, unknown>;
  test_evaluation: Record<string, unknown>;
  peak_rss_mb: number;
  artifact_sha256: string;
  input_spec: Record<string, unknown>;
  output_spec: Record<string, unknown>;
}

export interface PredictWithWeightsResult {
  ok: true;
  task_type?: string;
  predicted_label: string;
  confidence: number;
  probabilities: Record<string, number>;
  classes: string[];
  architecture: string;
  preprocessing_version?: string;
  artifact_sha256: string;
  latency_ms: number;
  detections?: Array<Record<string, unknown>>;
  segmentation?: Record<string, unknown>;
  anomaly?: Record<string, unknown>;
  regression?: Record<string, unknown>;
  quality_vs_defect_separation?: Record<string, unknown>;
  abstained?: boolean;
  abstention_reasons?: string[];
  model_specification?: Record<string, unknown>;
  overlay_png_base64?: string | null;
}

export interface QualificationManifestInput {
  weights_path: string;
  expected_sha256: string;
  samples: TrainingManifestSample[];
  negative_oos_samples: TrainingManifestSample[];
  quality_failure_samples: TrainingManifestSample[];
  thresholds: Record<string, unknown>;
  confidence_threshold: number;
  run_robustness_suite: boolean;
  max_pixels?: number;
}

export interface QualificationEngineResult {
  ok: true;
  sample_count: number;
  metrics: Record<string, unknown>;
  confusion_or_error: Record<string, unknown>;
  latency_benchmark: Record<string, unknown>;
  statistical_report: Record<string, unknown>;
  robustness_report: Record<string, unknown>;
  failure_cases: Array<Record<string, unknown>>;
  threshold_gate_passed: boolean;
  blocking_reasons: string[];
}

export interface TrainingEngineRunner {
  runTraining(manifest: RunTrainingManifestInput, tempDir: string): Promise<TrainingEngineResult>;
  predictWithWeights?(
    weightsPath: string,
    expectedSha256: string,
    imagePath: string
  ): Promise<PredictWithWeightsResult>;
  runQualification?(
    manifest: QualificationManifestInput,
    tempDir: string
  ): Promise<QualificationEngineResult>;
}

function resolvePythonExecutable(repoRoot: string): string {
  for (const candidate of [
    path.join(repoRoot, '.venv', 'bin', 'python'),
    path.join(repoRoot, '.venv', 'bin', 'python3')
  ]) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'python3';
}

export class PythonTrainingEngineRunner implements TrainingEngineRunner {
  private readonly repoRoot: string;
  private readonly pythonBin: string;

  constructor(repoRoot = findRepoRoot()) {
    this.repoRoot = repoRoot;
    this.pythonBin = resolvePythonExecutable(repoRoot);
  }

  async runTraining(
    manifest: RunTrainingManifestInput,
    tempDir: string,
    opts?: { signal?: AbortSignal }
  ): Promise<TrainingEngineResult> {
    const manifestPath = path.join(tempDir, `train_manifest_${Date.now()}.json`);
    await fsPromises.mkdir(tempDir, { recursive: true });
    await fsPromises.writeFile(manifestPath, JSON.stringify(manifest), 'utf8');

    const servicesDir = path.join(this.repoRoot, 'services');
    const existingPyPath = process.env.PYTHONPATH;
    const pythonPath = existingPyPath
      ? `${servicesDir}${path.delimiter}${existingPyPath}`
      : servicesDir;

    const rawBudgetSec = Number(manifest.resource_budget?.max_runtime_seconds ?? 300);
    const clampedBudgetSec = Number.isFinite(rawBudgetSec)
      ? Math.max(1, Math.min(3600, rawBudgetSec))
      : 300;
    // Allow Python 15s grace above its internal deadline to flush resumable checkpoints before SIGTERM
    const hardTimeoutMs = clampedBudgetSec * 1000 + 15_000;

    try {
      const stdout = await new Promise<string>((resolve, reject) => {
        const child = spawn(
          this.pythonBin,
          ['-m', 'vision_worker.training_engine', 'train', '--manifest', manifestPath],
          {
            cwd: this.repoRoot,
            env: {
              ...process.env,
              PYTHONPATH: pythonPath
            },
            stdio: ['ignore', 'pipe', 'pipe']
          }
        );

        const maxBytes = 8 * 1024 * 1024;
        let outLen = 0;
        let errLen = 0;
        const outChunks: Buffer[] = [];
        const errChunks: Buffer[] = [];
        let settled = false;
        let killTimer: NodeJS.Timeout | undefined;

        const terminateChild = (reason: string) => {
          if (settled) return;
          child.kill('SIGTERM');
          killTimer = setTimeout(() => {
            if (!settled) {
              child.kill('SIGKILL');
            }
          }, 2000);
          killTimer.unref();
          settled = true;
          reject(new Error(reason));
        };

        const timeoutTimer = setTimeout(() => {
          terminateChild(
            `TRAINING_SUBPROCESS_TIMEOUT: exceeded hard budget (${Math.round(hardTimeoutMs / 1000)}s)`
          );
        }, hardTimeoutMs);
        timeoutTimer.unref();

        const onAbort = () => {
          terminateChild('CANCELLED_BY_USER: training subprocess aborted');
        };
        if (opts?.signal) {
          if (opts.signal.aborted) {
            onAbort();
            return;
          }
          opts.signal.addEventListener('abort', onAbort, { once: true });
        }

        child.stdout.on('data', (chunk: Buffer) => {
          if (outLen + chunk.length <= maxBytes) {
            outChunks.push(chunk);
            outLen += chunk.length;
          }
        });
        child.stderr.on('data', (chunk: Buffer) => {
          if (errLen + chunk.length <= maxBytes) {
            errChunks.push(chunk);
            errLen += chunk.length;
          }
        });

        child.on('error', (err) => {
          clearTimeout(timeoutTimer);
          if (killTimer) clearTimeout(killTimer);
          opts?.signal?.removeEventListener('abort', onAbort);
          if (!settled) {
            settled = true;
            reject(err);
          }
        });

        child.on('close', (code) => {
          clearTimeout(timeoutTimer);
          if (killTimer) clearTimeout(killTimer);
          opts?.signal?.removeEventListener('abort', onAbort);
          if (settled) return;
          settled = true;
          const outText = Buffer.concat(outChunks).toString('utf8').trim();
          const errText = Buffer.concat(errChunks).toString('utf8').trim();
          if (code !== 0) {
            reject(new Error(errText || outText || `Training engine exited with code ${code}`));
            return;
          }
          resolve(outText);
        });
      });

      return JSON.parse(stdout) as TrainingEngineResult;
    } finally {
      await fsPromises.unlink(manifestPath).catch(() => undefined);
    }
  }

  async predictWithWeights(
    weightsPath: string,
    expectedSha256: string,
    imagePath: string
  ): Promise<PredictWithWeightsResult> {
    const servicesDir = path.join(this.repoRoot, 'services');
    const existingPyPath = process.env.PYTHONPATH;
    const pythonPath = existingPyPath
      ? `${servicesDir}${path.delimiter}${existingPyPath}`
      : servicesDir;

    const { stdout } = await execFileAsync(
      this.pythonBin,
      [
        '-m',
        'vision_worker.training_engine',
        'predict',
        '--weights',
        weightsPath,
        '--expected-sha256',
        expectedSha256,
        '--input',
        imagePath
      ],
      {
        cwd: this.repoRoot,
        env: {
          ...process.env,
          PYTHONPATH: pythonPath
        },
        timeout: 30_000,
        maxBuffer: 2 * 1024 * 1024
      }
    );
    return JSON.parse(stdout.trim()) as PredictWithWeightsResult;
  }

  async runQualification(
    manifest: QualificationManifestInput,
    tempDir: string
  ): Promise<QualificationEngineResult> {
    await fsPromises.mkdir(tempDir, { recursive: true });
    const manifestPath = path.join(tempDir, `qualify-${crypto.randomUUID()}.json`);
    await fsPromises.writeFile(manifestPath, JSON.stringify(manifest), 'utf8');

    const servicesDir = path.join(this.repoRoot, 'services');
    const existingPyPath = process.env.PYTHONPATH;
    const pythonPath = existingPyPath
      ? `${servicesDir}${path.delimiter}${existingPyPath}`
      : servicesDir;

    try {
      const { stdout } = await execFileAsync(
        this.pythonBin,
        ['-m', 'vision_worker.training_engine', 'qualify', '--manifest', manifestPath],
        {
          cwd: this.repoRoot,
          env: {
            ...process.env,
            PYTHONPATH: pythonPath
          },
          timeout: 120_000,
          maxBuffer: 8 * 1024 * 1024
        }
      );
      return JSON.parse(stdout.trim()) as QualificationEngineResult;
    } finally {
      await fsPromises.unlink(manifestPath).catch(() => undefined);
    }
  }
}
