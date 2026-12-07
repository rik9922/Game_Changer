import { type NodePgDatabase, drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.js';

export type AppDb = NodePgDatabase<typeof schema>;

export interface DbContext {
  pool: Pool;
  db: AppDb;
  close: () => Promise<void>;
}

/** Create a pooled PostgreSQL client wrapped with Drizzle schema types. */
export function createDb(databaseUrl: string): DbContext {
  const pool = new Pool({ connectionString: databaseUrl });
  const db = drizzle(pool, { schema });
  return {
    pool,
    db,
    close: async () => {
      await pool.end();
    }
  };
}
