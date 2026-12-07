import crypto from 'node:crypto';
import type { ActiveSessionSummary, AuthUser } from '@camera-intel/api-contracts';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import type { AppDb } from '../../db/client.js';
import { auditEvents, userSessions, users } from '../../db/schema.js';
import { verifyPassword } from './password.js';

export const SESSION_COOKIE_NAME = 'ci_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface AuthenticatedContext {
  user: AuthUser;
  sessionId: string;
  csrfToken: string;
}

export interface CreatedSession {
  rawToken: string;
  expiresAt: Date;
  auth: AuthenticatedContext;
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export class AuthService {
  constructor(private readonly db: AppDb) {}

  async loginWithPassword(email: string, password: string): Promise<CreatedSession | null> {
    const normalizedEmail = email.trim().toLowerCase();
    const rows = await this.db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    const userRow = rows[0];
    if (!userRow || userRow.status !== 'active') {
      return null;
    }

    const valid = await verifyPassword(password, userRow.passwordHash);
    if (!valid) {
      return null;
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashSessionToken(rawToken);
    const csrfToken = crypto.randomBytes(32).toString('hex');
    const sessionId = `ses_${crypto.randomUUID()}`;
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    await this.db.transaction(async (tx) => {
      await tx.insert(userSessions).values({
        id: sessionId,
        userId: userRow.id,
        tokenHash,
        csrfToken,
        expiresAt
      });
      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: null,
        actorUserId: userRow.id,
        action: 'auth.session.created',
        resourceType: 'user_session',
        resourceId: sessionId,
        detailsJson: {}
      });
    });

    return {
      rawToken,
      expiresAt,
      auth: {
        sessionId,
        csrfToken,
        user: {
          id: userRow.id,
          email: userRow.email,
          display_name: userRow.displayName,
          status: userRow.status
        }
      }
    };
  }

  async resolveSession(rawToken: string): Promise<AuthenticatedContext | null> {
    if (!rawToken || rawToken.length < 16) {
      return null;
    }
    const tokenHash = hashSessionToken(rawToken);
    const now = new Date();

    const rows = await this.db
      .select({
        sessionId: userSessions.id,
        csrfToken: userSessions.csrfToken,
        userId: users.id,
        email: users.email,
        displayName: users.displayName,
        userStatus: users.status
      })
      .from(userSessions)
      .innerJoin(users, eq(userSessions.userId, users.id))
      .where(
        and(
          eq(userSessions.tokenHash, tokenHash),
          isNull(userSessions.revokedAt),
          gt(userSessions.expiresAt, now)
        )
      )
      .limit(1);

    const row = rows[0];
    if (!row || row.userStatus !== 'active') {
      return null;
    }

    await this.db
      .update(userSessions)
      .set({ lastSeenAt: now })
      .where(eq(userSessions.id, row.sessionId));

    return {
      sessionId: row.sessionId,
      csrfToken: row.csrfToken,
      user: {
        id: row.userId,
        email: row.email,
        display_name: row.displayName,
        status: row.userStatus
      }
    };
  }

  async listActiveSessions(
    userId: string,
    currentSessionId: string
  ): Promise<ActiveSessionSummary[]> {
    const now = new Date();
    const rows = await this.db
      .select({
        id: userSessions.id,
        createdAt: userSessions.createdAt,
        expiresAt: userSessions.expiresAt,
        lastSeenAt: userSessions.lastSeenAt
      })
      .from(userSessions)
      .where(
        and(
          eq(userSessions.userId, userId),
          isNull(userSessions.revokedAt),
          gt(userSessions.expiresAt, now)
        )
      )
      .orderBy(desc(userSessions.createdAt));

    return rows.map((row) => ({
      id: row.id,
      created_at: row.createdAt.toISOString(),
      expires_at: row.expiresAt.toISOString(),
      last_seen_at: row.lastSeenAt.toISOString(),
      current: row.id === currentSessionId
    }));
  }

  async revokeSession(sessionId: string, actorUserId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(userSessions.id, sessionId), isNull(userSessions.revokedAt)));
      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: null,
        actorUserId,
        action: 'auth.session.revoked',
        resourceType: 'user_session',
        resourceId: sessionId,
        detailsJson: {}
      });
    });
  }

  async revokeOwnedSession(userId: string, targetSessionId: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const updated = await tx
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(userSessions.id, targetSessionId),
            eq(userSessions.userId, userId),
            isNull(userSessions.revokedAt)
          )
        )
        .returning({ id: userSessions.id });

      if (updated.length === 0) {
        return false;
      }

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: null,
        actorUserId: userId,
        action: 'auth.session.revoked',
        resourceType: 'user_session',
        resourceId: targetSessionId,
        detailsJson: { scope: 'owned' }
      });
      return true;
    });
  }

  async revokeAllUserSessions(userId: string, actorUserId: string): Promise<number> {
    return this.db.transaction(async (tx) => {
      const updated = await tx
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)))
        .returning({ id: userSessions.id });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: null,
        actorUserId,
        action: 'auth.sessions.revoked_all',
        resourceType: 'user',
        resourceId: userId,
        detailsJson: { revoked_count: updated.length }
      });

      return updated.length;
    });
  }
}
