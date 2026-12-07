import type { JobState } from '@camera-intel/api-contracts';
import { AppError } from '../../common/errors.js';

export const ACTIVE_JOB_STATES = ['queued', 'leased', 'running', 'retry_wait'] as const;
export const TERMINAL_JOB_STATES = ['succeeded', 'failed', 'cancelled'] as const;

export const ALLOWED_TRANSITIONS: Record<JobState, ReadonlyArray<JobState>> = {
  queued: ['leased', 'cancelled'],
  leased: ['running', 'queued', 'retry_wait', 'cancelled', 'failed'],
  running: ['succeeded', 'retry_wait', 'failed', 'cancelled'],
  retry_wait: ['queued', 'cancelled'],
  succeeded: [],
  failed: [],
  cancelled: []
};

export function isValidJobTransition(
  from: JobState,
  to: JobState,
  opts?: { allowManualRetry?: boolean }
): boolean {
  if (opts?.allowManualRetry && (from === 'failed' || from === 'cancelled') && to === 'queued') {
    return true;
  }
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertValidJobTransition(
  from: JobState,
  to: JobState,
  opts?: { allowManualRetry?: boolean }
): void {
  if (!isValidJobTransition(from, to, opts)) {
    throw new AppError(
      409,
      'INVALID_JOB_TRANSITION',
      `Cannot transition analysis job from "${from}" to "${to}"`
    );
  }
}

export function computeRetryBackoffMs(attempt: number, baseMs = 2000, maxMs = 60_000): number {
  const exponent = Math.max(0, attempt - 1);
  return Math.min(maxMs, baseMs * 2 ** exponent);
}
