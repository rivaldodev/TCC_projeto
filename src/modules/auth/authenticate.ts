import type { FastifyRequest } from 'fastify';
import { ApplicationError } from '../../shared/application-error.js';
import type { UserIdentity } from '../users/domain/user.js';
import { hashApiToken } from './token.js';

interface IdentityLookup {
  findByTokenHash(hash: string): Promise<UserIdentity | null>;
  findBySessionHash(hash: string, now: Date): Promise<UserIdentity | null>;
}

declare module 'fastify' {
  interface FastifyRequest {
    identity: UserIdentity | null;
    bearerToken: string | null;
  }
}

/** Routes reachable without a token: creating an account and logging in (DEC-060). */
const publicRoutes = new Set(['/api/auth/register', '/api/auth/login']);

export function authenticationHook(users: IdentityLookup) {
  return async (request: FastifyRequest) => {
    if (publicRoutes.has(request.routeOptions.url ?? '')) return;
    const match = /^Bearer ([a-f0-9]{64})$/.exec(
      request.headers.authorization ?? '',
    );
    const token = match?.[1];
    if (!token) throw new ApplicationError(401, 'UNAUTHORIZED');
    const hash = hashApiToken(token);
    // Provisioned individual tokens (scripts, tests) and expiring login sessions are both accepted.
    const identity =
      (await users.findByTokenHash(hash)) ??
      (await users.findBySessionHash(hash, new Date()));
    if (!identity) throw new ApplicationError(401, 'UNAUTHORIZED');
    request.identity = identity;
    request.bearerToken = token;
  };
}

export function authenticatedUser(request: FastifyRequest): UserIdentity {
  if (!request.identity) throw new ApplicationError(401, 'UNAUTHORIZED');
  return request.identity;
}
