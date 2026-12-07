import { describe, expect, it } from 'vitest';
import {
  ConcurrencyLimitError,
  UploadConcurrencyLimiter
} from '../src/modules/media/upload-concurrency.js';

describe('P06 UploadConcurrencyLimiter', () => {
  it('enforces bounded concurrency, throws ConcurrencyLimitError when full, and releases permits', async () => {
    const limiter = new UploadConcurrencyLimiter(2);
    expect(limiter.activeCount()).toBe(0);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.activeCount()).toBe(2);
    expect(limiter.tryAcquire()).toBe(false);

    await expect(limiter.withPermit(async () => 'blocked')).rejects.toBeInstanceOf(
      ConcurrencyLimitError
    );

    limiter.release();
    expect(limiter.activeCount()).toBe(1);

    const okResult = await limiter.withPermit(async () => {
      expect(limiter.activeCount()).toBe(2);
      return 'ok';
    });
    expect(okResult).toBe('ok');
    expect(limiter.activeCount()).toBe(1);

    limiter.release();
    expect(limiter.activeCount()).toBe(0);
    // Releasing when already 0 does not go negative
    limiter.release();
    expect(limiter.activeCount()).toBe(0);
  });

  it('releases permit even if work inside withPermit throws', async () => {
    const limiter = new UploadConcurrencyLimiter(1);
    await expect(
      limiter.withPermit(async () => {
        throw new Error('disk failure');
      })
    ).rejects.toThrow('disk failure');
    expect(limiter.activeCount()).toBe(0);
    expect(limiter.tryAcquire()).toBe(true);
    limiter.release();
  });
});
