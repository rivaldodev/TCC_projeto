import type { FastifyRequest } from 'fastify';
import { ApplicationError } from '../../shared/application-error.js';
import type { UserIdentity } from '../users/domain/user.js';
import { hashApiToken } from './token.js';

interface IdentityLookup {
  findByTokenHash(hash: string): Promise<UserIdentity | null>;
}

declare module 'fastify' {
  interface FastifyRequest {
    identity: UserIdentity | null;
  }
}

export function authenticationHook(users: IdentityLookup) {
  return async (request: FastifyRequest) => {
    const match = /^Bearer ([a-f0-9]{64})$/.exec(
      request.headers.authorization ?? '',
    );
    const token = match?.[1];
    if (!token) throw new ApplicationError(401, 'UNAUTHORIZED');
    const identity = await users.findByTokenHash(hashApiToken(token));
    if (!identity) throw new ApplicationError(401, 'UNAUTHORIZED');
    request.identity = identity;
  };
}

export function authenticatedUser(request: FastifyRequest): UserIdentity {
  if (!request.identity) throw new ApplicationError(401, 'UNAUTHORIZED');
  return request.identity;
}
