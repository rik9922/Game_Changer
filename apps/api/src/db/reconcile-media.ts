import { loadConfig } from '../config/env.js';
import { createDb } from '../db/client.js';
import { reconcileMediaStorage } from '../modules/media/reconcile.js';
import { LocalFilesystemMediaStorage } from '../storage/media-storage.js';

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const config = loadConfig();
  const dbContext = createDb(config.databaseUrl);
  const mediaStorage = new LocalFilesystemMediaStorage(config.varRoot);
  await mediaStorage.ensureLayout();

  try {
    const report = await reconcileMediaStorage(dbContext.db, mediaStorage, {
      dryRun: !apply
    });
    process.stdout.write(`${JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...report })}\n`);
  } finally {
    await dbContext.close();
  }
}

main().catch((err) => {
  process.stderr.write(
    `Media reconcile failed: ${err instanceof Error ? err.message : String(err)}\n`
  );
  process.exitCode = 1;
});
