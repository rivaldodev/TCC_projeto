import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type {
  GenerationInput,
  LlmProvider,
} from '../../src/modules/llm/llm-provider.js';
import { RecommendationWorker } from '../../src/modules/recommendations/application/worker.js';
import { PrismaRecommendationRepository } from '../../src/modules/recommendations/persistence/prisma-recommendation-repository.js';
import { ApplicationError } from '../../src/shared/application-error.js';
import { createCoreDatabase } from '../fixtures/core-database.js';
import { serverInfoFixture } from '../fixtures/llm.js';

interface PlanDecoding {
  properties: {
    items: { items: { properties: { scheduledAt: { enum: string[] } } } };
  };
}

void test(
  'a plan is generated from free blocks and only confirmed items become tasks',
  { timeout: 60000 },
  async (t) => {
    const fixture = await createCoreDatabase();
    t.after(() => fixture.close());
    const { db } = fixture;
    const schema = fixture.config.DATABASE_SCHEMA;
    const user = await db.user.create({
      data: {
        name: 'Plan fixture',
        timezone: 'UTC',
        hobbies: ['violão'],
        apiTokenHash: randomUUID().replaceAll('-', '').repeat(2),
      },
    });
    const category = await db.category.create({
      data: { userId: user.id, name: 'Estudos', nameKey: 'estudos' },
    });
    const repository = new PrismaRecommendationRepository(db, schema);
    const day = new Date(Date.now() + 2 * 86400000);
    day.setUTCHours(0, 0, 0, 0);
    const input = {
      from: day.toISOString(),
      to: new Date(day.getTime() + 86400000).toISOString(),
      unavailable: [],
      additionalContext: 'quero estudar mais',
      idempotencyKey: randomUUID(),
    };
    const settings = {
      timeoutMs: 10000,
      leaseMs: 20000,
      maxAttempts: 2,
      model: 'artificial-model',
      temperature: 0.2,
      maxTokens: 512,
    };
    let seen: string[] = [];
    const provider: LlmProvider = {
      healthCheck: () => Promise.resolve({ status: 'ready' }),
      getModelInfo: () => Promise.resolve({ model: settings.model }),
      getServerInfo: () => Promise.resolve(serverInfoFixture),
      generateRecommendation<T>(generation: GenerationInput<T>) {
        assert.equal(generation.promptVersion, 'task-plan-v1');
        assert.equal(generation.maxTokens, 1536);
        const decoding = generation.decodingSchema?.schema as unknown as
          PlanDecoding | undefined;
        seen =
          decoding?.properties.items.items.properties.scheduledAt.enum ?? [];
        assert.ok(
          generation.messages[1]?.content.includes('quero estudar mais'),
        );
        const output = {
          items: [
            {
              scheduledAt: seen[0],
              categoryId: category.id,
              title: 'Revisar cálculo',
              reason: 'Bloco livre',
            },
            {
              scheduledAt: seen[0],
              categoryId: category.id,
              title: 'Repetido',
              reason: 'Mesmo bloco',
            },
            {
              scheduledAt: seen[3],
              categoryId: category.id,
              title: 'Praticar violão',
              reason: 'Hobby',
            },
          ],
          summary: 'Dia de estudo',
          justification: 'Blocos livres',
        };
        return Promise.resolve({
          data: generation.outputSchema.parse(output),
          rawContent: JSON.stringify(output),
          metric: {
            interactionId: randomUUID(),
            operation: 'generation' as const,
            model: settings.model,
            createdAt: new Date().toISOString(),
            latencyMs: 1,
            success: true,
          },
        });
      },
    };

    const created = await repository.createPlan(user.id, input);
    assert.equal(created.kind, 'PLAN');
    assert.equal(created.status, 'PENDING');
    assert.deepEqual(
      (await repository.createPlan(user.id, input)).id,
      created.id,
    );
    await new RecommendationWorker(db, schema, settings, provider).handle(
      created.id,
    );
    assert.equal(seen.length, 15);
    const done = await repository.get(user.id, created.id);
    assert.equal(done.status, 'COMPLETED');
    const plan = done.recommendation;
    assert.ok(plan && 'items' in plan);
    assert.deepEqual(
      plan.items.map((item) => item.index),
      [0, 2],
    );
    assert.equal(plan.discardedItems, 1);
    assert.equal(plan.items[0]?.categoryName, 'Estudos');
    const interaction = await db.llmInteraction.findFirstOrThrow({
      where: { requestId: created.id },
    });
    assert.equal(interaction.promptVersion, 'task-plan-v1');
    assert.equal(interaction.validationVersion, 'plan-validation-v1');
    assert.equal(interaction.semanticallyValid, false);
    assert.equal(await db.task.count({ where: { userId: user.id } }), 0);

    await assert.rejects(
      repository.decide(user.id, plan.id, 'ACCEPTED', true),
      (error: unknown) =>
        error instanceof ApplicationError &&
        error.code === 'PLAN_ITEMS_REQUIRED',
    );
    await assert.rejects(
      repository.decide(user.id, plan.id, 'ACCEPTED', true, [1]),
      (error: unknown) =>
        error instanceof ApplicationError &&
        error.code === 'PLAN_INVALID_SELECTION',
    );
    // A task created meanwhile in the second block makes the confirmation stale as a whole.
    const blocker = await db.task.create({
      data: {
        userId: user.id,
        title: 'Compromisso novo',
        durationMinutes: 60,
        scheduledAt: new Date(plan.items[1]?.scheduledAt ?? ''),
        endsAt: new Date(plan.items[1]?.endsAt ?? ''),
      },
    });
    await assert.rejects(
      repository.decide(user.id, plan.id, 'ACCEPTED', true, [0, 2]),
      (error: unknown) =>
        error instanceof ApplicationError && error.code === 'PLAN_ITEM_STALE',
    );
    assert.equal(await db.task.count({ where: { userId: user.id } }), 1);
    await db.task.delete({ where: { id: blocker.id } });

    await repository.decide(user.id, plan.id, 'ACCEPTED', true, [2]);
    const tasks = await db.task.findMany({ where: { userId: user.id } });
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0]?.title, 'Praticar violão');
    assert.equal(tasks[0]?.categoryId, category.id);
    assert.equal(
      tasks[0]?.scheduledAt?.toISOString(),
      new Date(plan.items[1]?.scheduledAt ?? '').toISOString(),
    );
    const decided = await repository.get(user.id, created.id);
    assert.ok(
      decided.recommendation && 'selectedItems' in decided.recommendation,
    );
    assert.deepEqual(decided.recommendation.selectedItems, [2]);
    assert.equal(decided.recommendation.decision, 'ACCEPTED');
    await repository.decide(user.id, plan.id, 'ACCEPTED', true, [2]);
    await assert.rejects(
      repository.decide(user.id, plan.id, 'ACCEPTED', true, [0]),
      (error: unknown) =>
        error instanceof ApplicationError && error.code === 'DECISION_CONFLICT',
    );
    assert.equal(await db.task.count({ where: { userId: user.id } }), 1);
    assert.equal((await repository.listPlans(user.id)).length, 1);
  },
);
