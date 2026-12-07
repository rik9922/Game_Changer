import { describe, expect, it } from 'vitest';
import { AppError } from '../src/common/errors.js';
import {
  assertValidJobTransition,
  computeRetryBackoffMs,
  isValidJobTransition
} from '../src/modules/jobs/jobs.state-machine.js';

describe('P07 job state machine', () => {
  it('enforces allowed active transitions and blocks illegal transitions', () => {
    expect(isValidJobTransition('queued', 'leased')).toBe(true);
    expect(isValidJobTransition('queued', 'cancelled')).toBe(true);
    expect(isValidJobTransition('queued', 'succeeded')).toBe(false);

    expect(isValidJobTransition('leased', 'running')).toBe(true);
    expect(isValidJobTransition('leased', 'retry_wait')).toBe(true);
    expect(isValidJobTransition('leased', 'cancelled')).toBe(true);

    expect(isValidJobTransition('running', 'succeeded')).toBe(true);
    expect(isValidJobTransition('running', 'retry_wait')).toBe(true);
    expect(isValidJobTransition('running', 'failed')).toBe(true);
    expect(isValidJobTransition('running', 'cancelled')).toBe(true);

    expect(isValidJobTransition('retry_wait', 'queued')).toBe(true);
    expect(isValidJobTransition('retry_wait', 'cancelled')).toBe(true);
    expect(isValidJobTransition('retry_wait', 'succeeded')).toBe(false);

    expect(isValidJobTransition('succeeded', 'queued')).toBe(false);
    expect(isValidJobTransition('succeeded', 'queued', { allowManualRetry: true })).toBe(false);

    expect(isValidJobTransition('failed', 'queued')).toBe(false);
    expect(isValidJobTransition('failed', 'queued', { allowManualRetry: true })).toBe(true);
    expect(isValidJobTransition('cancelled', 'queued', { allowManualRetry: true })).toBe(true);

    expect(() => assertValidJobTransition('succeeded', 'failed')).toThrow(AppError);
  });

  it('computes bounded exponential retry backoff', () => {
    expect(computeRetryBackoffMs(1, 2000, 60_000)).toBe(2000);
    expect(computeRetryBackoffMs(2, 2000, 60_000)).toBe(4000);
    expect(computeRetryBackoffMs(3, 2000, 60_000)).toBe(8000);
    expect(computeRetryBackoffMs(10, 2000, 60_000)).toBe(60_000);
  });
});
