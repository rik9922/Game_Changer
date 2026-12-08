import crypto from 'node:crypto';
import {
  CreatePairingSessionRequestSchema,
  type Device,
  DeviceListResponseSchema,
  DeviceMeResponseSchema,
  ErrorEnvelopeSchema,
  ExchangePairingTokenRequestSchema,
  ExchangePairingTokenResponseSchema,
  PairingSessionResponseSchema,
  type WorkspaceRole
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import {
  auditEvents,
  deviceSessions,
  devices,
  memberships,
  pairingSessions,
  projects
} from '../../db/schema.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import { type AuthService, SESSION_COOKIE_NAME } from '../auth/auth.service.js';
import { canCreateProject } from '../workspaces/workspaces.policy.js';
import { normalizeRole } from '../workspaces/workspaces.routes.js';
import { hashSecretToken } from './device-auth.js';
import type { TransferEventHub } from './transfer-events.js';

export interface DevicesRoutesOptions {
  db: AppDb;
  authService: AuthService;
  webOrigin: string;
  requireAuth: (request: FastifyRequest) => Promise<void>;
  requireDeviceAuth: (request: FastifyRequest) => Promise<void>;
  transferHub: TransferEventHub;
}

const DEFAULT_PAIRING_TTL_SECONDS = 300; // 5 minutes
const DEVICE_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function serializeDevice(row: typeof devices.$inferSelect): Device {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    label: row.label,
    platform: row.platform,
    browser: row.browser,
    capabilities: row.capabilityJson,
    status: row.status as Device['status'],
    created_at: row.createdAt.toISOString(),
    last_seen_at: row.lastSeenAt.toISOString(),
    revoked_at: row.revokedAt ? row.revokedAt.toISOString() : null
  };
}

async function requireWorkspaceMembership(
  db: AppDb,
  workspaceId: string,
  userId: string
): Promise<WorkspaceRole> {
  const rows = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(
      and(
        eq(memberships.workspaceId, workspaceId),
        eq(memberships.userId, userId),
        eq(memberships.status, 'active')
      )
    )
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Workspace not found');
  }
  return normalizeRole(row.role);
}

export function isOriginAllowedForWs(
  originHeader: string | undefined,
  webOrigin: string,
  requestHost: string | undefined
): boolean {
  if (!originHeader) {
    return true;
  }
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return false;
  }

  try {
    const allowed = new URL(webOrigin);
    if (parsedOrigin.origin === allowed.origin) {
      return true;
    }
    const isLoopbackPair =
      (parsedOrigin.hostname === 'localhost' || parsedOrigin.hostname === '127.0.0.1') &&
      (allowed.hostname === 'localhost' || allowed.hostname === '127.0.0.1') &&
      parsedOrigin.port === allowed.port;
    if (isLoopbackPair) {
      return true;
    }
  } catch {
    // Ignore malformed webOrigin
  }

  if (requestHost && parsedOrigin.host === requestHost) {
    return true;
  }
  return false;
}

