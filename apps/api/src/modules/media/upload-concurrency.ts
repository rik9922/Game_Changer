export class ConcurrencyLimitError extends Error {
  constructor(message = 'Upload concurrency limit reached') {
    super(message);
    this.name = 'ConcurrencyLimitError';
  }
}

/** Bounds simultaneous chunk disk writes to protect memory and I/O on 16 GB local nodes. */
export class UploadConcurrencyLimiter {
  private active = 0;

  constructor(public readonly maxConcurrent = 4) {
    if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
      throw new Error('maxConcurrent must be an integer >= 1');
    }
  }

  activeCount(): number {
    return this.active;
  }

  tryAcquire(): boolean {
    if (this.active >= this.maxConcurrent) {
      return false;
    }
    this.active += 1;
    return true;
  }

  release(): void {
    if (this.active > 0) {
      this.active -= 1;
    }
  }

  async withPermit<T>(fn: () => Promise<T>): Promise<T> {
    if (!this.tryAcquire()) {
      throw new ConcurrencyLimitError();
    }
    try {
      return await fn();
    } finally {
      this.release();
    }
  }
}
