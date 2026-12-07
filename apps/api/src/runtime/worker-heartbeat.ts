import fs from 'node:fs/promises';
import path from 'node:path';
import type { WorkerHeartbeatStatus } from '@camera-intel/api-contracts';

export interface WorkerHeartbeatReport {
  status: WorkerHeartbeatStatus;
  ageMs?: number;
}

interface RawHeartbeatPayload {
  timestamp?: unknown;
  updated_at?: unknown;
}

/** Read `<varRoot>/run/worker.heartbeat.json` safely without throwing on missing or corrupt files. */
export async function readWorkerHeartbeat(
  varRoot: string,
  staleMs: number,
  nowMs = Date.now()
): Promise<WorkerHeartbeatReport> {
  const heartbeatPath = path.resolve(varRoot, 'run', 'worker.heartbeat.json');
  let raw: string;
  try {
    raw = await fs.readFile(heartbeatPath, 'utf8');
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') {
      return { status: 'not_configured' };
    }
    return { status: 'invalid' };
  }

  try {
    const parsed = JSON.parse(raw) as RawHeartbeatPayload;
    const tsCandidate = parsed.timestamp ?? parsed.updated_at;
    if (typeof tsCandidate !== 'string') {
      return { status: 'invalid' };
    }
    const parsedMs = Date.parse(tsCandidate);
    if (!Number.isFinite(parsedMs)) {
      return { status: 'invalid' };
    }
    const ageMs = Math.max(0, nowMs - parsedMs);
    return ageMs > staleMs ? { status: 'stale', ageMs } : { status: 'healthy', ageMs };
  } catch {
    return { status: 'invalid' };
  }
}
