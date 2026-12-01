import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { connect } from 'amqplib';
import { z } from 'zod';
import { createCoreDatabase } from '../fixtures/core-database.js';
import { buildApp } from '../../src/server/app.js';
import { registerCore } from '../../src/server/core.js';
import { registerRecommendations } from '../../src/server/recommendations-runtime.js';
import { queueNames } from '../../src/infrastructure/rabbitmq/contracts.js';
import { createApiToken, hashApiToken } from '../../src/modules/auth/token.js';
import {
  LlmError,
  type LlmProvider,
} from '../../src/modules/llm/llm-provider.js';
import { serverInfoFixture } from '../fixtures/llm.js';

void test(
  'HTTP to real queue and PostgreSQL generates without mutation and applies only confirmed decisions',
  { timeout: 60000 },
  async (t) => {
    const fixture = await createCoreDatabase();
    const config = {
      ...fixture.config,
      RABBITMQ_PREFIX: `flow-test-${randomUUID()}`,
      RECOMMENDATION_RATE_PREFIX: `flow-rate-${randomUUID()}`,
      RECOMMENDATION_POLL_MS: 100,
      LLM_BASE_URL: 'http://fixture.invalid',
      LLM_MODEL: 'fixture-model',
      RECOMMENDATION_RATE_LIMIT: 10,
    };
    const up = () => Promise.resolve();
    const app = buildApp(
      config,
      { postgres: up, redis: up, rabbitmq: up },
      false,
    );
    let calls = 0;
    let pauseUntilShutdown = false;
    const provider: LlmProvider = {
      healthCheck: () => Promise.resolve({ status: 'ready' }),
      getModelInfo: () => Promise.resolve({ model: config.LLM_MODEL }),
      getServerInfo: () => Promise.resolve(serverInfoFixture),
      generateRecommendation: async (input, signal) => {
        calls++;
        if (pauseUntilShutdown) {
          try {
            await delay(60000, undefined, { signal });
          } catch {
            await delay(700);
            throw new LlmError('LLM_CANCELLED');
          }
        }
        const context = z
          .object({
            affectedTaskId: z.uuid(),
            horizon: z.object({ from: z.string() }),
          })
          .parse(JSON.parse(input.messages[1]!.content));
        await delay(30);
        return {
          data: input.outputSchema.parse({
            summary: 'Reagendar tarefa afetada',
            justification: 'Intervalo disponível no horizonte',
            actions: [
              {
                type: 'RESCHEDULE',
                taskId: context.affectedTaskId,
                scheduledAt: new Date(
                  Date.parse(context.horizon.from) + 3600000,
                ).toISOString(),
                reason: 'Evitar indisponibilidade',
              },
            ],
          }),
          metric: {
            interactionId: randomUUID(),
            operation: 'generation' as const,
            model: config.LLM_MODEL,
            createdAt: new Date().toISOString(),
            latencyMs: 30,
            success: true,
            promptVersion: input.promptVersion,
          },
        };
      },
    };
    const composition = registerRecommendations(
      app,
      fixture.db,
      config,
      provider,
    );
    registerCore(app, fixture.db, config.DATABASE_SCHEMA, composition.service);
    t.after(async () => {
      await app.close();
      const connection = await connect(config.RABBITMQ_URL);
      try {
        const channel = await connection.createChannel();
        const names = queueNames(config.RABBITMQ_PREFIX);
        for (const queue of [names.queue, names.deadQueue])
          await channel.deleteQueue(queue);
        for (const exchange of [names.exchange, names.deadExchange])
          await channel.deleteExchange(exchange);
      } finally {
        await connection.close();
        await fixture.close();
      }
    });
    const token = createApiToken();
    const user = await fixture.db.user.create({
      data: {
        name: 'Flow fixture',
        timezone: 'UTC',
        apiTokenHash: hashApiToken(token),
      },
    });
    const task = await fixture.db.task.create({
      data: { userId: user.id, title: 'Flow task', durationMinutes: 30 },
    });
    const send = (
      method: 'GET' | 'POST' | 'PATCH',
      url: string,
      payload?: object,
    ) =>
      app.inject({
        method,
        url,
        ...(payload ? { payload } : {}),
        headers: { authorization: `Bearer ${token}` },
      });
    const dto = z.object({
      id: z.uuid(),
      status: z.string(),
      errorCode: z.string().nullable(),
      recommendation: z
        .object({
          id: z.uuid(),
          actions: z.array(z.object({ taskId: z.uuid(), to: z.string() })),
          decision: z.string().nullable(),
        })
        .nullable(),
    });
    const input = {
      taskId: task.id,
      from: '2030-01-01T00:00:00Z',
      to: '2030-01-02T00:00:00Z',
      unavailable: [],
      additionalContext: '',
      idempotencyKey: randomUUID(),
    };
    const created = await send('POST', '/api/recommendation-requests', input);
    assert.equal(created.statusCode, 202, created.body);
    const id = dto.parse(created.json()).id;
    let completed: z.infer<typeof dto> | undefined;
    for (let attempt = 0; attempt < 150; attempt++) {
      const response = await send('GET', `/api/recommendation-requests/${id}`);
      completed = dto.parse(response.json());
      if (completed.status === 'COMPLETED' || completed.status === 'FAILED')
        break;
      await delay(100);
    }
    assert.equal(completed?.status, 'COMPLETED', JSON.stringify(completed));
    assert.ok(completed?.recommendation);
    assert.equal(completed.recommendation.actions.length, 1);
    assert.deepEqual(
      await fixture.db.task.findUniqueOrThrow({ where: { id: task.id } }),
      task,
    );
    const interaction = await fixture.db.llmInteraction.findFirstOrThrow({
      where: { requestId: id },
    });
    assert.equal(interaction.promptVersion, 'task-recommendation-v6');
    assert.equal(interaction.structurallyValid, true);
    assert.equal(interaction.semanticallyValid, true);
    await composition.runtime!.publish(id);
    await delay(200);
    assert.equal(calls, 1);
    assert.equal(
      await fixture.db.llmInteraction.count({ where: { requestId: id } }),
      1,
    );
    const decisionUrl = `/api/recommendations/${completed.recommendation.id}/decision`;
    assert.equal(
      (
        await send('POST', decisionUrl, {
          decision: 'ACCEPTED',
          confirmed: false,
        })
      ).statusCode,
      400,
    );
    assert.deepEqual(
      await fixture.db.task.findUniqueOrThrow({ where: { id: task.id } }),
      task,
    );
    const accepted = await send('POST', decisionUrl, {
      decision: 'ACCEPTED',
      confirmed: true,
    });
    assert.equal(accepted.statusCode, 200, accepted.body);
    assert.equal(
      (
        await send('POST', decisionUrl, {
          decision: 'ACCEPTED',
          confirmed: true,
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await send('POST', decisionUrl, {
          decision: 'REJECTED',
          confirmed: false,
        })
      ).statusCode,
      409,
    );
    const changed = await fixture.db.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    assert.equal(changed.version, 2);
    assert.equal(
      changed.scheduledAt?.toISOString(),
      '2030-01-01T01:00:00.000Z',
    );
    pauseUntilShutdown = true;
    const interrupted = await send('POST', '/api/recommendation-requests', {
      ...input,
      idempotencyKey: randomUUID(),
    });
    assert.equal(interrupted.statusCode, 202, interrupted.body);
    const interruptedId = dto.parse(interrupted.json()).id;
    for (let attempt = 0; attempt < 100 && calls < 2; attempt++)
      await delay(50);
    assert.equal(calls, 2);
    await app.close();
    const interruptedInteraction =
      await fixture.db.llmInteraction.findFirstOrThrow({
        where: { requestId: interruptedId },
      });
    assert.ok(
      interruptedInteraction.finishedAt,
      'shutdown must drain cancelled worker persistence before database disconnection',
    );
    assert.equal(interruptedInteraction.errorCode, 'LLM_CANCELLED');
    assert.equal(
      (
        await fixture.db.recommendationRequest.findUniqueOrThrow({
          where: { id: interruptedId },
        })
      ).status,
      'PENDING',
    );
  },
);
