import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LlamaProvider } from '../../src/infrastructure/llm/llama-provider.js';
import { LlmError } from '../../src/modules/llm/llm-provider.js';
import { taskRecommendationInputV2 } from '../../src/modules/llm/prompts/task-recommendation.v2.js';
import { completion, llamaSettings } from '../fixtures/llm.js';

const context = {
  version: 1 as const,
  timezone: 'UTC',
  horizon: { from: '2026-11-01T00:00:00Z', to: '2026-11-02T00:00:00Z' },
  affectedTaskId: '00000000-0000-4000-8000-000000000001',
  tasks: [],
  preferences: [],
  additionalContext: '',
  unavailable: [],
};

void test('v2 decoding omits unsupported grammar constraints while preserving strict output validation', async (t) => {
  const input = taskRecommendationInputV2(context);
  assert.ok(
    'decodingSchema' in input,
    'v2 must select an explicit compatible decoding schema',
  );
  let response = {
    summary: 'Sem alternativa',
    justification: 'Dados insuficientes',
    actions: [] as unknown[],
  };
  t.mock.method(globalThis, 'fetch', (_url: string, options: RequestInit) => {
    assert.equal(typeof options.body, 'string');
    const body = JSON.parse(options.body as string) as {
      response_format: { json_schema: { schema: unknown } };
    };
    const wire = JSON.stringify(body.response_format.json_schema.schema);
    assert.ok(!wire.includes('"pattern"'));
    assert.ok(!wire.includes('"maxLength"'));
    assert.ok(wire.includes('"maxItems":10'));
    assert.ok(wire.includes('"minLength":1'));
    assert.ok(wire.includes('"format":"uuid"'));
    return Promise.resolve(Response.json(completion(JSON.stringify(response))));
  });
  const provider = new LlamaProvider(llamaSettings, () => undefined);
  const result = await provider.generateRecommendation(input);
  assert.equal(
    result.metric.decodingSchemaVersion,
    'recommendation-decoding-v1',
  );
  for (const invalid of [
    { ...response, summary: 'x'.repeat(1001) },
    {
      ...response,
      actions: [
        {
          type: 'RESCHEDULE',
          taskId: 'invented',
          scheduledAt: '2026-11-01T12:00:00Z',
          reason: 'Fixture',
        },
      ],
    },
    {
      ...response,
      actions: [
        {
          type: 'RESCHEDULE',
          taskId: context.affectedTaskId,
          scheduledAt: 'tomorrow',
          reason: 'Fixture',
        },
      ],
    },
  ]) {
    response = invalid;
    await assert.rejects(
      provider.generateRecommendation(input),
      (error) =>
        error instanceof LlmError && error.code === 'LLM_INVALID_RESPONSE',
    );
  }
});
