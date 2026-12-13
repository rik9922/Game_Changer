import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Integration suites share a single Postgres database (TEST_DATABASE_URL); serialize files to avoid TRUNCATE deadlocks.
    fileParallelism: false,
    // API integration suites run real Postgres migrations and spawn bounded Python CV/ML subprocesses.
    testTimeout: 15_000
  }
});
