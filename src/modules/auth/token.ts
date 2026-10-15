import { createHash, randomBytes } from 'node:crypto';

export function createApiToken(): string {
  return randomBytes(32).toString('hex');
}

export function hashApiToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
