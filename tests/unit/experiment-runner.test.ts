import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ExperimentRunner,
  type ExperimentStore,
} from '../../src/modules/evaluation/application/experiment-runner.js';
import {
  experimentSeed,
  protocolSampling,
} from '../../src/modules/evaluation/domain/protocol.js';
import type { ExperimentResultInput } from '../../src/modules/evaluation/domain/result.js';
import type { ScenarioDefinition } from '../../src/modules/evaluation/domain/scenario.js';
import {
  LlmError,
  type GenerationInput,
  type LlmProvider,
} from '../../src/modules/llm/llm-provider.js';
import {
  scenarioTaskIds,
  testScenario,
} from '../fixtures/experiment-scenario.js';
import { serverInfoFixture } from '../fixtures/llm.js';
import { experimentProfileV1 } from '../../src/modules/evaluation/scenarios/experiment-profile.v1.js';

class MemoryStore implements ExperimentStore {
  results: ExperimentResultInput[] = [];
  scenarios = new Map<string, string>();
  saveScenario(definition: ScenarioDefinition) {
    const key = `${definition.code}:v${definition.version}`;
    const id =
      this.scenarios.get(key) ??
      `0f000000-0000-4000-8000-${String(this.scenarios.size).padStart(12, '0')}`;
    this.scenarios.set(key, id);
    return Promise.resolve({ id });
  }
  recordedKeys() {
    return Promise.resolve(
      new Set(this.results.map((r) => `${r.scenarioId}:${r.repetition}`)),
    );
  }
  recordResult(input: ExperimentResultInput) {
    this.results.push(input);
    return Promise.resolve(input);
  }
}

function provider(
  respond: (
    input: GenerationInput<unknown>,
  ) => { content: string; data: unknown } | LlmError,
  seen: GenerationInput<unknown>[] = [],
): LlmProvider {
  return {
    healthCheck: () => Promise.resolve({ status: 'ready' }),
    getModelInfo: () => Promise.resolve({ model: 'fixture-model' }),
    getServerInfo: () => Promise.resolve(serverInfoFixture),
    generateRecommendation<T>(input: GenerationInput<T>) {
      seen.push(input);
      const outcome = respond(input);
      if (outcome instanceof LlmError) return Promise.reject(outcome);
      return Promise.resolve({
        data: input.outputSchema.parse(outcome.data),
        rawContent: outcome.content,
        metric: {
          interactionId: 'fixture',
          operation: 'generation' as const,
          model: 'fixture-model',
          createdAt: new Date().toISOString(),
          latencyMs: 42,
          success: true,
          promptTokens: 7,
          completionTokens: 3,
        },
      });
    },
  };
}

function proposal(taskId: string, scheduledAt: string) {
  const data = {
    summary: 'Mover',
    justification: 'Livre.',
    actions: [{ type: 'RESCHEDULE', taskId, scheduledAt, reason: 'Livre.' }],
  };
  return { content: JSON.stringify(data), data };
}

const settings = { model: 'fixture-model', timeoutMs: 1000 };
const plan = {
  experimentCode: 'EXP-001',
  scenarioSetVersion: 'scenario-set-test',
  scenarios: [testScenario()],
  repetitions: 2,
};

void test('seeds are deterministic per scenario and repetition', () => {
  assert.equal(experimentSeed('CEN-01', 1, 1), experimentSeed('CEN-01', 1, 1));
  const seeds = new Set(
    [1, 2, 3, 4, 5].flatMap((r) => [
      experimentSeed('CEN-01', 1, r),
      experimentSeed('CEN-02', 1, r),
    ]),
  );
  assert.equal(seeds.size, 10);
  for (const seed of seeds) assert.ok(seed >= 0 && seed <= 2147483647);
});

void test('valid proposals are recorded with protocol sampling and never applied', async () => {
  const store = new MemoryStore();
  const seen: GenerationInput<unknown>[] = [];
  const runner = new ExperimentRunner(
    store,
    provider(
      () => proposal(scenarioTaskIds.affected, '2026-12-01T23:30:00.000Z'),
      seen,
    ),
    settings,
  );
  const summaries = await runner.run(plan);
  assert.deepEqual(
    summaries.map((s) => [s.repetition, s.recorded, s.errorCode, s.actions]),
    [
      [1, true, null, 1],
      [2, true, null, 1],
    ],
  );
  const [first, second] = store.results;
  assert.ok(first && second);
  assert.equal(first.seed, experimentSeed('TEST-CONFLICT', 1, 1));
  assert.notEqual(first.seed, second.seed);
  assert.deepEqual(seen[0]?.sampling, protocolSampling(first.seed ?? -1));
  assert.equal(first.semanticallyValid, true);
  assert.equal(first.structurallyValid, true);
  assert.equal(first.errorCode, null);
  assert.equal(first.latencyMs, 42);
  assert.deepEqual(first.modelVersion, serverInfoFixture);
  assert.equal(first.parameters.samplingVersion, 'experiment-sampling-v1');
  assert.equal(first.parameters.seed, first.seed);
  assert.match(String(first.parameters.messagesSha256), /^[a-f0-9]{64}$/);
  assert.deepEqual(first.validatedActions, [
    {
      taskId: scenarioTaskIds.affected,
      scheduledAt: '2026-12-01T23:30:00.000Z',
      endsAt: '2026-12-02T00:30:00.000Z',
    },
  ]);
  assert.equal(first.input.affectedTaskId, scenarioTaskIds.affected);
});

