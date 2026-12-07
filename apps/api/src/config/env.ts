import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  apiHost: string;
  apiPort: number;
  webOrigin: string;
  databaseUrl: string;
  varRoot: string;
  migrationsDir: string;
  sessionSecret: string;
  minFreeDiskMb: number;
  logLevel: string;
  nodeName: string;
  shutdownTimeoutMs: number;
  workerHeartbeatStaleMs: number;
}

/** Resolve the monorepo root from the current module path. */
export function findRepoRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..', '..', '..', '..');
}

/** Load root .env once without overriding explicit process environment variables. */
export function loadRootEnv(): void {
  const envPath = path.join(findRepoRoot(), '.env');
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: false });
  }
}

function requireNonEmpty(env: NodeJS.ProcessEnv, key: string, fallback?: string): string {
  const value = env[key] ?? fallback;
  if (!value || value.trim().length === 0) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value.trim();
}

function parsePort(raw: string): number {
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid API_PORT value: ${raw}`);
  }
  return port;
}

function parsePositiveInt(raw: string, key: string): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`Invalid ${key} value: ${raw}`);
  }
  return Math.floor(num);
}

function parseIntInRange(raw: string, key: string, min: number, max: number): number {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new Error(`Invalid ${key} value: ${raw} (expected integer ${min}..${max})`);
  }
  return num;
}

/** Validate and return typed runtime configuration. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  loadRootEnv();

  const repoRoot = findRepoRoot();
  const nodeEnvRaw = (env.NODE_ENV ?? 'development').trim();
  const nodeEnv = nodeEnvRaw === 'production' || nodeEnvRaw === 'test' ? nodeEnvRaw : 'development';

  const sessionSecret = requireNonEmpty(env, 'SESSION_SECRET');
  if (sessionSecret.length < 32 || sessionSecret === 'replace-with-32-byte-random-hex') {
    throw new Error('SESSION_SECRET must be at least 32 characters and not the placeholder value');
  }

  const varRootRaw = requireNonEmpty(env, 'VAR_ROOT', './var');
  const varRoot = path.isAbsolute(varRootRaw) ? varRootRaw : path.resolve(repoRoot, varRootRaw);

  const nodeName = requireNonEmpty(env, 'NODE_NAME', os.hostname()).slice(0, 120);

  return {
    nodeEnv,
    apiHost: requireNonEmpty(env, 'API_HOST', '127.0.0.1'),
    apiPort: parsePort(requireNonEmpty(env, 'API_PORT', '4000')),
    webOrigin: requireNonEmpty(env, 'WEB_ORIGIN', 'http://localhost:5173'),
    databaseUrl: requireNonEmpty(env, 'DATABASE_URL'),
    varRoot,
    migrationsDir: path.join(repoRoot, 'database', 'migrations'),
    sessionSecret,
    minFreeDiskMb: parsePositiveInt(
      requireNonEmpty(env, 'MIN_FREE_DISK_MB', '1024'),
      'MIN_FREE_DISK_MB'
    ),
    logLevel: requireNonEmpty(env, 'LOG_LEVEL', 'info'),
    nodeName,
    shutdownTimeoutMs: parseIntInRange(
      requireNonEmpty(env, 'SHUTDOWN_TIMEOUT_MS', '10000'),
      'SHUTDOWN_TIMEOUT_MS',
      500,
      60000
    ),
    workerHeartbeatStaleMs: parseIntInRange(
      requireNonEmpty(env, 'WORKER_HEARTBEAT_STALE_MS', '30000'),
      'WORKER_HEARTBEAT_STALE_MS',
      1000,
      300000
    )
  };
}
