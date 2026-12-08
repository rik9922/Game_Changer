import { loadConfig } from '../config/env.js';
import { createDb } from '../db/client.js';
import { MediaLifecycleService } from '../modules/media/media-lifecycle.service.js';
import { ResourceSlotsService } from '../modules/runtime/resource-slots.service.js';
import { LocalFilesystemMediaStorage } from '../storage/media-storage.js';

async function main(): Promise<void> {
  const limitArg = process.argv.find((arg) => arg.startsWith('--limit='));
  const limit = limitArg ? Math.max(1, Number.parseInt(limitArg.slice(8), 10) || 50) : 50;

  const config = loadConfig();
  const dbContext = createDb(config.databaseUrl);
  const mediaStorage = new LocalFilesystemMediaStorage(config.varRoot);
  await mediaStorage.ensureLayout();
  const resourceSlots = new ResourceSlotsService(dbContext.db);
  const mediaLifecycle = new MediaLifecycleService(dbContext.db, mediaStorage, resourceSlots);

  try {
    const purgedCount = await mediaLifecycle.purgeDueSoftDeletedAssets(limit);
    process.stdout.write(`${JSON.stringify({ purged_count: purgedCount })}\n`);
  } finally {
    await dbContext.close();
  }
}

main().catch((err) => {
  process.stderr.write(
    `Governed media purge failed: ${err instanceof Error ? err.message : String(err)}\n`
  );
  process.exitCode = 1;
});
