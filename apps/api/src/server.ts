import { loadConfig } from './config/env.js';
import { createDb } from './db/client.js';
import { PortInUseError, startApiServer } from './runtime/lifecycle.js';
import { LocalFilesystemMediaStorage } from './storage/media-storage.js';

async function start(): Promise<void> {
  const config = loadConfig();
  const dbContext = createDb(config.databaseUrl);
  const mediaStorage = new LocalFilesystemMediaStorage(config.varRoot);
  await mediaStorage.ensureLayout();

  const running = await startApiServer({
    config,
    dbContext,
    mediaStorage,
    writePidFile: process.env.WRITE_PID_FILE === '1'
  });

  const handleSignal = async (signal: string) => {
    running.app.log.info({ signal }, 'Shutting down API server');
    try {
      await running.closeGracefully();
      process.exit(0);
    } catch (err) {
      running.app.log.error(
        { err: { name: err instanceof Error ? err.name : 'Error', message: String(err) } },
        'Graceful shutdown failed'
      );
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void handleSignal('SIGINT'));
  process.on('SIGTERM', () => void handleSignal('SIGTERM'));
}

start().catch((err) => {
  if (err instanceof PortInUseError) {
    process.stderr.write(
      `Port conflict: ${err.host}:${err.port} is already in use. Stop the existing instance or change API_PORT in .env.\n`
    );
  } else {
    process.stderr.write(
      `Failed to start API server: ${err instanceof Error ? err.message : String(err)}\n`
    );
  }
  process.exit(1);
});
