import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { loadConfig } from '../config/env.js';
import { hashPassword } from '../modules/auth/password.js';
import { createDb } from './client.js';
import { memberships, projects, users, workspaces } from './schema.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const { db, close } = createDb(config.databaseUrl);

  const seedEmail = (process.env.SEED_EMAIL ?? 'operator@local.dev').trim().toLowerCase();
  const seedPassword = process.env.SEED_PASSWORD ?? 'local-dev-change-me';

  try {
    const existingUsers = await db.select().from(users).where(eq(users.email, seedEmail)).limit(1);
    let userId = existingUsers[0]?.id;

    if (!userId) {
      userId = `usr_${crypto.randomUUID()}`;
      const passwordHash = await hashPassword(seedPassword);
      await db.insert(users).values({
        id: userId,
        email: seedEmail,
        displayName: 'Local Operator',
        passwordHash,
        status: 'active'
      });
      process.stdout.write(`Seeded operator account: ${seedEmail}\n`);
    } else {
      process.stdout.write(`Operator account already exists: ${seedEmail}\n`);
    }

    const existingWorkspaces = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.ownerUserId, userId))
      .limit(1);
    let workspaceId = existingWorkspaces[0]?.id;

    if (!workspaceId) {
      workspaceId = `ws_${crypto.randomUUID()}`;
      await db.transaction(async (tx) => {
        await tx.insert(workspaces).values({
          id: workspaceId!,
          name: 'Local Lab',
          ownerUserId: userId!,
          settingsJson: {}
        });
        await tx.insert(memberships).values({
          workspaceId: workspaceId!,
          userId: userId!,
          role: 'owner',
          status: 'active'
        });
      });
      process.stdout.write(`Seeded default workspace: Local Lab (${workspaceId})\n`);
    } else {
      process.stdout.write(`Default workspace already exists (${workspaceId})\n`);
    }

    const existingProjects = await db
      .select()
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId))
      .limit(1);

    if (!existingProjects[0]) {
      const projectId = `prj_${crypto.randomUUID()}`;
      await db.insert(projects).values({
        id: projectId,
        workspaceId,
        name: 'Default Inspection',
        description: 'Local camera capture and baseline validation project',
        status: 'active',
        createdBy: userId
      });
      process.stdout.write(`Seeded default project: Default Inspection (${projectId})\n`);
    } else {
      process.stdout.write(`Default project already exists (${existingProjects[0].id})\n`);
    }
  } finally {
    await close();
  }
}

main().catch((err) => {
  process.stderr.write(`Seed failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
