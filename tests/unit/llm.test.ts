import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LlamaProvider } from '../../src/infrastructure/llm/llama-provider.js';
import {
  LlmError,
  type LlmMetric,
} from '../../src/modules/llm/llm-provider.js';
import { connectivityCheck } from '../../src/modules/llm/prompts/connectivity-check.v1.js';
import { completion, llamaSettings } from '../fixtures/llm.js';

void test('provider sends a schema-constrained non-streaming request and records only safe metadata', async (t) => {
  t.mock.method(globalThis, 'fetch', (url: string, options: RequestInit) => {
    assert.equal(url, 'http://127.0.0.1:1234/v1/chat/completions');
    assert.equal(
      new Headers(options.headers).get('Authorization'),
      'Bearer fixture-secret',
    );
    assert.equal(options.redirect, 'error');
    assert.equal(typeof options.body, 'string');
    if (typeof options.body !== 'string') throw new Error('Expected JSON body');
    const body: unknown = JSON.parse(options.body);
    assert.ok(body && typeof body === 'object' && 'response_format' in body);
    assert.ok('stream' in body && body.stream === false);
    return Promise.resolve(Response.json(completion()));
  });
  const metrics: LlmMetric[] = [];
  const provider = new LlamaProvider(llamaSettings, (metric) =>
    metrics.push(metric),
  );
  const result = await provider.generateRecommendation(connectivityCheck);
  assert.deepEqual(result.data, { status: 'ok' });
  assert.equal(result.metric.promptTokens, 10);
  assert.equal(result.metric.completionTokens, 5);
  assert.equal(result.metric.promptVersion, 'connectivity-check-v1');
  assert.equal(metrics.length, 1);
  assert.equal(metrics[0]?.success, true);
  assert.ok(!JSON.stringify(metrics).includes('fixture-secret'));
  assert.ok(
    !JSON.stringify(metrics).includes(
      connectivityCheck.messages[0]?.content ?? 'missing',
    ),
  );
});

void test('explicit sampling is sent only when requested and recorded in the metric', async (t) => {
  const bodies: Record<string, unknown>[] = [];
  t.mock.method(globalThis, 'fetch', (_url: string, options: RequestInit) => {
    if (typeof options.body !== 'string') throw new Error('Expected JSON body');
    bodies.push(JSON.parse(options.body) as Record<string, unknown>);
    return Promise.resolve(Response.json(completion()));
  });
  const provider = new LlamaProvider(llamaSettings, () => undefined);
  const plain = await provider.generateRecommendation(connectivityCheck);
  const sampling = {
    temperature: 0.2,
    topK: 64,
    topP: 0.95,
    minP: 0.05,
    maxTokens: 512,
    seed: 1234,
  };
  const seeded = await provider.generateRecommendation({
    ...connectivityCheck,
    sampling,
  });
  assert.equal(plain.metric.seed, undefined);
  assert.equal(bodies[0]?.max_tokens, llamaSettings.maxTokens);
  for (const key of ['top_k', 'top_p', 'min_p', 'seed'])
    assert.ok(!(key in (bodies[0] ?? {})), key);
  assert.equal(bodies[1]?.temperature, 0.2);
  assert.equal(bodies[1]?.max_tokens, 512);
  assert.equal(bodies[1]?.top_k, 64);
  assert.equal(bodies[1]?.top_p, 0.95);
  assert.equal(bodies[1]?.min_p, 0.05);
  assert.equal(bodies[1]?.seed, 1234);
  assert.equal(seeded.metric.seed, 1234);
  assert.equal(seeded.metric.maxTokens, 512);
  await assert.rejects(
    provider.generateRecommendation({
      ...connectivityCheck,
      sampling: { ...sampling, seed: -1 },
    }),
    { code: 'LLM_INVALID_INPUT' },
  );
  assert.equal(bodies.length, 2);
});

for (const [name, value, code] of [
  ['invalid envelope', {}, 'LLM_INVALID_RESPONSE'],
  ['invalid JSON content', completion('not JSON'), 'LLM_INVALID_RESPONSE'],
  [
    'extra output fields',
    completion('{"status":"ok","command":"execute"}'),
    'LLM_INVALID_RESPONSE',
  ],
  ['schema mismatch', completion('{"status":"bad"}'), 'LLM_INVALID_RESPONSE'],
  [
    'model mismatch',
    { ...completion(), model: 'other-model' },
    'LLM_MODEL_MISMATCH',
  ],
  [
    'truncation',
    {
      ...completion(),
      choices: [
        {
          finish_reason: 'length',
          message: { role: 'assistant', content: '{"status":"ok"}' },
        },
      ],
    },
    'LLM_TRUNCATED',
  ],
  [
    'tool calls',
    {
      ...completion(),
      choices: [
        {
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: '{"status":"ok"}',
            tool_calls: [{}],
          },
        },
      ],
    },
    'LLM_INVALID_RESPONSE',
  ],
] as const) {
  void test(`provider rejects ${name} before returning domain data`, async (t) => {
    t.mock.method(globalThis, 'fetch', () =>
      Promise.resolve(Response.json(value)),
    );
    const metrics: LlmMetric[] = [];
    const provider = new LlamaProvider(llamaSettings, (metric) =>
      metrics.push(metric),
    );
    await assert.rejects(
      provider.generateRecommendation(connectivityCheck),
      (error) => error instanceof LlmError && error.code === code,
    );
    assert.equal(metrics[0]?.success, false);
    assert.equal(metrics[0]?.error, code);
  });
}

