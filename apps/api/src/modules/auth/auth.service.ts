import crypto from 'node:crypto';
import type { AuthUser } from '@camera-intel/api-contracts';
import { and, eq, gt, isNull } from 'drizzle-orm';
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
}
