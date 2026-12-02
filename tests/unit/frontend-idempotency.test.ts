import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newIdempotencyKey } from '../../web/src/idempotency.js';

const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

void test('uses randomUUID when the browser offers it', () => {
  const key = newIdempotencyKey({
    randomUUID: () => '11111111-1111-4111-8111-111111111111',
    getRandomValues: () => {
      throw new Error('should not be called');
    },
  });
  assert.equal(key, '11111111-1111-4111-8111-111111111111');
});

void test('builds a v4 UUID from getRandomValues outside a secure context', () => {
  const insecure = {
    getRandomValues: <T extends ArrayBufferView | null>(array: T): T => {
      if (array instanceof Uint8Array) array.fill(0xff);
      return array;
    },
  };
  assert.equal(
    newIdempotencyKey(insecure),
    'ffffffff-ffff-4fff-bfff-ffffffffffff',
  );
});

void test('fallback keys are valid and distinct', () => {
  const source = {
    getRandomValues: crypto.getRandomValues.bind(crypto),
  };
  const first = newIdempotencyKey(source);
  const second = newIdempotencyKey(source);
  assert.match(first, uuidV4);
  assert.match(second, uuidV4);
  assert.notEqual(first, second);
});
