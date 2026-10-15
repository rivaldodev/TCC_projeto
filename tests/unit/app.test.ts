import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Writable } from 'node:stream';
import { buildApp } from '../../src/server/app.js';
import {
  dependencyNames,
  type HealthProbe,
} from '../../src/infrastructure/health/types.js';
import { testConfig } from '../fixtures/config.js';

const up: HealthProbe = () => Promise.resolve();
const down: HealthProbe = () =>
  Promise.reject(new Error('connection rejected: password=secret'));

void test('liveness does not connect to dependencies', async (t) => {
  let calls = 0;
  const probe: HealthProbe = () => {
    calls++;
    return Promise.reject(new Error('offline'));
  };
  const app = buildApp(testConfig, {
    postgres: probe,
    redis: probe,
    rabbitmq: probe,
  });
  t.after(() => app.close());
  const response = await app.inject('/health/live');
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: 'alive' });
  assert.equal(calls, 0);
});

void test('ready responds 200 when all dependencies are available', async (t) => {
  const app = buildApp(testConfig, { postgres: up, redis: up, rabbitmq: up });
  t.after(() => app.close());
  const response = await app.inject('/health/ready');
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.ok(response.body.includes('"status":"ready"'));
});

for (const dependency of dependencyNames) {
  void test(`ready responds 503 when ${dependency} fails`, async (t) => {
    const app = buildApp(testConfig, {
      postgres: up,
      redis: up,
      rabbitmq: up,
      [dependency]: down,
    });
    t.after(() => app.close());
    const response = await app.inject('/health/ready');
    assert.equal(response.statusCode, 503);
    assert.ok(response.body.includes('UNAVAILABLE'));
    assert.ok(!response.body.includes('secret'));
  });
}

void test('logs omit raw URLs, authorization headers, cookies and driver error messages', async (t) => {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  const app = buildApp(
    testConfig,
    { postgres: up, redis: up, rabbitmq: down },
    { level: 'info', stream },
  );
  t.after(() => app.close());
  await app.inject({
    url: '/health/ready?token=secret',
    headers: { authorization: 'Bearer secret', cookie: 'session=secret' },
  });
  const missing = await app.inject('/secret?token=secret');
  assert.equal(missing.statusCode, 404);
  assert.deepEqual(missing.json(), { error: 'NOT_FOUND' });
  assert.ok(lines.join('').includes('requestId'));
  assert.ok(lines.join('').includes('infrastructure_unavailable'));
  assert.ok(!lines.join('').includes('secret'));
});
