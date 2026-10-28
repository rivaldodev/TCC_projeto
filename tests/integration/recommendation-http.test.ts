import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createCoreDatabase } from '../fixtures/core-database.js';
import { buildApp } from '../../src/server/app.js';
import { registerCore } from '../../src/server/core.js';
import { RecommendationRequestService } from '../../src/modules/recommendations/application/request-service.js';
import { PrismaRecommendationRepository } from '../../src/modules/recommendations/persistence/prisma-recommendation-repository.js';
import { RedisRecommendationLimiter } from '../../src/infrastructure/redis/recommendation-limiter.js';
import { createApiToken, hashApiToken } from '../../src/modules/auth/token.js';
import { z } from 'zod';

void test(
  'recommendation HTTP authenticates, persists idempotently, rate limits and protects decisions',
  { timeout: 60000 },
  async (t) => {
    const fixture = await createCoreDatabase();
    const up = () => Promise.resolve();
    const app = buildApp(
      fixture.config,
      { postgres: up, redis: up, rabbitmq: up },
      false,
    );
    t.after(async () => {
      await app.close();
      await fixture.close();
    });
    const repository = new PrismaRecommendationRepository(
      fixture.db,
      fixture.config.DATABASE_SCHEMA,
    );
    const limiter = new RedisRecommendationLimiter(fixture.config.REDIS_URL, {
      prefix: `http-test-${randomUUID()}`,
      limit: 1,
      windowSeconds: 5,
      timeoutMs: 1000,
    });
    registerCore(
      app,
      fixture.db,
      fixture.config.DATABASE_SCHEMA,
      new RecommendationRequestService(repository, limiter, true),
    );
    const token = createApiToken();
    const user = await fixture.db.user.create({
      data: {
        name: 'HTTP fixture',
        timezone: 'UTC',
        apiTokenHash: hashApiToken(token),
      },
    });
    const otherToken = createApiToken();
    await fixture.db.user.create({
      data: {
        name: 'Other',
        timezone: 'UTC',
        apiTokenHash: hashApiToken(otherToken),
      },
    });
    const task = await fixture.db.task.create({
      data: { userId: user.id, title: 'HTTP task', durationMinutes: 30 },
    });
    const input = {
      taskId: task.id,
      from: '2030-01-01T00:00:00Z',
      to: '2030-01-02T00:00:00Z',
      unavailable: [],
      additionalContext: '',
      idempotencyKey: randomUUID(),
    };
    const send = (
      method: 'GET' | 'POST',
      url: string,
      payload?: object,
      auth = token,
    ) =>
      app.inject({
        method,
        url,
        ...(payload ? { payload } : {}),
        headers: { authorization: `Bearer ${auth}` },
      });
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/recommendation-requests',
          payload: input,
        })
      ).statusCode,
      401,
    );
    assert.equal(
      (
        await send('POST', '/api/recommendation-requests', {
          ...input,
          agendaComplete: true,
        })
      ).statusCode,
      400,
    );
    const created = await send('POST', '/api/recommendation-requests', input);
    assert.equal(created.statusCode, 202, created.body);
    const request = z
      .object({ id: z.uuid(), status: z.literal('PENDING') })
      .parse(created.json());
    assert.equal(
      (await send('POST', '/api/recommendation-requests', input)).json<{
        id: string;
      }>().id,
      request.id,
    );
    assert.equal(
      (
        await send('POST', '/api/recommendation-requests', {
          ...input,
          additionalContext: 'different',
        })
      ).statusCode,
      409,
    );
    const limited = await send('POST', '/api/recommendation-requests', {
      ...input,
      idempotencyKey: randomUUID(),
    });
    assert.equal(limited.statusCode, 429, limited.body);
    assert.ok(Number(limited.headers['retry-after']) >= 1);
    assert.equal(
      (
        await send(
          'GET',
          `/api/recommendation-requests/${request.id}`,
          undefined,
          otherToken,
        )
      ).statusCode,
      404,
    );
    assert.deepEqual(
      (
        await send(
          'GET',
          `/api/recommendation-requests?taskId=${task.id}`,
          undefined,
          otherToken,
        )
      ).json(),
      { items: [] },
    );
    assert.equal(
      (await send('GET', `/api/recommendation-requests/${request.id}`))
        .statusCode,
      200,
    );
    assert.equal(
      (
        await send('POST', `/api/recommendations/${randomUUID()}/decision`, {
          decision: 'ACCEPTED',
        })
      ).statusCode,
      400,
    );
    assert.equal(
      await fixture.db.recommendationRequest.count({
        where: { userId: user.id },
      }),
      1,
    );
    assert.equal(await fixture.db.recommendationOutbox.count(), 1);
    assert.deepEqual(
      await fixture.db.task.findUniqueOrThrow({ where: { id: task.id } }),
      task,
    );
  },
);
