import type { Database } from '../infrastructure/database/client.js';
import { RedisRecommendationLimiter } from '../infrastructure/redis/recommendation-limiter.js';
import { AccountService } from '../modules/auth/account-service.js';
import { UserRepository } from '../modules/users/persistence/user-repository.js';
import type { Config } from '../shared/config.js';

export function createAccountService(db: Database, config: Config) {
  const limiter = new RedisRecommendationLimiter(config.REDIS_URL, {
    prefix: config.AUTH_RATE_PREFIX,
    limit: config.AUTH_RATE_LIMIT,
    windowSeconds: config.AUTH_RATE_WINDOW_SECONDS,
    timeoutMs: config.HEALTH_TIMEOUT_MS,
    codes: { limited: 'AUTH_RATE_LIMIT', unavailable: 'AUTH_RATE_UNAVAILABLE' },
  });
  return new AccountService(
    new UserRepository(db),
    limiter,
    config.SESSION_TTL_HOURS * 3600000,
  );
}
