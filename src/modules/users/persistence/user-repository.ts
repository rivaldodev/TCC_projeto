import type { Database } from '../../../infrastructure/database/client.js';
import type { UserIdentity } from '../domain/user.js';

const identityFields = { id: true, name: true, timezone: true } as const;

export class UserRepository {
  constructor(private readonly db: Database) {}

  findByTokenHash(apiTokenHash: string): Promise<UserIdentity | null> {
    return this.db.user.findUnique({
      where: { apiTokenHash },
      select: identityFields,
    });
  }

  create(
    name: string,
    timezone: string,
    apiTokenHash: string,
  ): Promise<UserIdentity> {
    return this.db.user.create({
      data: { name, timezone, apiTokenHash },
      select: identityFields,
    });
  }
}
