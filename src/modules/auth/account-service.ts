import { ApplicationError } from '../../shared/application-error.js';
import type { Registration, UserIdentity } from '../users/domain/user.js';
import type {
  NewAccount,
  UserRepository,
} from '../users/persistence/user-repository.js';
import { decoyPasswordHash, hashPassword, verifyPassword } from './password.js';
import { createApiToken, hashApiToken } from './token.js';

export interface AttemptLimiter {
  consume(subject: string): Promise<void>;
}

export interface SessionGrant {
  token: string;
  expiresAt: string;
  user: UserIdentity;
}

type AccountStore = Pick<
  UserRepository,
  'findCredentials' | 'createAccount' | 'createSession' | 'deleteSession'
>;

/**
 * Username/password accounts with expiring sessions (DEC-060). Attempts are limited per username
 * and per client address before any password work, so guessing costs the attacker the window.
 */
export class AccountService {
  constructor(
    private readonly users: AccountStore,
    private readonly limiter: AttemptLimiter,
    private readonly sessionTtlMs: number,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async register(input: Registration, client: string): Promise<SessionGrant> {
    await this.limiter.consume(`register:ip:${client}`);
    const account: NewAccount = {
      name: input.name,
      timezone: input.timezone,
      username: input.username,
      passwordHash: await hashPassword(input.password),
      hobbies: input.hobbies,
      // Unused individual token: the column stays mandatory for provisioned users.
      apiTokenHash: hashApiToken(createApiToken()),
    };
    const user = await this.users.createAccount(account);
    return this.openSession(user);
  }

  async login(
    username: string,
    password: string,
    client: string,
  ): Promise<SessionGrant> {
    await this.limiter.consume(`login:ip:${client}`);
    await this.limiter.consume(`login:user:${username}`);
    const credentials = await this.users.findCredentials(username);
    const valid = await verifyPassword(
      password,
      credentials?.passwordHash ?? decoyPasswordHash,
    );
    if (!credentials?.passwordHash || !valid)
      throw new ApplicationError(401, 'INVALID_CREDENTIALS');
    const { id, name, timezone, hobbies } = credentials;
    return this.openSession({ id, name, timezone, username, hobbies });
  }

  logout(token: string): Promise<void> {
    return this.users.deleteSession(hashApiToken(token), this.now());
  }

  private async openSession(user: UserIdentity): Promise<SessionGrant> {
    return { ...(await this.issue(user.id)), user };
  }

  private async issue(userId: string): Promise<Omit<SessionGrant, 'user'>> {
    const token = createApiToken();
    const expiresAt = new Date(this.now().getTime() + this.sessionTtlMs);
    await this.users.createSession(userId, hashApiToken(token), expiresAt);
    return { token, expiresAt: expiresAt.toISOString() };
  }
}
