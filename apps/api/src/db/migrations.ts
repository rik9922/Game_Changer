import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Pool } from 'pg';

export interface MigrationFile {
  filename: string;
  sql: string;
  sha256: string;
}

export interface MigrationStatus {
  applied: string[];
  pending: string[];
}

const CREATE_MIGRATIONS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  filename TEXT PRIMARY KEY,
  sha256 TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

async function readMigrationFiles(migrationsDir: string): Promise<MigrationFile[]> {
  const entries = await fs.readdir(migrationsDir, { withFileTypes: true });
  const sqlFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const files: MigrationFile[] = [];
  for (const filename of sqlFiles) {
    const fullPath = path.join(migrationsDir, filename);
    const sql = await fs.readFile(fullPath, 'utf8');
    const sha256 = crypto.createHash('sha256').update(sql).digest('hex');
    files.push({ filename, sql, sha256 });
  }
  return files;
}

/** Return applied and pending migration filenames after verifying applied checksums. */
export async function getMigrationStatus(
  pool: Pool,
  migrationsDir: string
): Promise<MigrationStatus> {
  const files = await readMigrationFiles(migrationsDir);
  const tableCheck = await pool.query<{ exists: boolean }>(
    `SELECT to_regclass('public.schema_migrations') IS NOT NULL AS exists`
  );
  const tableExists = tableCheck.rows[0]?.exists === true;

  if (!tableExists) {
    return {
      applied: [],
      pending: files.map((f) => f.filename)
    };
  }

  const appliedRes = await pool.query<{ filename: string; sha256: string }>(
    'SELECT filename, sha256 FROM schema_migrations ORDER BY filename ASC'
  );
  const appliedMap = new Map(appliedRes.rows.map((row) => [row.filename, row.sha256]));

  const applied: string[] = [];
  const pending: string[] = [];

  for (const file of files) {
    const recordedHash = appliedMap.get(file.filename);
    if (recordedHash === undefined) {
      pending.push(file.filename);
    } else if (recordedHash !== file.sha256) {
      throw new Error(`Migration checksum mismatch for ${file.filename}`);
    } else {
      applied.push(file.filename);
    }
  }

  return { applied, pending };
}

/** Apply all pending SQL migrations transactionally. */
export async function runMigrations(pool: Pool, migrationsDir: string): Promise<MigrationStatus> {
  const files = await readMigrationFiles(migrationsDir);
  await pool.query(CREATE_MIGRATIONS_TABLE_SQL);

  const status = await getMigrationStatus(pool, migrationsDir);
  const pendingSet = new Set(status.pending);

  for (const file of files) {
    if (!pendingSet.has(file.filename)) {
      continue;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(file.sql);
      await client.query('INSERT INTO schema_migrations (filename, sha256) VALUES ($1, $2)', [
        file.filename,
        file.sha256
      ]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  return getMigrationStatus(pool, migrationsDir);
}
