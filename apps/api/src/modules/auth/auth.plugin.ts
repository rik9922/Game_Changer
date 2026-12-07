import crypto from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import {
  type AuthService,
  type AuthenticatedContext,
  SESSION_COOKIE_NAME
} from './auth.service.js';

declare module 'fastify' {
  interface FastifyRequest {
    authContext?: AuthenticatedContext;
  }
}

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/** Build a Fastify preHandler enforcing cookie session auth and CSRF on mutations. */
export function createRequireAuth(authService: AuthService) {
  return async function requireAuth(request: FastifyRequest): Promise<void> {
    const rawCookie = request.cookies?.[SESSION_COOKIE_NAME];
    if (!rawCookie) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
    }

    const authContext = await authService.resolveSession(rawCookie);
    if (!authContext) {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired session');
    }

    if (MUTATION_METHODS.has(request.method)) {
      const headerValue = request.headers['x-csrf-token'];
      const csrfHeader = typeof headerValue === 'string' ? headerValue : '';
      if (!csrfHeader || !safeEqualString(csrfHeader, authContext.csrfToken)) {
        throw new AppError(403, 'CSRF_INVALID', 'Missing or invalid CSRF token');
      }
    }

    request.authContext = authContext;
  };
}

export function getAuthContext(request: FastifyRequest): AuthenticatedContext {
  if (!request.authContext) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  }
  return request.authContext;
}
