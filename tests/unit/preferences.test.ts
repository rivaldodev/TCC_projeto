import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preferenceSchema } from '../../src/modules/preferences/presentation/schemas.js';

void test('window preferences produce structured local times and normalized weekdays', () => {
  const value = preferenceSchema.parse({
    type: 'PREFERRED_WINDOW',
    daysOfWeek: [5, 1],
    startMinute: 480,
    endMinute: 600,
  });
  assert.deepEqual(value.daysOfWeek, [1, 5]);
  assert.equal(value.minimumGapMinutes, null);
  assert.equal(value.categoryId, null);
});
for (const [name, value] of [
  [
    'duplicate weekdays',
    { type: 'AVOID_WINDOW', daysOfWeek: [1, 1], startMinute: 0, endMinute: 60 },
  ],
  [
    'invalid weekday',
    { type: 'AVOID_WINDOW', daysOfWeek: [7], startMinute: 0, endMinute: 60 },
  ],
  [
    'empty weekdays',
    { type: 'AVOID_WINDOW', daysOfWeek: [], startMinute: 0, endMinute: 60 },
  ],
  [
    'overnight window',
    { type: 'AVOID_WINDOW', daysOfWeek: [1], startMinute: 1380, endMinute: 60 },
  ],
  ['negative gap', { type: 'MINIMUM_GAP', minimumGapMinutes: -1 }],
  ['priority without category', { type: 'PRIORITY_CATEGORY' }],
  ['blank constraint', { type: 'ADDITIONAL_CONSTRAINT', constraintText: ' ' }],
  [
    'fields from another type',
    { type: 'KEEP_ORIGINAL_TIME', minimumGapMinutes: 10 },
  ],
  ['owner injection', { type: 'KEEP_ORIGINAL_TIME', userId: 'other-user' }],
] as const) {
  void test(`preference schema rejects ${name}`, () =>
    assert.equal(preferenceSchema.safeParse(value).success, false));
}
void test('non-window preferences have no leftover window columns', () => {
  const value = preferenceSchema.parse({
    type: 'MINIMUM_GAP',
    minimumGapMinutes: 15,
    enabled: false,
  });
  assert.deepEqual(value.daysOfWeek, []);
  assert.equal(value.startMinute, null);
  assert.equal(value.endMinute, null);
  assert.equal(value.enabled, false);
});
