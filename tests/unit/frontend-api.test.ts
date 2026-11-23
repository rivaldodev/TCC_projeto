import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { Api, removed } from '../../web/src/api.js';

void test('API rejects invalid external data and never sends credentials outside the same-origin API', async (t) => {
  t.mock.method(globalThis, 'fetch', (url: string, options: RequestInit) => {
    assert.equal(url, '/api/me');
    assert.equal(
      new Headers(options.headers).get('authorization'),
      'Bearer fixture-token',
    );
    assert.equal(options.cache, 'no-store');
    return Promise.resolve(Response.json({ name: 42 }));
  });
  await assert.rejects(
    new Api('fixture-token', () => undefined).request(
      '/me',
      z.object({ name: z.string() }),
    ),
    /inválida/,
  );
});

void test('API clears session on unauthorized responses and accepts empty deletion responses', async (t) => {
  let cleared = false;
  let calls = 0;
  t.mock.method(globalThis, 'fetch', () =>
    Promise.resolve(
      ++calls === 1
        ? Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })
        : new Response(null, { status: 204 }),
    ),
  );
  const api = new Api('fixture-token', () => {
    cleared = true;
  });
  await assert.rejects(
    api.request('/me', z.object({ name: z.string() })),
    /Sessão inválida/,
  );
  assert.equal(cleared, true);
  assert.equal(
    await api.request('/categories/fixture', removed, 'DELETE'),
    undefined,
  );
});

void test('failed mutations communicate uncertainty instead of inviting duplicate submissions', async (t) => {
  t.mock.method(globalThis, 'fetch', () =>
    Promise.reject(new Error('network failure')),
  );
  await assert.rejects(
    new Api('fixture-token', () => undefined).request(
      '/tasks',
      z.unknown(),
      'POST',
      {},
    ),
    /Atualize a lista antes de tentar novamente/,
  );
});
