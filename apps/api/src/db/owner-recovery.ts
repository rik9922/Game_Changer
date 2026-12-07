import crypto from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { hashPassword } from '../modules/auth/password.js';
import type { AppDb } from './client.js';
import { auditEvents, memberships, projects, userSessions, users, workspaces } from './schema.js';

export interface BootstrapOwnerInput {
  email: string;
  displayName: string;
  password: string;
  nodeEnv: 'development' | 'test' | 'production';
}

export interface ResetPasswordInput {
  email: string;
  newPassword: string;
  nodeEnv: 'development' | 'test' | 'production';
}

function validatePasswordStrength(
  password: string,
  nodeEnv: 'development' | 'test' | 'production'
): void {
  const minLen = nodeEnv === 'production' ? 12 : 8;
  if (password.length < minLen) {
    throw new Error(`Password must be at least ${minLen} characters for ${nodeEnv}`);
  }
  if (nodeEnv === 'production' && password === 'local-dev-change-me') {
    throw new Error('Default development password cannot be used in production');
  }
}

/** Idempotently create a local owner account and initial workspace if absent. */
export async function bootstrapLocalOwner(
  db: AppDb,
  input: BootstrapOwnerInput
): Promise<{ userId: string; workspaceId: string; createdUser: boolean }> {
  const normalizedEmail = input.email.trim().toLowerCase();
  if (!normalizedEmail) {
    throw new Error('Email is required');
  }
  validatePasswordStrength(input.password, input.nodeEnv);

  const existing = await db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1);
  let userId = existing[0]?.id;
  let createdUser = false;

  if (!userId) {
    userId = `usr_${crypto.randomUUID()}`;
    const passwordHash = await hashPassword(input.password);
    await db.transaction(async (tx) => {
      await tx.insert(users).values({
        id: userId!,
        email: normalizedEmail,
        displayName: input.displayName.trim() || 'Local Owner',
        passwordHash,
        status: 'active'
      });
      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: null,
        actorUserId: userId!,
        action: 'auth.owner.bootstrapped',
        resourceType: 'user',
        resourceId: userId!,
        detailsJson: {}
      });
    });
    createdUser = true;
  }

  const existingWs = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.ownerUserId, userId))
    .limit(1);

  let workspaceId = existingWs[0]?.id;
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
      await tx.insert(projects).values({
        id: `prj_${crypto.randomUUID()}`,
        workspaceId: workspaceId!,
        name: 'Default Inspection',
        description: 'Local camera capture and baseline validation project',
        status: 'active',
        createdBy: userId!
      });
    });
  }

  return { userId, workspaceId, createdUser };
}

/** Reset a local user's password, reactivate the account, and revoke all existing sessions. */
export async function resetLocalUserPassword(
  db: AppDb,
  input: ResetPasswordInput
): Promise<{ userId: string; revokedSessions: number }> {
  const normalizedEmail = input.email.trim().toLowerCase();
  if (!normalizedEmail) {
    throw new Error('Email is required');
  }
  validatePasswordStrength(input.newPassword, input.nodeEnv);

  const existing = await db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1);
  const userRow = existing[0];
  if (!userRow) {
    throw new Error(`User not found: ${normalizedEmail}`);
  }

  const passwordHash = await hashPassword(input.newPassword);
  const now = new Date();

  const revokedSessions = await db.transaction(async (tx) => {
    await tx.update(users).set({ passwordHash, status: 'active' }).where(eq(users.id, userRow.id));

    const revoked = await tx
      .update(userSessions)
      .set({ revokedAt: now })
      .where(and(eq(userSessions.userId, userRow.id), isNull(userSessions.revokedAt)))
      .returning({ id: userSessions.id });

    await tx.insert(auditEvents).values({
      id: `aud_${crypto.randomUUID()}`,
      workspaceId: null,
      actorUserId: userRow.id,
      action: 'auth.password.reset',
      resourceType: 'user',
      resourceId: userRow.id,
      detailsJson: { revoked_sessions: revoked.length }
    });

    return revoked.length;
  });

  return { userId: userRow.id, revokedSessions };
}
