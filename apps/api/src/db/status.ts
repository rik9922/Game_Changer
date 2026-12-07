import { loadConfig } from '../config/env.js';
import { createDb } from './client.js';
import { getMigrationStatus } from './migrations.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const { pool, close } = createDb(config.databaseUrl);
  try {
    const status = await getMigrationStatus(pool, config.migrationsDir);
    process.stdout.write(
      `Applied (${status.applied.length}): ${status.applied.join(', ') || 'none'}\n`
    );
    process.stdout.write(
      `Pending (${status.pending.length}): ${status.pending.join(', ') || 'none'}\n`
    );
  } finally {
    await close();
  }
}

main().catch((err) => {
  process.stderr.write(
    `Status check failed: ${err instanceof Error ? err.message : String(err)}\n`
  );
  process.exitCode = 1;
});
