import { buildApp } from './app.js';
import { loadConfig } from './config/env.js';
import { createDb } from './db/client.js';
import { LocalFilesystemMediaStorage } from './storage/media-storage.js';

async function start(): Promise<void> {
  const config = loadConfig();
  const dbContext = createDb(config.databaseUrl);
  const mediaStorage = new LocalFilesystemMediaStorage(config.varRoot);
  await mediaStorage.ensureLayout();

  const app = await buildApp({
    config,
    db: dbContext.db,
    pool: dbContext.pool,
    mediaStorage
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down API server');
    await app.close();
    await dbContext.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({
    host: config.apiHost,
    port: config.apiPort
  });
}

start().catch((err) => {
  process.stderr.write(
    `Failed to start API server: ${err instanceof Error ? err.message : String(err)}\n`
  );
  process.exit(1);
});
