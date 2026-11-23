import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  LlmError,
  type GenerationInput,
  type LlmProvider,
} from '../../src/modules/llm/llm-provider.js';
import { RecommendationWorker } from '../../src/modules/recommendations/application/worker.js';
import { createCoreDatabase } from '../fixtures/core-database.js';
import { serverInfoFixture } from '../fixtures/llm.js';

void test(
  'worker records validation and attempts without applying tasks',
  { timeout: 60000 },
  async (t) => {
    const fixture = await createCoreDatabase();
    t.after(() => fixture.close());
    const { db } = fixture;
    const user = await db.user.create({
      data: {
        name: 'Worker fixture',
        timezone: 'UTC',
        apiTokenHash: randomUUID().replaceAll('-', '').repeat(2),
      },
    });
    const task = await db.task.create({
      data: {
        userId: user.id,
        title: 'Artificial worker task',
        durationMinutes: 30,
      },
    });
    const from = new Date(Date.now() + 86400000);
    const to = new Date(from.getTime() + 86400000);
    const proposal = {
      summary: 'Reagendamento',
      justification: 'Intervalo disponível',
      actions: [
        {
          type: 'RESCHEDULE',
          taskId: task.id,
          scheduledAt: new Date(from.getTime() + 3600000).toISOString(),
          reason: 'Disponibilidade',
        },
      ],
    };
    const settings = {
      timeoutMs: 10000,
      leaseMs: 20000,
      maxAttempts: 2,
      model: 'artificial-model',
      temperature: 0.2,
      maxTokens: 512,
    };
    let calls = 0;
    function provider(run: () => Promise<unknown>): LlmProvider {
      return {
        healthCheck: () => Promise.resolve({ status: 'ready' }),
        getModelInfo: () => Promise.resolve({ model: settings.model }),
        getServerInfo: () => Promise.resolve(serverInfoFixture),
        async generateRecommendation<T>(input: GenerationInput<T>) {
          calls++;
          assert.equal(input.promptVersion, 'task-recommendation-v5');
          assert.match(input.messages[0]?.content ?? '', /unavailable/);
          assert.ok(
            (input.messages[1]?.content ?? '').includes('"hobbies":[]'),
          );
          assert.ok(
            (input.messages[1]?.content ?? '').includes('"candidateSlots":['),
          );
          const output = await run();
          return {
            data: input.outputSchema.parse(output),
            rawContent: JSON.stringify(output),
            metric: {
              interactionId: randomUUID(),
              operation: 'generation' as const,
              model: settings.model,
              createdAt: new Date().toISOString(),
              latencyMs: 1,
              success: true,
              promptTokens: 20,
              completionTokens: 10,
            },
          };
        },
      };
    }
    const good = provider(() => Promise.resolve(proposal));
    async function request(unavailable: { from: string; to: string }[] = []) {
      return db.recommendationRequest.create({
        data: {
          userId: user.id,
          affectedTaskId: task.id,
          horizonFrom: from,
          horizonTo: to,
          unavailable,
          idempotencyKey: randomUUID(),
          inputHash: 'a'.repeat(64),
          outbox: { create: {} },
        },
      });
    }
    await t.test(
      'one final recommendation and attempt survive duplicate deliveries',
      async () => {
        const row = await request();
        const worker = new RecommendationWorker(
          db,
          fixture.config.DATABASE_SCHEMA,
          settings,
          good,
        );
        await Promise.all([worker.handle(row.id), worker.handle(row.id)]);
        const saved = await db.recommendationRequest.findUniqueOrThrow({
          where: { id: row.id },
          include: { recommendation: true, interactions: true },
        });
        assert.equal(saved.status, 'COMPLETED');
        assert.ok(saved.recommendation);
        assert.equal(saved.interactions.length, 1);
        assert.equal(saved.interactions[0]?.semanticallyValid, true);
        assert.equal(saved.interactions[0]?.promptTokens, 20);
        assert.equal(
          saved.interactions[0]?.promptVersion,
          'task-recommendation-v5',
        );
        assert.deepEqual(
          saved.interactions[0]?.modelVersion,
          serverInfoFixture,
        );
        assert.equal(
          saved.interactions[0]?.rawOutput,
          JSON.stringify(proposal),
        );
        assert.match(
          String(
            (saved.interactions[0]?.parameters as Record<string, unknown>)
              .messagesSha256,
          ),
          /^[0-9a-f]{64}$/,
        );
        assert.deepEqual(
          await db.task.findUniqueOrThrow({ where: { id: task.id } }),
          task,
        );
        const before = calls;
        await worker.handle(row.id);
        assert.equal(calls, before);
      },
    );
    await t.test(
      'invented IDs and structured unavailability produce safe failures',
      async () => {
        const invented = await request();
        await new RecommendationWorker(
          db,
          fixture.config.DATABASE_SCHEMA,
          settings,
          provider(() =>
            Promise.resolve({
              ...proposal,
              actions: [{ ...proposal.actions[0], taskId: randomUUID() }],
            }),
          ),
        ).handle(invented.id);
        const failed = await db.recommendationRequest.findUniqueOrThrow({
          where: { id: invented.id },
          include: { interactions: true },
        });
        assert.equal(failed.status, 'FAILED');
        assert.equal(failed.errorCode, 'RECOMMENDATION_UNKNOWN_TASK');
        assert.equal(failed.interactions[0]?.structurallyValid, true);
        assert.equal(failed.interactions[0]?.semanticallyValid, false);
        const unavailable = await request([
          { from: from.toISOString(), to: to.toISOString() },
        ]);
        await new RecommendationWorker(
          db,
          fixture.config.DATABASE_SCHEMA,
          settings,
          good,
        ).handle(unavailable.id);
        assert.equal(
          (
            await db.recommendationRequest.findUniqueOrThrow({
              where: { id: unavailable.id },
            })
          ).errorCode,
          'RECOMMENDATION_UNAVAILABLE',
        );
      },
    );
    await t.test(
      'transient failures retry within the PostgreSQL bound and retain attempts',
      async () => {
        const row = await request();
        const failure = new RecommendationWorker(
          db,
          fixture.config.DATABASE_SCHEMA,
          settings,
          provider(() => Promise.reject(new LlmError('LLM_TIMEOUT'))),
        );
        await failure.handle(row.id);
        assert.equal(
          (
            await db.recommendationRequest.findUniqueOrThrow({
              where: { id: row.id },
            })
          ).status,
          'PENDING',
        );
        assert.equal(
          (
            await db.recommendationOutbox.findUniqueOrThrow({
              where: { requestId: row.id },
            })
          ).publishedAt,
          null,
        );
        await failure.handle(row.id);
        const saved = await db.recommendationRequest.findUniqueOrThrow({
          where: { id: row.id },
          include: { interactions: true },
        });
        assert.equal(saved.status, 'FAILED');
        assert.equal(saved.attempts, 2);
        assert.equal(saved.interactions.length, 2);
        assert.ok(
          saved.interactions.every(
            (value) =>
              value.errorCode === 'LLM_TIMEOUT' && value.finishedAt !== null,
          ),
        );
        await failure.handle(row.id);
        assert.equal(
          await db.llmInteraction.count({ where: { requestId: row.id } }),
          2,
        );
      },
    );
    await t.test(
      'an expired worker cannot overwrite the replacement result',
      async () => {
        const row = await request();
        let release!: () => void;
        let entered!: () => void;
        const started = new Promise<void>((resolve) => {
          entered = resolve;
        });
        const waiting = new Promise<void>((resolve) => {
          release = resolve;
        });
        const old = new RecommendationWorker(
          db,
          fixture.config.DATABASE_SCHEMA,
          settings,
          provider(async () => {
            entered();
            await waiting;
            return proposal;
          }),
        );
        const running = old.handle(row.id);
        await started;
        await db.recommendationRequest.update({
          where: { id: row.id },
          data: { processingLeaseUntil: new Date(0) },
        });
        await new RecommendationWorker(
          db,
          fixture.config.DATABASE_SCHEMA,
          settings,
          good,
        ).handle(row.id);
        release();
        await running;
        const saved = await db.recommendationRequest.findUniqueOrThrow({
          where: { id: row.id },
          include: {
            recommendation: true,
            interactions: { orderBy: { attempt: 'asc' } },
          },
        });
        assert.equal(saved.status, 'COMPLETED');
        assert.equal(saved.attempts, 2);
        assert.equal(
          saved.interactions[0]?.errorCode,
          'PROCESSING_INTERRUPTED',
        );
        assert.equal(saved.interactions[1]?.semanticallyValid, true);
        assert.equal(
          await db.recommendation.count({ where: { requestId: row.id } }),
          1,
        );
      },
    );
    assert.deepEqual(
      await db.task.findUniqueOrThrow({ where: { id: task.id } }),
      task,
    );
  },
);
