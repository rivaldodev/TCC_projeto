import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  blindSheet,
  parseScores,
} from '../../src/modules/evaluation/domain/evaluation.js';

const ids = Array.from(
  { length: 12 },
  (_, index) => `0d000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
);

void test('the blind sheet is stable, hides execution order and binds a hash', () => {
  const first = blindSheet(ids.map((id) => ({ id })));
  const reordered = blindSheet([...ids].reverse().map((id) => ({ id })));
  assert.deepEqual(
    first.entries.map((entry) => [entry.ref, entry.result.id]),
    reordered.entries.map((entry) => [entry.ref, entry.result.id]),
  );
  assert.equal(first.sheetHash, reordered.sheetHash);
  assert.match(first.sheetHash, /^[a-f0-9]{8}$/);
  assert.deepEqual(first.entries.map((entry) => entry.ref).slice(0, 3), [
    'A01',
    'A02',
    'A03',
  ]);
  assert.notDeepEqual(
    first.entries.map((entry) => entry.result.id),
    ids,
  );
  const smaller = blindSheet(ids.slice(1).map((id) => ({ id })));
  assert.notEqual(smaller.sheetHash, first.sheetHash);
});

void test('scores are parsed per reference and malformed input is refused', () => {
  assert.deepEqual(
    [...parseScores('A01=212, A02=000')],
    [
      ['A01', { adequacy: 2, coherence: 1, utility: 2 }],
      ['A02', { adequacy: 0, coherence: 0, utility: 0 }],
    ],
  );
  for (const invalid of ['A01=312', 'A01=21', 'B01=111', 'A01=111,A01=222', ''])
    assert.throws(() => parseScores(invalid), /INVALID_SCORES/);
});
