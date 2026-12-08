import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  QualityAssessmentRecommendation,
  QualityAssessmentWarning,
  QualityVerdict
} from '@camera-intel/api-contracts';
import { findRepoRoot } from '../../config/env.js';

const execFileAsync = promisify(execFile);

export interface QualityAssessSuccess {
  ok: true;
  assessment_version: string;
  verdict: QualityVerdict;
  metrics: Record<string, unknown>;
  warnings: QualityAssessmentWarning[];
  recommendations: QualityAssessmentRecommendation[];
}

export interface QualityRestoreSuccess {
  ok: true;
  algorithm_version: string;
  mime_type: string;
  width: number;
  height: number;
  byte_size: number;
  sha256: string;
  before_metrics: Record<string, unknown>;
  after_metrics: Record<string, unknown>;
  mean_abs_diff: number;
  psnr_vs_original_db: number;
  caution_flags: string[];
}

export interface QualityEngineFailure {
  ok: false;
  error_code: string;
  error_message: string;
}

export interface QualityRestorationRunner {
  assessQuality(
    filePath: string,
    thresholds: Record<string, unknown>
  ): Promise<QualityAssessSuccess | QualityEngineFailure>;
  applyRestoration(
    srcPath: string,
    dstPath: string,
    operations: string[],
    parameters: Record<string, unknown>
  ): Promise<QualityRestoreSuccess | QualityEngineFailure>;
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

export class PythonQualityRestorationRunner implements QualityRestorationRunner {
  private readonly repoRoot: string;
  private readonly pythonBin: string;

  constructor(repoRoot = findRepoRoot()) {
    this.repoRoot = repoRoot;
    this.pythonBin = resolvePythonExecutable(repoRoot);
  }

  private async runModule(args: string[]): Promise<Record<string, unknown>> {
    const servicesDir = path.join(this.repoRoot, 'services');
    const existingPyPath = process.env.PYTHONPATH;
    const pythonPath = existingPyPath
      ? `${servicesDir}${path.delimiter}${existingPyPath}`
      : servicesDir;

    const { stdout } = await execFileAsync(
      this.pythonBin,
      ['-m', 'vision_worker.quality_restoration', ...args],
      {
        cwd: this.repoRoot,
        env: {
          ...process.env,
          PYTHONPATH: pythonPath
        },
        timeout: 20_000,
        maxBuffer: 2 * 1024 * 1024
      }
    );

    return JSON.parse(stdout.trim()) as Record<string, unknown>;
  }

  async assessQuality(
    filePath: string,
    thresholds: Record<string, unknown>
  ): Promise<QualityAssessSuccess | QualityEngineFailure> {
    try {
      const parsed = await this.runModule([
        'assess',
        filePath,
        '--thresholds',
        JSON.stringify(thresholds)
      ]);
      if (parsed.ok === true) {
        return parsed as unknown as QualityAssessSuccess;
      }
      return {
        ok: false,
        error_code:
          typeof parsed.error_code === 'string' ? parsed.error_code : 'QUALITY_ASSESSMENT_FAILED',
        error_message:
          typeof parsed.error_message === 'string'
            ? parsed.error_message
            : 'Quality assessment failed'
      };
    } catch (err) {
      return {
        ok: false,
        error_code: 'QUALITY_RUNNER_EXEC_ERROR',
        error_message: err instanceof Error ? err.message : 'Failed running quality assessor'
      };
    }
  }

  async applyRestoration(
    srcPath: string,
    dstPath: string,
    operations: string[],
    parameters: Record<string, unknown>
  ): Promise<QualityRestoreSuccess | QualityEngineFailure> {
    try {
      const parsed = await this.runModule([
        'restore',
        srcPath,
        dstPath,
        '--ops',
        JSON.stringify(operations),
        '--params',
        JSON.stringify(parameters)
      ]);
      if (parsed.ok === true) {
        return parsed as unknown as QualityRestoreSuccess;
      }
      return {
        ok: false,
        error_code:
          typeof parsed.error_code === 'string' ? parsed.error_code : 'RESTORATION_FAILED',
        error_message:
          typeof parsed.error_message === 'string' ? parsed.error_message : 'Restoration failed'
      };
    } catch (err) {
      return {
        ok: false,
        error_code: 'RESTORATION_EXEC_ERROR',
        error_message: err instanceof Error ? err.message : 'Failed running restoration engine'
      };
    }
  }
}
