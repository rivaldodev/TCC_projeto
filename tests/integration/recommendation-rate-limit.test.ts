import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { RedisRecommendationLimiter } from '../../src/infrastructure/redis/recommendation-limiter.js';
import { readConfig } from '../../src/shared/config.js';
import { ApplicationError } from '../../src/shared/application-error.js';

void test('Redis recommendation limiter is atomic, isolated, expires and fails closed', async () => {
  const config = readConfig(process.env);
  const prefix = `rate-test-${randomUUID()}`;
  const limiter = new RedisRecommendationLimiter(config.REDIS_URL, {
    prefix,
    limit: 2,
    windowSeconds: 1,
    timeoutMs: 1000,
  });
  const userId = randomUUID();
  const results = await Promise.allSettled(
    [1, 2, 3, 4].map(() => limiter.consume(userId)),
  );
  assert.equal(
    results.filter((result) => result.status === 'fulfilled').length,
    2,
  );
  for (const result of results)
    if (result.status === 'rejected') {
      assert.ok(result.reason instanceof ApplicationError);
      assert.equal(result.reason.code, 'RECOMMENDATION_RATE_LIMIT');
      assert.ok(Number(result.reason.details?.retryAfter) >= 1);
    }
  await limiter.consume(randomUUID());
  await new Promise((resolve) => setTimeout(resolve, 1100));
  await limiter.consume(userId);
  const unavailable = new RedisRecommendationLimiter('redis://127.0.0.1:1', {
    prefix,
    limit: 2,
    windowSeconds: 1,
    timeoutMs: 100,
  });
  await assert.rejects(
    unavailable.consume(userId),
    (error: unknown) =>
      error instanceof ApplicationError &&
      error.statusCode === 503 &&
      error.code === 'RECOMMENDATION_RATE_UNAVAILABLE',
  );
});
