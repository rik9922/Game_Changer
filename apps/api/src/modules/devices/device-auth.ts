import crypto from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import { deviceSessions, devices } from '../../db/schema.js';
import type { AuthenticatedContext } from '../auth/auth.service.js';

export interface DeviceContext {
  deviceId: string;
  workspaceId: string;
  label: string;
  pairedByUserId: string;
  sessionId: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    deviceContext?: DeviceContext;
  }
}

export function hashSecretToken(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

function extractBearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string') {
    return null;
  }
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  return token && token.length > 0 ? token : null;
}

/** Build a Fastify preHandler enforcing paired device Bearer token authentication. */
export function createRequireDeviceAuth(db: AppDb) {
  return async function requireDeviceAuth(request: FastifyRequest): Promise<void> {
    const rawToken = extractBearerToken(request);
    if (!rawToken) {
      throw new AppError(401, 'DEVICE_UNAUTHORIZED', 'Device Bearer token is required');
    }

    const sessionHash = hashSecretToken(rawToken);
    const now = new Date();
    const rows = await db
      .select({
        session: deviceSessions,
        device: devices
      })
      .from(deviceSessions)
      .innerJoin(devices, eq(devices.id, deviceSessions.deviceId))
      .where(
        and(
          eq(deviceSessions.sessionHash, sessionHash),
          isNull(deviceSessions.revokedAt),
          gt(deviceSessions.expiresAt, now),
          eq(devices.status, 'active')
        )
      )
      .limit(1);

    const row = rows[0];
    if (!row) {
      throw new AppError(401, 'DEVICE_UNAUTHORIZED', 'Invalid, expired, or revoked device session');
    }

    await Promise.all([
      db
        .update(deviceSessions)
        .set({ lastSeenAt: now })
        .where(eq(deviceSessions.id, row.session.id)),
      db.update(devices).set({ lastSeenAt: now }).where(eq(devices.id, row.device.id))
    ]);

    request.deviceContext = {
      deviceId: row.device.id,
      workspaceId: row.device.workspaceId,
      label: row.device.label,
      pairedByUserId: row.device.pairedBy,
      sessionId: row.session.id
    };
  };
}

/**
 * Dual auth preHandler: authenticates Bearer device tokens for paired phones/devices,
 * or falls back to standard operator session cookie + CSRF auth.
 */
export function createRequireUserOrDeviceAuth(
  requireAuth: (request: FastifyRequest) => Promise<void>,
  requireDeviceAuth: (request: FastifyRequest) => Promise<void>
) {
  return async function requireUserOrDeviceAuth(request: FastifyRequest): Promise<void> {
    if (extractBearerToken(request) !== null) {
      await requireDeviceAuth(request);
      return;
    }
    await requireAuth(request);
  };
}

export type ActorContext =
  | {
      kind: 'user';
      userId: string;
      authContext: AuthenticatedContext;
    }
  | {
      kind: 'device';
      deviceId: string;
      workspaceId: string;
      actorUserId: string;
      label: string;
    };

export function getActorContext(request: FastifyRequest): ActorContext {
  if (request.deviceContext) {
    return {
      kind: 'device',
      deviceId: request.deviceContext.deviceId,
      workspaceId: request.deviceContext.workspaceId,
      actorUserId: request.deviceContext.pairedByUserId,
      label: request.deviceContext.label
    };
  }
  if (request.authContext) {
    return {
      kind: 'user',
      userId: request.authContext.user.id,
      authContext: request.authContext
    };
  }
  throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
}
