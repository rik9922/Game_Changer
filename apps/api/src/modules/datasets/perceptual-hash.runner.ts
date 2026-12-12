import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { findRepoRoot } from '../../config/env.js';

const execFileAsync = promisify(execFile);

export interface PerceptualHashResult {
  dhash_hex: string;
  phash_hex: string;
  hsv_hist: number[];
  algorithm_version: string;
}

export interface GrabCutPolygonResult {
  polygon: Array<{ x: number; y: number }>;
  method: 'opencv_grabcut';
}

export interface PerceptualHashRunner {
  computeHashes(filePath: string): Promise<PerceptualHashResult>;
  grabCutPolygon?(
    filePath: string,
    bbox: { x: number; y: number; width: number; height: number },
    iterations?: number
  ): Promise<GrabCutPolygonResult>;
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

export class PythonPerceptualHashRunner implements PerceptualHashRunner {
  private readonly repoRoot: string;
  private readonly pythonBin: string;

  constructor(repoRoot = findRepoRoot()) {
    this.repoRoot = repoRoot;
    this.pythonBin = resolvePythonExecutable(repoRoot);
  }

  async computeHashes(filePath: string): Promise<PerceptualHashResult> {
    const servicesDir = path.join(this.repoRoot, 'services');
    const existingPyPath = process.env.PYTHONPATH;
    const pythonPath = existingPyPath
      ? `${servicesDir}${path.delimiter}${existingPyPath}`
      : servicesDir;

    const { stdout } = await execFileAsync(
      this.pythonBin,
      ['-m', 'vision_worker.dataset_hashing', 'hash', '--input', filePath],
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

    const parsed = JSON.parse(stdout.trim()) as {
      dhash_hex: string;
      phash_hex: string;
      hsv_hist: number[];
      algorithm_version: string;
    };
    return {
      dhash_hex: parsed.dhash_hex,
      phash_hex: parsed.phash_hex,
      hsv_hist: parsed.hsv_hist,
      algorithm_version: parsed.algorithm_version
    };
  }

  async grabCutPolygon(
    filePath: string,
    bbox: { x: number; y: number; width: number; height: number },
    iterations = 3
  ): Promise<GrabCutPolygonResult> {
    const servicesDir = path.join(this.repoRoot, 'services');
    const existingPyPath = process.env.PYTHONPATH;
    const pythonPath = existingPyPath
      ? `${servicesDir}${path.delimiter}${existingPyPath}`
      : servicesDir;

    const { stdout } = await execFileAsync(
      this.pythonBin,
      [
        '-m',
        'vision_worker.grabcut_assist',
        '--input',
        filePath,
        '--x',
        String(bbox.x),
        '--y',
        String(bbox.y),
        '--width',
        String(bbox.width),
        '--height',
        String(bbox.height),
        '--iterations',
        String(iterations)
      ],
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

    const parsed = JSON.parse(stdout.trim()) as {
      ok: boolean;
      polygon?: Array<{ x: number; y: number }>;
      method?: string;
      error_message?: string;
    };
    if (!parsed.ok || !Array.isArray(parsed.polygon) || parsed.polygon.length < 3) {
      throw new Error(parsed.error_message ?? 'OpenCV GrabCut assist failed to produce a polygon');
    }
    return {
      polygon: parsed.polygon,
      method: 'opencv_grabcut'
    };
  }
}

export function hammingDistanceHex(leftHex: string, rightHex: string): number {
  const xor = BigInt(`0x${leftHex}`) ^ BigInt(`0x${rightHex}`);
  let bits = 0;
  let value = xor;
  while (value > 0n) {
    bits += Number(value & 1n);
    value >>= 1n;
  }
  return bits;
}

export function comparePerceptualSignatures(
  left: Pick<PerceptualHashResult, 'dhash_hex' | 'phash_hex' | 'hsv_hist'>,
  right: Pick<PerceptualHashResult, 'dhash_hex' | 'phash_hex' | 'hsv_hist'>,
  hammingThreshold: number
): {
  dhash_hamming: number;
  phash_hamming: number;
  hsv_cosine_distance: number;
  min_hamming: number;
  flagged: boolean;
} {
  const dhashHamming = hammingDistanceHex(left.dhash_hex, right.dhash_hex);
  const phashHamming = hammingDistanceHex(left.phash_hex, right.phash_hex);

  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(left.hsv_hist.length, right.hsv_hist.length);
  for (let i = 0; i < len; i += 1) {
    const a = left.hsv_hist[i] ?? 0;
    const b = right.hsv_hist[i] ?? 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  const cosineSim = denom > 0 ? dot / denom : 0;
  const hsvDistance = Math.max(0, Number((1 - cosineSim).toFixed(6)));
  const minHamming = Math.min(dhashHamming, phashHamming);
  const flagged =
    minHamming <= hammingThreshold || (minHamming <= hammingThreshold + 6 && hsvDistance <= 0.08);

  return {
    dhash_hamming: dhashHamming,
    phash_hamming: phashHamming,
    hsv_cosine_distance: hsvDistance,
    min_hamming: minHamming,
    flagged
  };
}
