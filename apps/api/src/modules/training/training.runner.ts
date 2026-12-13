import { execFile } from 'node:child_process';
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
  predicted_label: string;
  confidence: number;
  probabilities: Record<string, number>;
  classes: string[];
  architecture: string;
  artifact_sha256: string;
  latency_ms: number;
}

export interface TrainingEngineRunner {
  runTraining(manifest: RunTrainingManifestInput, tempDir: string): Promise<TrainingEngineResult>;
  predictWithWeights?(
    weightsPath: string,
    expectedSha256: string,
    imagePath: string
  ): Promise<PredictWithWeightsResult>;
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
    tempDir: string
  ): Promise<TrainingEngineResult> {
    const manifestPath = path.join(tempDir, `train_manifest_${Date.now()}.json`);
    await fsPromises.mkdir(tempDir, { recursive: true });
    await fsPromises.writeFile(manifestPath, JSON.stringify(manifest), 'utf8');

    const servicesDir = path.join(this.repoRoot, 'services');
    const existingPyPath = process.env.PYTHONPATH;
    const pythonPath = existingPyPath
      ? `${servicesDir}${path.delimiter}${existingPyPath}`
      : servicesDir;

    try {
      const { stdout } = await execFileAsync(
        this.pythonBin,
        ['-m', 'vision_worker.training_engine', 'train', '--manifest', manifestPath],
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
      return JSON.parse(stdout.trim()) as TrainingEngineResult;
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
}
