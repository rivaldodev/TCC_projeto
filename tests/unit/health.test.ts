import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createHealthService,
  runProbe,
} from '../../src/infrastructure/health/service.js';
import type { HealthProbe } from '../../src/infrastructure/health/types.js';

const up: HealthProbe = () => Promise.resolve();

void test('deadline aborts a stalled probe and returns a safe failure', async () => {
  let aborted = false;
  const result = await runProbe(
    (signal) =>
      new Promise<void>(() => {
        signal.addEventListener('abort', () => {
          aborted = true;
        });
      }),
    20,
  );
  assert.equal(result.status, 'down');
  assert.equal(result.error, 'TIMEOUT');
  assert.equal(aborted, true);
});

void test('thrown credentials are never included in health reports', async () => {
  const result = await runProbe(() => {
    throw new Error('amqp://user:secret@host');
  }, 100);
  assert.equal(result.error, 'UNAVAILABLE');
  assert.ok(!JSON.stringify(result).includes('secret'));
});

void test('concurrent readiness requests share one round of checks', async () => {
  let calls = 0;
  let release: (() => void) | undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const check: HealthProbe = () => {
    calls++;
    return pending;
  };
  const health = createHealthService(
    { postgres: check, redis: check, rabbitmq: check },
    500,
    0,
  );
  const first = health.check();
  const second = health.check();
  assert.equal(first, second);
  await Promise.resolve();
  assert.equal(calls, 3);
  assert.ok(release);
  release();
  assert.equal((await first).status, 'ready');
  await health.check();
  assert.equal(calls, 6);
});

void test('short cache prevents repeated connections for health polling', async () => {
  let calls = 0;
  const check: HealthProbe = () => {
    calls++;
    return Promise.resolve();
  };
  const health = createHealthService(
    { postgres: check, redis: check, rabbitmq: check },
    500,
    1000,
  );
  const first = await health.check();
  assert.equal(await health.check(), first);
  assert.equal(calls, 3);
});

void test('an unavailable service recovers on a subsequent uncached check', async () => {
  let failing = true;
  const health = createHealthService(
    {
      postgres: up,
      redis: up,
      rabbitmq: () =>
        failing ? Promise.reject(new Error('offline')) : Promise.resolve(),
    },
    100,
    0,
  );
  assert.equal((await health.check()).status, 'not_ready');
  failing = false;
  assert.equal((await health.check()).status, 'ready');
});
