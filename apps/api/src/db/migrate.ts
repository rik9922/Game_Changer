import { loadConfig } from '../config/env.js';
import { createDb } from './client.js';
import { runMigrations } from './migrations.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const { pool, close } = createDb(config.databaseUrl);
  try {
    const status = await runMigrations(pool, config.migrationsDir);
    process.stdout.write(
      `Migrations complete. Applied: ${status.applied.length}, Pending: ${status.pending.length}\n`
    );
  } finally {
    await close();
  }
}

main().catch((err) => {
  process.stderr.write(`Migration failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
