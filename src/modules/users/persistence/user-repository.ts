import { Prisma } from '../../../generated/prisma/client.js';
import type { Database } from '../../../infrastructure/database/client.js';
import { ApplicationError } from '../../../shared/application-error.js';
import type { UserIdentity } from '../domain/user.js';

const identityFields = {
  id: true,
  name: true,
  timezone: true,
  username: true,
  hobbies: true,
} as const;

export interface NewAccount {
  name: string;
  timezone: string;
  username: string;
  passwordHash: string;
  hobbies: string[];
  apiTokenHash: string;
}

export class UserRepository {
  constructor(private readonly db: Database) {}

  findByTokenHash(apiTokenHash: string): Promise<UserIdentity | null> {
    return this.db.user.findUnique({
      where: { apiTokenHash },
      select: identityFields,
    });
  }

  /** Identity of a session token that has not expired yet. */
  async findBySessionHash(
    tokenHash: string,
    now: Date,
  ): Promise<UserIdentity | null> {
    const session = await this.db.userSession.findUnique({
      where: { tokenHash },
      select: { expiresAt: true, user: { select: identityFields } },
    });
    return session && session.expiresAt > now ? session.user : null;
  }

  findCredentials(
    username: string,
  ): Promise<(UserIdentity & { passwordHash: string | null }) | null> {
    return this.db.user.findUnique({
      where: { username },
      select: { ...identityFields, passwordHash: true },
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

  async createAccount(account: NewAccount): Promise<UserIdentity> {
    try {
      return await this.db.user.create({
        data: account,
        select: identityFields,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ApplicationError(409, 'USERNAME_TAKEN');
      throw error;
    }
  }

  async createSession(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
  ): Promise<void> {
    await this.db.userSession.create({
      data: { userId, tokenHash, expiresAt },
    });
  }

  /** Removes the session and the user's already expired ones. */
  async deleteSession(tokenHash: string, now: Date): Promise<void> {
    const session = await this.db.userSession.findUnique({
      where: { tokenHash },
      select: { userId: true },
    });
    if (!session) return;
    await this.db.userSession.deleteMany({
      where: {
        userId: session.userId,
        OR: [{ tokenHash }, { expiresAt: { lte: now } }],
      },
    });
  }

  updateHobbies(userId: string, hobbies: string[]): Promise<UserIdentity> {
    return this.db.user.update({
      where: { id: userId },
      data: { hobbies },
      select: identityFields,
    });
  }
}
