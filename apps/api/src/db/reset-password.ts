import { loadConfig } from '../config/env.js';
import { createDb } from './client.js';
import { resetLocalUserPassword } from './owner-recovery.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const email = process.env.RECOVERY_EMAIL;
  const newPassword = process.env.RECOVERY_PASSWORD;

  if (!email || !newPassword) {
    throw new Error('RECOVERY_EMAIL and RECOVERY_PASSWORD environment variables are required');
  }

  const { db, close } = createDb(config.databaseUrl);
  try {
    const result = await resetLocalUserPassword(db, {
      email,
      newPassword,
      nodeEnv: config.nodeEnv
    });
    process.stdout.write(
      `Password reset complete (userId=${result.userId}, revokedSessions=${result.revokedSessions})\n`
    );
  } finally {
    await close();
  }
}

main().catch((err) => {
  process.stderr.write(
    `Password reset failed: ${err instanceof Error ? err.message : String(err)}\n`
  );
  process.exitCode = 1;
});
