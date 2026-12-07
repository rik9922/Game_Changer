import { loadConfig } from '../config/env.js';
import { createDb } from './client.js';
import { bootstrapLocalOwner } from './owner-recovery.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const email = process.env.RECOVERY_EMAIL;
  const password = process.env.RECOVERY_PASSWORD;
  const displayName = process.env.RECOVERY_DISPLAY_NAME ?? 'Local Owner';

  if (!email || !password) {
    throw new Error('RECOVERY_EMAIL and RECOVERY_PASSWORD environment variables are required');
  }

  const { db, close } = createDb(config.databaseUrl);
  try {
    const result = await bootstrapLocalOwner(db, {
      email,
      displayName,
      password,
      nodeEnv: config.nodeEnv
    });
    process.stdout.write(
      `Owner bootstrap complete (userId=${result.userId}, workspaceId=${result.workspaceId}, created=${result.createdUser})\n`
    );
  } finally {
    await close();
  }
}

main().catch((err) => {
  process.stderr.write(`Bootstrap failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
