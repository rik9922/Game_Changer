import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { findRepoRoot } from '../../config/env.js';

const execFileAsync = promisify(execFile);

export interface MediaProbeSuccess {
  ok: true;
  media_kind: 'image' | 'video';
  width: number;
  height: number;
  duration_ms: number | null;
  format?: string;
  color_mode?: string;
  channels?: number;
  has_alpha?: boolean;
  exif_orientation?: number;
  megapixels?: number;
  codec_name?: string;
  pixel_format?: string;
  frame_rate?: number | null;
  stream_count?: number;
}

export interface MediaProbeFailure {
  ok: false;
  error_code: string;
  error_message: string;
}

export type MediaProbeResult = MediaProbeSuccess | MediaProbeFailure;

export interface DerivativeGenerateSuccess {
  ok: true;
  kind: 'thumbnail' | 'preview';
  width: number;
  height: number;
  byte_size: number;
  sha256: string;
  mime_type: string;
}

export type DerivativeGenerateResult = DerivativeGenerateSuccess | MediaProbeFailure;

export interface MediaProbeRunner {
  probeFile(absPath: string, mimeType: string): Promise<MediaProbeResult>;
  generateDerivative(
    srcAbsPath: string,
    dstAbsPath: string,
    kind: 'thumbnail' | 'preview',
    srcMimeType: string,
    maxDim?: number
  ): Promise<DerivativeGenerateResult>;
}

function resolvePythonExecutable(repoRoot: string): string {
  const candidates = [
    path.join(repoRoot, '.venv', 'bin', 'python'),
    path.join(repoRoot, '.venv', 'bin', 'python3')
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'python3';
}

export class PythonMediaProbeRunner implements MediaProbeRunner {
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
      ['-m', 'vision_worker.media_probe', ...args],
      {
        cwd: this.repoRoot,
        env: {
          ...process.env,
          PYTHONPATH: pythonPath
        },
        timeout: 15_000,
        maxBuffer: 1024 * 1024
      }
    );

    const parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
    return parsed;
  }

  async probeFile(absPath: string, mimeType: string): Promise<MediaProbeResult> {
    try {
      const result = await this.runModule(['probe', absPath, '--mime', mimeType]);
      if (result.ok === true) {
        return result as unknown as MediaProbeSuccess;
      }
      return {
        ok: false,
        error_code:
          typeof result.error_code === 'string' ? result.error_code : 'MEDIA_PROBE_FAILED',
        error_message:
          typeof result.error_message === 'string'
            ? result.error_message
            : 'Structural media verification failed'
      };
    } catch (err) {
      return {
        ok: false,
        error_code: 'MEDIA_PROBE_EXEC_ERROR',
        error_message: err instanceof Error ? err.message : 'Failed running media prober'
      };
    }
  }

  async generateDerivative(
    srcAbsPath: string,
    dstAbsPath: string,
    kind: 'thumbnail' | 'preview',
    srcMimeType: string,
    maxDim?: number
  ): Promise<DerivativeGenerateResult> {
    try {
      const args = ['derivative', srcAbsPath, dstAbsPath, '--kind', kind, '--mime', srcMimeType];
      if (maxDim && maxDim > 0) {
        args.push('--max-dim', String(maxDim));
      }
      const result = await this.runModule(args);
      if (result.ok === true) {
        return result as unknown as DerivativeGenerateSuccess;
      }
      return {
        ok: false,
        error_code:
          typeof result.error_code === 'string'
            ? result.error_code
            : 'DERIVATIVE_GENERATION_FAILED',
        error_message:
          typeof result.error_message === 'string'
            ? result.error_message
            : 'Derivative generation failed'
      };
    } catch (err) {
      return {
        ok: false,
        error_code: 'DERIVATIVE_EXEC_ERROR',
        error_message: err instanceof Error ? err.message : 'Failed running derivative generator'
      };
    }
  }
}
