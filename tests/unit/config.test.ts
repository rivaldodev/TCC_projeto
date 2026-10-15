import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigurationError, readConfig } from '../../src/shared/config.js';
import { environment } from '../fixtures/config.js';

void test('configuration accepts external infrastructure and leaves LLM unconfigured', () => {
  const config = readConfig(environment);
  assert.equal(config.PORT, 3000);
  assert.equal(config.HOST, '127.0.0.1');
  assert.equal(config.LLM_BASE_URL, '');
  assert.equal(config.LLM_MODEL, '');
});

for (const [field, value] of [
  ['DATABASE_URL', ''],
  ['DATABASE_SCHEMA', 'public; DROP SCHEMA public'],
  ['DATABASE_URL', 'https://test:secret@database.example/db'],
  ['REDIS_URL', 'redis://:secret@localhost/not-a-db'],
  ['RABBITMQ_URL', 'https://test:secret@localhost:15672'],
  ['RABBITMQ_ENABLED', 'yes'],
  ['RABBITMQ_PREFIX', '../unsafe'],
  ['RABBITMQ_TIMEOUT_MS', '0'],
  ['RABBITMQ_MAX_ATTEMPTS', '11'],
  ['RABBITMQ_RETRY_DELAY_MS', '0'],
  ['RABBITMQ_RECONNECT_MS', '0'],
  ['RABBITMQ_SHUTDOWN_MS', '0'],
  ['PORT', '0'],
  ['PORT', '65536'],
  ['HEALTH_TIMEOUT_MS', '0'],
  ['HEALTH_CACHE_TTL_MS', '-1'],
  ['LOG_LEVEL', 'anything'],
  ['LLM_BASE_URL', 'file:///model'],
  ['LLM_BASE_URL', 'invalid-url'],
  ['LLM_BASE_URL', 'https://user:secret@example.com'],
  ['LLM_BASE_URL', 'https://example.com?key=secret'],
  ['LLM_MAX_TOKENS', '0'],
  ['LLM_MAX_RESPONSE_BYTES', '0'],
  ['LLM_TEMPERATURE', 'NaN'],
]) {
  void test(`rejects invalid ${field} without disclosing values`, () => {
    assert.ok(field);
    assert.throws(
      () => readConfig({ ...environment, [field]: value }),
      (error: unknown) => {
        assert.ok(error instanceof ConfigurationError);
        assert.deepEqual(error.fields, [field]);
        assert.ok(!error.message.includes('secret'));
        assert.ok(!error.message.includes('placeholder'));
        return true;
      },
    );
  });
}

void test('reports all missing required connection keys', () => {
  assert.throws(
    () => readConfig({}),
    (error: unknown) => {
      assert.ok(error instanceof ConfigurationError);
      assert.deepEqual(error.fields, [
        'DATABASE_URL',
        'REDIS_URL',
        'RABBITMQ_URL',
      ]);
      return true;
    },
  );
});

void test('accepts TLS service schemes', () => {
  const config = readConfig({
    ...environment,
    REDIS_URL: 'rediss://localhost/0',
    RABBITMQ_URL: 'amqps://localhost/%2F',
  });
  assert.ok(config.REDIS_URL.startsWith('rediss:'));
  assert.ok(config.RABBITMQ_URL.startsWith('amqps:'));
});
