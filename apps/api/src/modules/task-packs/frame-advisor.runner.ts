import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  FrameSuitabilityAdvisoryResponse,
  TaskPackVersionCompareResponse
} from '@camera-intel/api-contracts';
import { AppError } from '../../common/errors.js';
import { findRepoRoot } from '../../config/env.js';

const MAX_ADVISOR_IMAGE_BYTES = 20 * 1024 * 1024;
const ADVISOR_TIMEOUT_MS = 25_000;

async function resolvePythonBinary(repoRoot: string): Promise<string> {
  const venvPython = path.join(repoRoot, '.venv', 'bin', 'python');
  try {
    await fs.access(venvPython);
    return venvPython;
  } catch {
    return 'python3';
  }
}

async function runFrameAdvisorCli<T>(
  mode: 'advise' | 'compare',
  payload: Record<string, unknown>
): Promise<T> {
  const repoRoot = findRepoRoot();
  const pythonBin = await resolvePythonBinary(repoRoot);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PYTHONPATH: path.join(repoRoot, 'services')
  };
  const body = JSON.stringify(payload);

  const stdout = await new Promise<string>((resolve, reject) => {
    const proc = execFile(
      pythonBin,
      ['-m', 'vision_worker.frame_advisor', '--mode', mode],
      {
        cwd: repoRoot,
        env,
        encoding: 'utf8',
        maxBuffer: 10 * 1024 * 1024,
        timeout: ADVISOR_TIMEOUT_MS
      },
      (err, out, stderr) => {
        if (err) {
          let message = `Frame advisor (${mode}) failed`;
          let code = 'ADVISOR_FAILED';
          try {
            const parsed = JSON.parse(stderr) as { code?: string; message?: string };
            if (typeof parsed.code === 'string') code = parsed.code;
            if (typeof parsed.message === 'string') message = parsed.message;
          } catch {
            if (stderr.trim()) {
              message = stderr.trim().slice(0, 300);
            }
          }
          reject(new AppError(422, code, message));
          return;
        }
        resolve(out);
      }
    );
    proc.stdin?.end(body, 'utf8');
  });

  try {
    return JSON.parse(stdout) as T;
  } catch {
    throw new AppError(500, 'ADVISOR_INVALID_OUTPUT', 'Frame advisor returned invalid JSON');
  }
}

export async function runFrameSuitabilityAdvisory(input: {
  imageBytes: Buffer;
  taskPackId?: string;
}): Promise<FrameSuitabilityAdvisoryResponse> {
  if (input.imageBytes.length === 0 || input.imageBytes.length > MAX_ADVISOR_IMAGE_BYTES) {
    throw new AppError(
      422,
      'ADVISOR_IMAGE_SIZE_INVALID',
      'Image asset must be between 1 byte and 20 MiB for pre-flight suitability checks'
    );
  }
  return runFrameAdvisorCli<FrameSuitabilityAdvisoryResponse>('advise', {
    image_base64: input.imageBytes.toString('base64'),
    ...(input.taskPackId ? { task_pack_id: input.taskPackId } : {})
  });
}

export async function runTaskPackVersionComparison(input: {
  assetId: string;
  mimeType: string;
  imageBytes: Buffer;
  taskPackId: string;
  versionA: string;
  versionB: string;
  parameters?: Record<string, unknown>;
}): Promise<TaskPackVersionCompareResponse> {
  if (input.imageBytes.length === 0 || input.imageBytes.length > MAX_ADVISOR_IMAGE_BYTES) {
    throw new AppError(
      422,
      'COMPARE_IMAGE_SIZE_INVALID',
      'Image asset must be between 1 byte and 20 MiB for side-by-side comparison'
    );
  }
  return runFrameAdvisorCli<TaskPackVersionCompareResponse>('compare', {
    asset_id: input.assetId,
    mime_type: input.mimeType,
    image_base64: input.imageBytes.toString('base64'),
    task_pack_id: input.taskPackId,
    version_a: input.versionA,
    version_b: input.versionB,
    parameters: input.parameters ?? {}
  });
}
