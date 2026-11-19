import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  LlmError,
  type GenerationInput,
  type LlmProvider,
} from '../../src/modules/llm/llm-provider.js';
import {
  summarize,
  toHistoryRecord,
} from '../../src/modules/history/export-record.js';
import { loadHistory } from '../../src/modules/history/history-query.js';
import { RecommendationWorker } from '../../src/modules/recommendations/application/worker.js';
import { createCoreDatabase } from '../fixtures/core-database.js';
import { serverInfoFixture } from '../fixtures/llm.js';

void test(
  'history export links persisted requests, attempts, recommendations and decisions',
  { timeout: 60000 },
  async (t) => {
    const fixture = await createCoreDatabase();
    t.after(() => fixture.close());
    const { db } = fixture;
    const user = await db.user.create({
      data: {
        name: 'History fixture',
        timezone: 'UTC',
        apiTokenHash: randomUUID().replaceAll('-', '').repeat(2),
      },
    });
    const task = await db.task.create({
      data: {
        userId: user.id,
        title: 'Artificial history task',
        durationMinutes: 30,
      },
    });
    const from = new Date(Date.now() + 86400000);
    const to = new Date(from.getTime() + 86400000);
    const proposal = {
      summary: 'Reagendamento',
      justification: 'Intervalo livre',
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
      maxAttempts: 1,
      model: 'artificial-model',
      temperature: 0.2,
      maxTokens: 512,
    };
    function provider(fail: boolean): LlmProvider {
      return {
        healthCheck: () => Promise.resolve({ status: 'ready' }),
        getModelInfo: () => Promise.resolve({ model: settings.model }),
        getServerInfo: () => Promise.resolve(serverInfoFixture),
        generateRecommendation<T>(input: GenerationInput<T>) {
          if (fail)
            return Promise.reject(
              new LlmError('LLM_INVALID_RESPONSE', undefined, 'not JSON'),
            );
          return Promise.resolve({
            data: input.outputSchema.parse(proposal),
            rawContent: JSON.stringify(proposal),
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
    }
    async function processed(fail: boolean) {
      const row = await db.recommendationRequest.create({
        data: {
          userId: user.id,
          affectedTaskId: task.id,
          horizonFrom: from,
          horizonTo: to,
          additionalContext: '',
          idempotencyKey: randomUUID(),
          inputHash: 'a'.repeat(64),
          outbox: { create: {} },
        },
      });
      await new RecommendationWorker(
        db,
        fixture.config.DATABASE_SCHEMA,
        settings,
        provider(fail),
      ).handle(row.id);
      return row.id;
    }
    const completedId = await processed(false);
    const failedId = await processed(true);
    const recommendation = await db.recommendation.findUniqueOrThrow({
      where: { requestId: completedId },
    });
    await db.recommendationDecision.create({
      data: {
        recommendationId: recommendation.id,
        userId: user.id,
        decision: 'REJECTED',
      },
    });

    const records = (await loadHistory(db, {})).map((row) =>
      toHistoryRecord(row, { includeContent: true }),
    );
    assert.deepEqual(
      records.map((item) => item.requestId),
      [completedId, failedId],
    );
    assert.deepEqual(summarize(records), {
      requests: 2,
      interactions: 2,
      recommendations: 1,
      decisions: 1,
      recordsWithIntegrityIssues: 0,
    });
    const [completed, failed] = records;
    assert.equal(completed?.status, 'COMPLETED');
    assert.equal(completed?.recommendation?.id, recommendation.id);
    assert.equal(completed?.decision?.decision, 'REJECTED');
    assert.equal(
      completed?.interactions[0]?.rawOutput,
      JSON.stringify(proposal),
    );
    assert.deepEqual(
      completed?.interactions[0]?.modelVersion,
      serverInfoFixture,
    );
    assert.equal(failed?.status, 'FAILED');
    assert.equal(failed?.interactions[0]?.errorCode, 'LLM_INVALID_RESPONSE');
    assert.equal(failed?.interactions[0]?.structurallyValid, false);
    assert.equal(failed?.interactions[0]?.rawOutput, 'not JSON');
    assert.equal(failed?.recommendation, null);

    const only = await loadHistory(db, { requestId: failedId });
    assert.deepEqual(
      only.map((row) => row.id),
      [failedId],
    );
    assert.equal(
      (await loadHistory(db, { from: new Date(Date.now() + 60000) })).length,
      0,
    );
    const metrics = JSON.stringify(
      (await loadHistory(db, {})).map((row) =>
        toHistoryRecord(row, { includeContent: false }),
      ),
    );
    assert.ok(!metrics.includes(user.id));
    assert.ok(!metrics.includes('Artificial history task'));
    assert.ok(!metrics.includes('not JSON'));
    assert.deepEqual(
      await db.task.findUniqueOrThrow({ where: { id: task.id } }),
      task,
    );
  },
);
