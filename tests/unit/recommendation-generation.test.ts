import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RecommendationGenerationService } from '../../src/modules/recommendations/application/generation-service.js';
import type {
  ContextTask,
  RecommendationContext,
} from '../../src/modules/recommendations/domain/context.js';
import {
  LlmError,
  type GenerationInput,
  type LlmProvider,
  type LlmMetric,
} from '../../src/modules/llm/llm-provider.js';
import type { ValidationConditions } from '../../src/modules/recommendations/domain/validate-recommendation.js';
import { serverInfoFixture } from '../fixtures/llm.js';

const task: ContextTask = {
  id: '00000000-0000-4000-8000-000000000001',
  title: 'Estudar',
  status: 'PENDING',
  priority: 'MEDIUM',
  categoryId: null,
  scheduledAt: '2026-10-14T12:00:00Z',
  endsAt: '2026-10-14T13:00:00Z',
  durationMinutes: 60,
  deadline: null,
  flexibility: 'FLEXIBLE',
  canReschedule: true,
  version: 1,
};
const context: RecommendationContext = {
  version: 1,
  timezone: 'America/Fortaleza',
  horizon: { from: '2026-10-14T10:00:00Z', to: '2026-10-15T10:00:00Z' },
  affectedTaskId: task.id,
  tasks: [task],
  preferences: [],
  additionalContext: '',
};
const conditions: ValidationConditions = {
  now: new Date(context.horizon.from),
  timezone: context.timezone,
  agendaComplete: true,
  agenda: [task],
  preferences: [],
  unavailable: [],
};
const proposal = {
  summary: 'Reagendar',
  justification: 'Há disponibilidade.',
  actions: [
    {
      type: 'RESCHEDULE',
      taskId: task.id,
      scheduledAt: '2026-10-14T15:00:00Z',
      reason: 'Sem conflito.',
    },
  ],
};
const metric: LlmMetric = {
  interactionId: '00000000-0000-4000-8000-000000000002',
  operation: 'generation',
  model: 'fixture-model',
  promptVersion: 'task-recommendation-v1',
  createdAt: context.horizon.from,
  latencyMs: 1,
  success: true,
};

function provider(events: string[], after?: () => void): LlmProvider {
  return {
    healthCheck: () => Promise.resolve({ status: 'ready' }),
    getModelInfo: () => Promise.resolve({ model: metric.model }),
    getServerInfo: () => Promise.resolve(serverInfoFixture),
    generateRecommendation: <T>(input: GenerationInput<T>) => {
      events.push('model');
      assert.equal(input.promptVersion, 'task-recommendation-v1');
      after?.();
      return Promise.resolve({
        data: input.outputSchema.parse(proposal),
        metric,
      });
    },
  };
}

void test('generation rereads authoritative conditions after inference and returns only a validated proposal', async () => {
  const events: string[] = [];
  const result = await new RecommendationGenerationService(
    provider(events),
  ).generate(context, () => {
    events.push('read-current');
    return Promise.resolve(conditions);
  });
  assert.deepEqual(events, ['model', 'read-current']);
  assert.equal(result.validationVersion, 'recommendation-validation-v1');
  assert.equal(result.actions[0]?.expectedVersion, 1);
  assert.deepEqual(result.context, context);
  assert.notEqual(result.context, context);
  assert.equal(task.scheduledAt, '2026-10-14T12:00:00Z');
});

void test('structurally valid output is rejected if the task changes during inference', async () => {
  await assert.rejects(
    new RecommendationGenerationService(provider([])).generate(context, () =>
      Promise.resolve({ ...conditions, agenda: [{ ...task, version: 2 }] }),
    ),
    /RECOMMENDATION_STALE_TASK/,
  );
});

void test('cancelled inference never reads current conditions or returns a proposal', async () => {
  const abort = new AbortController();
  let reads = 0;
  await assert.rejects(
    new RecommendationGenerationService(
      provider([], () => abort.abort()),
    ).generate(
      context,
      () => {
        reads++;
        return Promise.resolve(conditions);
      },
      abort.signal,
    ),
    (error) => error instanceof LlmError && error.code === 'LLM_CANCELLED',
  );
  assert.equal(reads, 0);
});
