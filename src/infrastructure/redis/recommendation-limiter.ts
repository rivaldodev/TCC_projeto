import { createHash } from 'node:crypto';
import { Redis } from 'ioredis';
import { ApplicationError } from '../../shared/application-error.js';

const consumeScript = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {count, redis.call('TTL', KEYS[1])}
`;
export class RedisRecommendationLimiter {
  constructor(
    private readonly url: string,
    private readonly settings: {
      prefix: string;
      limit: number;
      windowSeconds: number;
      timeoutMs: number;
      /** Error codes; the defaults are the recommendation ones. Auth reuses the limiter (DEC-060). */
      codes?: { limited: string; unavailable: string };
    },
  ) {}
  async consume(subject: string): Promise<void> {
    const codes = this.settings.codes ?? {
      limited: 'RECOMMENDATION_RATE_LIMIT',
      unavailable: 'RECOMMENDATION_RATE_UNAVAILABLE',
    };
    const key = `${this.settings.prefix}:${createHash('sha256').update(subject).digest('hex')}`;
    const client = new Redis(this.url, {
      lazyConnect: true,
      connectTimeout: this.settings.timeoutMs,
      commandTimeout: this.settings.timeoutMs,
      retryStrategy: () => null,
      maxRetriesPerRequest: 0,
      enableOfflineQueue: false,
      enableReadyCheck: false,
    });
    client.on('error', () => undefined);
    try {
      await client.connect();
      const result: unknown = await client.eval(
        consumeScript,
        1,
        key,
        this.settings.windowSeconds,
      );
      if (
        !Array.isArray(result) ||
        result.length !== 2 ||
        typeof result[0] !== 'number' ||
        typeof result[1] !== 'number'
      )
        throw new Error('INVALID_LIMIT_RESULT');
      if (result[0] > this.settings.limit)
        throw new ApplicationError(429, codes.limited, {
          retryAfter: Math.max(1, result[1]),
        });
    } catch (error) {
      if (error instanceof ApplicationError) throw error;
      throw new ApplicationError(503, codes.unavailable);
    } finally {
      client.disconnect();
    }
  }
}
