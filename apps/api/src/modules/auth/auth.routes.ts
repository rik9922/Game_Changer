import {
  AuthStatusResponseSchema,
  BootstrapFirstOwnerRequestSchema,
  ErrorEnvelopeSchema,
  LoginRequestSchema,
  MeResponseSchema,
  SessionListResponseSchema,
  SessionResponseSchema,
  SetupStatusResponseSchema
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import { bootstrapLocalOwner } from '../../db/owner-recovery.js';
import { users, workspaces } from '../../db/schema.js';
import { getAuthContext } from './auth.plugin.js';
import { type AuthService, SESSION_COOKIE_NAME } from './auth.service.js';

export interface AuthRoutesOptions {
  db: AppDb;
  authService: AuthService;
  requireAuth: (request: import('fastify').FastifyRequest) => Promise<void>;
  isProduction: boolean;
  nodeEnv: 'development' | 'test' | 'production';
}

export const authRoutes: FastifyPluginAsync<AuthRoutesOptions> = async (fastify, opts) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.post(
    '/api/v1/auth/session',
    {
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '1 minute'
        }
      },
      schema: {
        body: LoginRequestSchema,
        response: {
          200: SessionResponseSchema,
          401: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const session = await opts.authService.loginWithPassword(
        request.body.email,
        request.body.password
      );
      if (!session) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }

      reply.setCookie(SESSION_COOKIE_NAME, session.rawToken, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: opts.isProduction,
        expires: session.expiresAt
      });

      return {
        user: session.auth.user,
        csrf_token: session.auth.csrfToken
      };
    }
  );

  app.delete(
    '/api/v1/auth/session',
    {
      preHandler: opts.requireAuth,
      schema: {
        response: {
          200: Type.Object({ ok: Type.Literal(true) }),
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      await opts.authService.revokeSession(auth.sessionId, auth.user.id);
      reply.clearCookie(SESSION_COOKIE_NAME, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: opts.isProduction
      });
      return { ok: true as const };
    }
  );

  app.get(
    '/api/v1/auth/status',
    {
      schema: {
        response: {
          200: AuthStatusResponseSchema
        }
      }
    },
    async (request) => {
      const rawToken = request.cookies?.[SESSION_COOKIE_NAME];
      if (!rawToken) {
        return { authenticated: false, user: null, csrf_token: null };
      }
      const auth = await opts.authService.resolveSession(rawToken);
      if (!auth) {
        return { authenticated: false, user: null, csrf_token: null };
      }
      return {
        authenticated: true,
        user: auth.user,
        csrf_token: auth.csrfToken
      };
    }
  );

  app.get(
    '/api/v1/system/setup-status',
    {
      schema: {
        response: {
          200: SetupStatusResponseSchema
        }
      }
    },
    async () => {
      const countRes = await opts.db.select({ count: sql<number>`count(*)::int` }).from(users);
      return {
        needs_setup: (countRes[0]?.count ?? 0) === 0,
        node_env: opts.nodeEnv
      };
    }
  );

  app.post(
    '/api/v1/auth/bootstrap-first-owner',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '1 minute'
        }
      },
      schema: {
        body: BootstrapFirstOwnerRequestSchema,
        response: {
          201: SessionResponseSchema,
          400: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const remoteIp = request.ip;
      const isLoopback =
        remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1';
      if (!isLoopback) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'First-run owner bootstrap is restricted to local loopback connections'
        );
      }

      const existingCount = await opts.db.select({ count: sql<number>`count(*)::int` }).from(users);
      if ((existingCount[0]?.count ?? 0) > 0) {
        throw new AppError(
          409,
          'ALREADY_BOOTSTRAPPED',
          'Platform already has an active user; sign in instead'
        );
      }

      let boot: { userId: string; workspaceId: string; createdUser: boolean };
      try {
        boot = await bootstrapLocalOwner(opts.db, {
          email: request.body.email,
          displayName: request.body.display_name,
          password: request.body.password,
          nodeEnv: opts.nodeEnv
        });
      } catch (err) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          err instanceof Error ? err.message : 'Invalid bootstrap parameters'
        );
      }

      const wsName = request.body.workspace_name?.trim();
      if (wsName) {
        await opts.db
          .update(workspaces)
          .set({ name: wsName })
          .where(eq(workspaces.id, boot.workspaceId));
      }

      const session = await opts.authService.loginWithPassword(
        request.body.email,
        request.body.password
      );
      if (!session) {
        throw new AppError(500, 'BOOTSTRAP_LOGIN_FAILED', 'Failed to sign in bootstrapped owner');
      }

      reply.setCookie(SESSION_COOKIE_NAME, session.rawToken, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: opts.isProduction,
        expires: session.expiresAt
      });
      reply.code(201);
      return {
        user: session.auth.user,
        csrf_token: session.auth.csrfToken
      };
    }
  );

  app.get(
    '/api/v1/me',
    {
      preHandler: opts.requireAuth,
      schema: {
        response: {
          200: MeResponseSchema,
          401: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      return {
        user: auth.user,
        csrf_token: auth.csrfToken
      };
    }
  );

  app.get(
    '/api/v1/auth/sessions',
    {
      preHandler: opts.requireAuth,
      schema: {
        response: {
          200: SessionListResponseSchema,
          401: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const sessions = await opts.authService.listActiveSessions(auth.user.id, auth.sessionId);
      return { sessions };
    }
  );

  app.delete(
    '/api/v1/auth/sessions/:sessionId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ sessionId: Type.String({ minLength: 1 }) }),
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
      const revoked = await opts.authService.revokeOwnedSession(
        auth.user.id,
        request.params.sessionId
      );
      if (!revoked) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Session not found');
      }
      return { ok: true as const };
    }
  );

  app.post(
    '/api/v1/auth/sessions/revoke-all',
    {
      preHandler: opts.requireAuth,
      schema: {
        response: {
          200: Type.Object({ ok: Type.Literal(true), revoked_count: Type.Number() }),
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const revokedCount = await opts.authService.revokeAllUserSessions(auth.user.id, auth.user.id);
      reply.clearCookie(SESSION_COOKIE_NAME, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: opts.isProduction
      });
      return { ok: true as const, revoked_count: revokedCount };
    }
  );
};
