import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { LlamaProvider } from '../../src/infrastructure/llm/llama-provider.js';
import { LlmError } from '../../src/modules/llm/llm-provider.js';
import { connectivityCheck } from '../../src/modules/llm/prompts/connectivity-check.v1.js';
import { completion, llamaSettings } from '../fixtures/llm.js';

void test('llama HTTP adapter validates wire requests, body deadlines, cancellation and blocked redirects against a local server', async (t) => {
  let mode: 'ok' | 'stall' | 'redirect' = 'ok';
  let calls = 0;
  const server = createServer((request, response) => {
    calls++;
    assert.equal(request.headers.authorization, 'Bearer fixture-secret');
    if (mode === 'redirect') {
      response.writeHead(302, { location: '/unexpected' }).end();
      return;
    }
    response.setHeader('Content-Type', 'application/json');
    if (mode === 'stall') {
      response.write('{');
      return;
    }
    if (request.url === '/health') response.end('{"status":"ok"}');
    else if (request.url === '/v1/models')
      response.end(JSON.stringify({ data: [{ id: llamaSettings.model }] }));
    else {
      request.resume();
      request.on('end', () => response.end(JSON.stringify(completion())));
    }
  });
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const provider = new LlamaProvider(
    {
      ...llamaSettings,
      baseUrl: `http://127.0.0.1:${address.port}`,
      timeoutMs: 200,
    },
    () => undefined,
  );
  await provider.healthCheck();
  await provider.getModelInfo();
  assert.deepEqual(
    (await provider.generateRecommendation(connectivityCheck)).data,
    { status: 'ok' },
  );
  mode = 'stall';
  await assert.rejects(
    provider.healthCheck(),
    (error) => error instanceof LlmError && error.code === 'LLM_TIMEOUT',
  );
  const abort = new AbortController();
  const pending = provider.healthCheck(abort.signal);
  abort.abort();
  await assert.rejects(
    pending,
    (error) => error instanceof LlmError && error.code === 'LLM_CANCELLED',
  );
  mode = 'redirect';
  const before = calls;
  await assert.rejects(
    provider.healthCheck(),
    (error) => error instanceof LlmError && error.code === 'LLM_UNAVAILABLE',
  );
  assert.equal(calls, before + 1);
});
