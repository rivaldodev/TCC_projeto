import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig } from '../../src/shared/config.js';
import { environment } from '../fixtures/config.js';
void test('recommendation limits reject unsafe values and supply bounded defaults', () => {
  const config = readConfig(environment);
  assert.equal(Reflect.get(config, 'RECOMMENDATION_RATE_LIMIT'), 3);
  for (const [key, value] of [
    ['RECOMMENDATION_RATE_LIMIT', '0'],
    ['RECOMMENDATION_RATE_WINDOW_SECONDS', '0'],
    ['RECOMMENDATION_POLL_MS', '0'],
    ['RECOMMENDATION_MAX_ATTEMPTS', '11'],
    ['RECOMMENDATION_RATE_PREFIX', 'unsafe key'],
  ])
    assert.throws(() => readConfig({ ...environment, [key!]: value! }));
});