void test('validator rejections and LLM failures are recorded, not hidden', async () => {
  const store = new MemoryStore();
  let call = 0;
  const runner = new ExperimentRunner(
    store,
    provider(() =>
      call++ === 0
        ? proposal(scenarioTaskIds.work, '2026-12-01T13:00:00.000Z')
        : new LlmError('LLM_INVALID_RESPONSE', undefined, 'not json'),
    ),
    settings,
  );
  await runner.run(plan);
  const [rejected, broken] = store.results;
  assert.equal(rejected?.errorCode, 'RECOMMENDATION_FIXED_TASK');
  assert.equal(rejected?.structurallyValid, true);
  assert.equal(rejected?.semanticallyValid, false);
  assert.equal(rejected?.validatedActions, null);
  assert.equal(broken?.errorCode, 'LLM_INVALID_RESPONSE');
  assert.equal(broken?.structurallyValid, false);
  assert.equal(broken?.semanticallyValid, null);
  assert.equal(broken?.rawOutput, 'not json');
});

void test('an interrupted run resumes without rewriting recorded executions', async () => {
  const store = new MemoryStore();
  const respond = () =>
    proposal(scenarioTaskIds.affected, '2026-12-01T23:30:00.000Z');
  await new ExperimentRunner(store, provider(respond), settings).run({
    ...plan,
    repetitions: 1,
  });
  const summaries = await new ExperimentRunner(
    store,
    provider(respond),
    settings,
  ).run(plan);
  assert.deepEqual(
    summaries.map((s) => s.recorded),
    [false, true],
  );
  assert.equal(store.results.length, 2);
});

void test('a seed repetition fixes the same seed for every repetition', async () => {
  const store = new MemoryStore();
  await new ExperimentRunner(
    store,
    provider(() =>
      proposal(scenarioTaskIds.affected, '2026-12-01T23:30:00.000Z'),
    ),
    settings,
  ).run({
    ...plan,
    experimentCode: 'EXP-000',
    repetitions: 3,
    seedRepetition: 1,
  });
  assert.deepEqual(
    store.results.map((r) => r.seed),
    Array(3).fill(experimentSeed('TEST-CONFLICT', 1, 1)),
  );
  assert.equal(store.results[0]?.parameters.seedRepetition, 1);
});

void test('invalid plans are refused before any generation', async () => {
  const seen: GenerationInput<unknown>[] = [];
  const runner = new ExperimentRunner(
    new MemoryStore(),
    provider(() => new LlmError('LLM_UNAVAILABLE'), seen),
    settings,
  );
  for (const invalid of [
    { ...plan, experimentCode: 'EXP-1' },
    { ...plan, repetitions: 0 },
    { ...plan, scenarios: [] },
    { ...plan, scenarios: [testScenario(), testScenario()] },
  ])
    await assert.rejects(runner.run(invalid), /INVALID_EXPERIMENT_PLAN/);
  assert.equal(seen.length, 0);
});

void test('prompt v4 sends the fixed experiment profile and records its version', async () => {
  const store = new MemoryStore();
  const seen: GenerationInput<unknown>[] = [];
  await new ExperimentRunner(
    store,
    provider(
      () => proposal(scenarioTaskIds.affected, '2026-12-01T23:30:00.000Z'),
      seen,
    ),
    settings,
  ).run({ ...plan, experimentCode: 'EXP-002', repetitions: 1, prompt: 'v4' });
  const context = JSON.parse(seen[0]?.messages[1]?.content ?? '{}') as {
    hobbies?: string[];
  };
  assert.deepEqual(context.hobbies, [...experimentProfileV1.hobbies]);
  assert.equal(store.results[0]?.promptVersion, 'task-recommendation-v4');
  assert.equal(
    store.results[0]?.parameters.profileVersion,
    'experiment-profile-v1',
  );
});

void test('the default prompt stays v3 without hobbies, as in EXP-001', async () => {
  const store = new MemoryStore();
  const seen: GenerationInput<unknown>[] = [];
  await new ExperimentRunner(
    store,
    provider(
      () => proposal(scenarioTaskIds.affected, '2026-12-01T23:30:00.000Z'),
      seen,
    ),
    settings,
  ).run({ ...plan, repetitions: 1 });
  assert.ok(!(seen[0]?.messages[1]?.content ?? '').includes('hobbies'));
  assert.equal(store.results[0]?.promptVersion, 'task-recommendation-v3');
  assert.equal(store.results[0]?.parameters.profileVersion, undefined);
});
