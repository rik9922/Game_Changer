import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/env.js';

function makeValidEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    API_HOST: '127.0.0.1',
    API_PORT: '4000',
    WEB_ORIGIN: 'http://localhost:5173',
    DATABASE_URL: 'postgres://ritik@127.0.0.1:5432/camera_intel_test',
    VAR_ROOT: './var',
    SESSION_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef',
    MIN_FREE_DISK_MB: '512',
    LOG_LEVEL: 'info',
    ...overrides
  };
}

describe('loadConfig', () => {
  it('parses a valid explicit environment object', () => {
    const config = loadConfig(makeValidEnv());
    expect(config.nodeEnv).toBe('test');
    expect(config.apiHost).toBe('127.0.0.1');
    expect(config.apiPort).toBe(4000);
    expect(config.minFreeDiskMb).toBe(512);
  });

  it('throws when DATABASE_URL is missing', () => {
    expect(() => loadConfig(makeValidEnv({ DATABASE_URL: undefined }))).toThrow(
      'Missing required environment variable: DATABASE_URL'
    );
  });

  it('throws when SESSION_SECRET is placeholder or too short', () => {
    expect(() => loadConfig(makeValidEnv({ SESSION_SECRET: 'short' }))).toThrow(
      'SESSION_SECRET must be at least 32 characters'
    );
    expect(() =>
      loadConfig(makeValidEnv({ SESSION_SECRET: 'replace-with-32-byte-random-hex' }))
    ).toThrow('SESSION_SECRET must be at least 32 characters');
  });

  it('throws when API_PORT is invalid', () => {
    expect(() => loadConfig(makeValidEnv({ API_PORT: '0' }))).toThrow('Invalid API_PORT value');
    expect(() => loadConfig(makeValidEnv({ API_PORT: '99999' }))).toThrow('Invalid API_PORT value');
    expect(() => loadConfig(makeValidEnv({ API_PORT: 'abc' }))).toThrow('Invalid API_PORT value');
  });
});
