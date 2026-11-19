import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LlamaProvider } from '../../src/infrastructure/llm/llama-provider.js';
import { serverInfo } from '../../src/infrastructure/llm/server-info.js';
import { LlmError } from '../../src/modules/llm/llm-provider.js';
import { connectivityCheck } from '../../src/modules/llm/prompts/connectivity-check.v1.js';
import { completion, llamaSettings } from '../fixtures/llm.js';

const provider = () => new LlamaProvider(llamaSettings, () => undefined);

void test('successful generation returns the raw message content with the parsed data', async (t) => {
  t.mock.method(globalThis, 'fetch', () =>
    Promise.resolve(Response.json(completion('{ "status" : "ok" }'))),
  );
  const result = await provider().generateRecommendation(connectivityCheck);
  assert.deepEqual(result.data, { status: 'ok' });
  assert.equal(result.rawContent, '{ "status" : "ok" }');
});

for (const [name, body, code, raw] of [
  ['invalid JSON', completion('not JSON'), 'LLM_INVALID_RESPONSE', 'not JSON'],
  [
    'schema mismatch',
    completion('{"status":"bad"}'),
    'LLM_INVALID_RESPONSE',
    '{"status":"bad"}',
  ],
  [
    'truncation',
    {
      ...completion(),
      choices: [
        {
          finish_reason: 'length',
          message: { role: 'assistant', content: '{"sta' },
        },
      ],
    },
    'LLM_TRUNCATED',
    '{"sta',
  ],
  [
    'model mismatch',
    { ...completion('{"status":"ok"}'), model: 'other-model' },
    'LLM_MODEL_MISMATCH',
    '{"status":"ok"}',
  ],
] as const) {
  void test(`${name} keeps the raw content on the error for the history`, async (t) => {
    t.mock.method(globalThis, 'fetch', () =>
      Promise.resolve(Response.json(body)),
    );
    await assert.rejects(
      provider().generateRecommendation(connectivityCheck),
      (error) =>
        error instanceof LlmError &&
        error.code === code &&
        error.rawContent === raw,
    );
  });
}

void test('transport and envelope failures carry no raw content', async (t) => {
  t.mock.method(globalThis, 'fetch', () => Promise.resolve(Response.json({})));
  await assert.rejects(
    provider().generateRecommendation(connectivityCheck),
    (error) =>
      error instanceof LlmError &&
      error.code === 'LLM_INVALID_RESPONSE' &&
      error.rawContent === undefined,
  );
});

void test('server info reads build, weights file, snapshot revision and scalar sampling defaults', async (t) => {
  const revision = '1ca99aae748b4b01f609fa51eb23682ee5f00b85';
  t.mock.method(globalThis, 'fetch', (url: string) => {
    assert.equal(url, 'http://127.0.0.1:1234/props');
    return Promise.resolve(
      Response.json({
        build_info: 'b10068-571d0d540',
        model_path: `/models/models--org--repo/snapshots/${revision}/model-Q4_0.gguf`,
        chat_template: 'ignored',
        default_generation_settings: {
          n_ctx: 16384,
          params: {
            temperature: 0.8,
            top_k: 40,
            seed: -1,
            samplers: ['top_k'],
            grammar: '',
          },
        },
      }),
    );
  });
  assert.deepEqual(await provider().getServerInfo(), {
    buildInfo: 'b10068-571d0d540',
    modelPath: `/models/models--org--repo/snapshots/${revision}/model-Q4_0.gguf`,
    modelFile: 'model-Q4_0.gguf',
    snapshotRevision: revision,
    contextSize: 16384,
    defaultSampling: { temperature: 0.8, top_k: 40, seed: -1 },
  });
});

void test('server info tolerates missing fields without inventing values', () => {
  assert.deepEqual(serverInfo({}), {
    buildInfo: null,
    modelPath: null,
    modelFile: null,
    snapshotRevision: null,
    contextSize: null,
    defaultSampling: {},
  });
});
