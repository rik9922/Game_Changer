import {
  ErrorEnvelopeSchema,
  LoginRequestSchema,
  MeResponseSchema,
  SessionResponseSchema
} from '@camera-intel/api-contracts';
import type { FastifyPluginAsync } from 'fastify';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { AppError } from '../../common/errors.js';
import { getAuthContext } from './auth.plugin.js';
import { SESSION_COOKIE_NAME, type AuthService } from './auth.service.js';

export interface AuthRoutesOptions {
  authService: AuthService;
  requireAuth: (request: import('fastify').FastifyRequest) => Promise<void>;
  isProduction: boolean;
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
};