void test('HTTP failures hide error body, URL and credentials without retrying', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', () => {
    calls++;
    return Promise.resolve(
      new Response('password=secret private prompt', { status: 503 }),
    );
  });
  const metrics: LlmMetric[] = [];
  await assert.rejects(
    new LlamaProvider(llamaSettings, (metric) =>
      metrics.push(metric),
    ).healthCheck(),
    (error) =>
      error instanceof LlmError &&
      error.code === 'LLM_HTTP_ERROR' &&
      error.httpStatus === 503 &&
      !error.message.includes('secret'),
  );
  assert.equal(calls, 1);
  assert.equal(metrics[0]?.httpStatus, 503);
  assert.ok(!JSON.stringify(metrics).includes('private prompt'));
});

void test('unconfigured provider fails without a network request', async (t) => {
  const mocked = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('Must not fetch');
  });
  await assert.rejects(
    new LlamaProvider(
      { ...llamaSettings, baseUrl: '' },
      () => undefined,
    ).healthCheck(),
    (error) => error instanceof LlmError && error.code === 'LLM_NOT_CONFIGURED',
  );
  assert.equal(mocked.mock.callCount(), 0);
});

void test('invalid input is rejected before sending a request', async (t) => {
  const mocked = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('Must not fetch');
  });
  await assert.rejects(
    new LlamaProvider(llamaSettings, () => undefined).generateRecommendation({
      ...connectivityCheck,
      promptVersion: '',
    }),
    (error) => error instanceof LlmError && error.code === 'LLM_INVALID_INPUT',
  );
  assert.equal(mocked.mock.callCount(), 0);
});

void test('pre-cancelled calls fail without fetching', async (t) => {
  const mocked = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('Must not fetch');
  });
  await assert.rejects(
    new LlamaProvider(llamaSettings, () => undefined).healthCheck(
      AbortSignal.abort(),
    ),
    (error) => error instanceof LlmError && error.code === 'LLM_CANCELLED',
  );
  assert.equal(mocked.mock.callCount(), 0);
});

void test('health and model list are validated and preserve configured reverse-proxy prefix', async (t) => {
  const paths: string[] = [];
  t.mock.method(globalThis, 'fetch', (url: string) => {
    paths.push(url);
    return Promise.resolve(
      Response.json(
        url.endsWith('/health')
          ? { status: 'ok' }
          : { data: [{ id: llamaSettings.model }] },
      ),
    );
  });
  const provider = new LlamaProvider(
    { ...llamaSettings, baseUrl: 'http://127.0.0.1:1234/llama/v1/' },
    () => undefined,
  );
  assert.deepEqual(await provider.healthCheck(), { status: 'ready' });
  assert.deepEqual(await provider.getModelInfo(), {
    model: llamaSettings.model,
  });
  assert.deepEqual(paths, [
    'http://127.0.0.1:1234/llama/health',
    'http://127.0.0.1:1234/llama/v1/models',
  ]);
});

void test('oversized HTTP responses are rejected', async (t) => {
  t.mock.method(globalThis, 'fetch', () =>
    Promise.resolve(Response.json({ data: 'x'.repeat(5000) })),
  );
  await assert.rejects(
    new LlamaProvider(llamaSettings, () => undefined).healthCheck(),
    (error) =>
      error instanceof LlmError && error.code === 'LLM_INVALID_RESPONSE',
  );
});

void test('HTML responses are rejected rather than parsed as a model result', async (t) => {
  t.mock.method(globalThis, 'fetch', () =>
    Promise.resolve(
      new Response('<html>upstream error</html>', {
        headers: { 'content-type': 'text/html' },
      }),
    ),
  );
  await assert.rejects(
    new LlamaProvider(llamaSettings, () => undefined).healthCheck(),
    (error) =>
      error instanceof LlmError && error.code === 'LLM_INVALID_RESPONSE',
  );
});