export const devicesRoutes: FastifyPluginAsync<DevicesRoutesOptions> = async (fastify, opts) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.post(
    '/api/v1/workspaces/:workspaceId/pairing-sessions',
    {
      preHandler: opts.requireAuth,
      config: {
        rateLimit: { max: 20, timeWindow: '1 minute' }
      },
      schema: {
        params: Type.Object({ workspaceId: Type.String({ minLength: 1 }) }),
        body: Type.Optional(CreatePairingSessionRequestSchema),
        response: {
          201: PairingSessionResponseSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          429: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const workspaceId = request.params.workspaceId;
      const role = await requireWorkspaceMembership(opts.db, workspaceId, auth.user.id);

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot create pairing sessions');
      }

      const projectId = request.body?.project_id ?? null;
      if (projectId) {
        const prjRows = await opts.db
          .select({ id: projects.id })
          .from(projects)
          .where(and(eq(projects.id, projectId), eq(projects.workspaceId, workspaceId)))
          .limit(1);
        if (prjRows.length === 0) {
          throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Project not found in workspace');
        }
      }

      const ttlSeconds = request.body?.ttl_seconds ?? DEFAULT_PAIRING_TTL_SECONDS;
      const rawToken = crypto.randomBytes(32).toString('base64url');
      const tokenHash = hashSecretToken(rawToken);
      const sessionId = `pair_${crypto.randomUUID()}`;
      const now = new Date();
      const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
      const baseOrigin = opts.webOrigin.replace(/\/+$/, '');
      const pairingUrl = `${baseOrigin}/?pair=${encodeURIComponent(rawToken)}`;

      await opts.db.transaction(async (tx) => {
        await tx.insert(pairingSessions).values({
          id: sessionId,
          workspaceId,
          projectId,
          tokenHash,
          state: 'pending',
          expiresAt,
          consumedAt: null,
          deviceId: null,
          createdBy: auth.user.id,
          createdAt: now
        });

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId,
          actorUserId: auth.user.id,
          action: 'device.pairing.created',
          resourceType: 'pairing_session',
          resourceId: sessionId,
          detailsJson: {
            project_id: projectId,
            ttl_seconds: ttlSeconds
          }
        });
      });

      reply.code(201);
      return {
        id: sessionId,
        workspace_id: workspaceId,
        project_id: projectId,
        pairing_token: rawToken,
        pairing_url: pairingUrl,
        state: 'pending' as const,
        expires_at: expiresAt.toISOString(),
        created_at: now.toISOString()
      };
    }
  );

  app.post(
    '/api/v1/device-pairing/exchange',
    {
      config: {
        rateLimit: { max: 10, timeWindow: '1 minute' }
      },
      schema: {
        body: ExchangePairingTokenRequestSchema,
        response: {
          201: ExchangePairingTokenResponseSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          410: ErrorEnvelopeSchema,
          429: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const tokenHash = hashSecretToken(request.body.pairing_token.trim());
      const now = new Date();

      const exchangeResult = await opts.db.transaction(async (tx) => {
        // Atomic compare-and-swap prevents concurrent single-use token replay
        const consumedRows = await tx
          .update(pairingSessions)
          .set({ state: 'consumed', consumedAt: now })
          .where(
            and(eq(pairingSessions.tokenHash, tokenHash), eq(pairingSessions.state, 'pending'))
          )
          .returning();

        const consumed = consumedRows[0];
        if (!consumed) {
          const existingRows = await tx
            .select()
            .from(pairingSessions)
            .where(eq(pairingSessions.tokenHash, tokenHash))
            .limit(1);
          const existing = existingRows[0];

          if (!existing) {
            return { kind: 'invalid' as const };
          }

          if (existing.state === 'consumed') {
            await tx.insert(auditEvents).values({
              id: `aud_${crypto.randomUUID()}`,
              workspaceId: existing.workspaceId,
              actorUserId: existing.createdBy,
              action: 'device.pairing.replay_rejected',
              resourceType: 'pairing_session',
              resourceId: existing.id,
              detailsJson: { state: existing.state }
            });
            return { kind: 'used' as const };
          }

          if (existing.state === 'expired' || existing.expiresAt.getTime() <= now.getTime()) {
            return { kind: 'expired' as const };
          }

          return { kind: 'invalid' as const };
        }

        if (consumed.expiresAt.getTime() <= now.getTime()) {
          await tx
            .update(pairingSessions)
            .set({ state: 'expired', consumedAt: null })
            .where(eq(pairingSessions.id, consumed.id));
          return { kind: 'expired' as const };
        }

        const creatorMemberships = await tx
          .select({ role: memberships.role })
          .from(memberships)
          .where(
            and(
              eq(memberships.workspaceId, consumed.workspaceId),
              eq(memberships.userId, consumed.createdBy),
              eq(memberships.status, 'active')
            )
          )
          .limit(1);

        const creatorRole = creatorMemberships[0]?.role;
        if (!creatorRole || !canCreateProject(normalizeRole(creatorRole))) {
          return { kind: 'forbidden' as const };
        }

        const deviceId = `dev_${crypto.randomUUID()}`;
        const deviceSessionId = `dvs_${crypto.randomUUID()}`;
        const rawDeviceToken = `devtok_${crypto.randomBytes(32).toString('base64url')}`;
        const sessionHash = hashSecretToken(rawDeviceToken);
        const sessionExpiresAt = new Date(now.getTime() + DEVICE_SESSION_TTL_MS);

        const [insertedDevice] = await tx
          .insert(devices)
          .values({
            id: deviceId,
            workspaceId: consumed.workspaceId,
            label: request.body.device_label.trim(),
            platform: request.body.platform?.trim() || 'unknown',
            browser: request.body.browser?.trim() || 'unknown',
            capabilityJson: request.body.capabilities ?? {},
            status: 'active',
            pairedBy: consumed.createdBy,
            createdAt: now,
            lastSeenAt: now,
            revokedAt: null
          })
          .returning();

        await tx
          .update(pairingSessions)
          .set({ deviceId })
          .where(eq(pairingSessions.id, consumed.id));

        await tx.insert(deviceSessions).values({
          id: deviceSessionId,
          deviceId,
          workspaceId: consumed.workspaceId,
          sessionHash,
          expiresAt: sessionExpiresAt,
          revokedAt: null,
          createdAt: now,
          lastSeenAt: now
        });

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: consumed.workspaceId,
          actorUserId: consumed.createdBy,
          action: 'device.paired',
          resourceType: 'device',
          resourceId: deviceId,
          detailsJson: {
            pairing_session_id: consumed.id,
            label: request.body.device_label.trim(),
            platform: request.body.platform?.trim() || 'unknown'
          }
        });

        return {
          kind: 'ok' as const,
          device: insertedDevice!,
          deviceToken: rawDeviceToken,
          expiresAt: sessionExpiresAt,
          projectId: consumed.projectId
        };
      });

      if (exchangeResult.kind === 'invalid') {
        throw new AppError(401, 'PAIRING_TOKEN_INVALID', 'Invalid pairing token');
      }
      if (exchangeResult.kind === 'used') {
        throw new AppError(409, 'PAIRING_TOKEN_USED', 'Pairing token has already been used');
      }
      if (exchangeResult.kind === 'expired') {
        throw new AppError(410, 'PAIRING_TOKEN_EXPIRED', 'Pairing token has expired');
      }
      if (exchangeResult.kind === 'forbidden') {
        throw new AppError(403, 'FORBIDDEN', 'Pairing creator no longer has workspace access');
      }

      const serialized = serializeDevice(exchangeResult.device);
      opts.transferHub.publish(serialized.workspace_id, 'device.paired', serialized.id, {
        label: serialized.label,
        platform: serialized.platform
      });

      reply.code(201);
      return {
        device: serialized,
        device_token: exchangeResult.deviceToken,
        expires_at: exchangeResult.expiresAt.toISOString(),
        workspace_id: serialized.workspace_id,
        project_id: exchangeResult.projectId
      };
    }
  );

  app.get(
    '/api/v1/workspaces/:workspaceId/devices',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ workspaceId: Type.String({ minLength: 1 }) }),
        response: {
          200: DeviceListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      await requireWorkspaceMembership(opts.db, request.params.workspaceId, auth.user.id);

      const rows = await opts.db
        .select()
        .from(devices)
        .where(eq(devices.workspaceId, request.params.workspaceId))
        .orderBy(desc(devices.lastSeenAt));

      return {
        devices: rows.map(serializeDevice)
      };
    }
  );

  app.delete(
    '/api/v1/devices/:deviceId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ deviceId: Type.String({ minLength: 1 }) }),
        response: {
          200: Type.Object({ ok: Type.Literal(true) }),
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const rows = await opts.db
        .select({
          device: devices,
          role: memberships.role
        })
        .from(devices)
        .innerJoin(
          memberships,
          and(
            eq(memberships.workspaceId, devices.workspaceId),
            eq(memberships.userId, auth.user.id),
            eq(memberships.status, 'active')
          )
        )
        .where(eq(devices.id, request.params.deviceId))
        .limit(1);

      const row = rows[0];
      if (!row) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Device not found');
      }

      if (!canCreateProject(normalizeRole(row.role))) {
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot revoke paired devices');
      }

      const now = new Date();
      await opts.db.transaction(async (tx) => {
        await tx
          .update(devices)
          .set({ status: 'revoked', revokedAt: row.device.revokedAt ?? now })
          .where(eq(devices.id, row.device.id));

        await tx
          .update(deviceSessions)
          .set({ revokedAt: now })
          .where(and(eq(deviceSessions.deviceId, row.device.id), isNull(deviceSessions.revokedAt)));

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: row.device.workspaceId,
          actorUserId: auth.user.id,
          action: 'device.revoked',
          resourceType: 'device',
          resourceId: row.device.id,
          detailsJson: { label: row.device.label }
        });
      });

      opts.transferHub.publish(row.device.workspaceId, 'device.revoked', row.device.id, {
        label: row.device.label
      });

      return { ok: true as const };
    }
  );

  app.get(
    '/api/v1/device/me',
    {
      preHandler: opts.requireDeviceAuth,
      schema: {
        response: {
          200: DeviceMeResponseSchema,
          401: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const ctx = request.deviceContext!;
      const [deviceRows, projectRows] = await Promise.all([
        opts.db.select().from(devices).where(eq(devices.id, ctx.deviceId)).limit(1),
        opts.db
          .select()
          .from(projects)
          .where(and(eq(projects.workspaceId, ctx.workspaceId), eq(projects.status, 'active')))
      ]);

      const device = deviceRows[0];
      if (!device || device.status !== 'active') {
        throw new AppError(401, 'DEVICE_UNAUTHORIZED', 'Paired device is no longer active');
      }

      return {
        device: serializeDevice(device),
        workspace_id: ctx.workspaceId,
        projects: projectRows.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          status: p.status
        }))
      };
    }
  );

  app.get(
    '/api/v1/workspaces/:workspaceId/events/ws',
    {
      websocket: true,
      schema: {
        params: Type.Object({ workspaceId: Type.String({ minLength: 1 }) }),
        querystring: Type.Object({
          after_seq: Type.Optional(Type.Integer({ minimum: 0 }))
        })
      }
    },
    async (socket, request) => {
      const originHeader =
        typeof request.headers.origin === 'string' ? request.headers.origin : undefined;
      if (!isOriginAllowedForWs(originHeader, opts.webOrigin, request.headers.host)) {
        socket.close(1008, 'Origin rejected');
        return;
      }

      const rawCookie = request.cookies?.[SESSION_COOKIE_NAME];
      if (!rawCookie) {
        socket.close(1008, 'Authentication required');
        return;
      }

      const auth = await opts.authService.resolveSession(rawCookie);
      if (!auth) {
        socket.close(1008, 'Invalid session');
        return;
      }

      const workspaceId = request.params.workspaceId;
      const membershipRows = await opts.db
        .select({ role: memberships.role })
        .from(memberships)
        .where(
          and(
            eq(memberships.workspaceId, workspaceId),
            eq(memberships.userId, auth.user.id),
            eq(memberships.status, 'active')
          )
        )
        .limit(1);

      if (membershipRows.length === 0) {
        socket.close(1008, 'Workspace access denied');
        return;
      }

      const afterSeq = request.query.after_seq ?? 0;
      const missed = opts.transferHub.getSince(workspaceId, afterSeq);
      for (const evt of missed) {
        if (socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify(evt));
        }
      }

      const unsubscribe = opts.transferHub.subscribe(workspaceId, (evt) => {
        if (socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify(evt));
        }
      });

      socket.on('close', unsubscribe);
      socket.on('error', unsubscribe);
    }
  );
};
