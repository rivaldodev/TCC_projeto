import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayBoundary, localInput, toInstant } from '../../web/src/time.js';

void test('converts local input using the user timezone rather than the machine timezone', () => {
  assert.equal(
    toInstant('2026-10-14T09:30', 'America/Fortaleza'),
    '2026-10-14T12:30:00.000Z',
  );
  assert.equal(
    localInput('2026-10-14T12:30:45.123Z', 'America/Fortaleza'),
    '2026-10-14T09:30',
  );
  assert.equal(toInstant('', 'America/Fortaleza'), null);
});

void test('preserves seconds when an existing instant is not edited', () => {
  const original = '2026-10-14T12:30:45.123Z';
  assert.equal(
    toInstant('2026-10-14T09:30', 'America/Fortaleza', original),
    original,
  );
});

void test('rejects ambiguous or nonexistent daylight-saving local times', () => {
  assert.throws(
    () => toInstant('2026-11-01T01:30', 'America/New_York'),
    /ambíguo/,
  );
  assert.throws(
    () => toInstant('2026-03-08T02:30', 'America/New_York'),
    /inválido/,
  );
});

void test('date filter boundaries include a complete local day across daylight saving', () => {
  assert.equal(
    dayBoundary('2026-03-08', 'America/New_York'),
    '2026-03-08T05:00:00.000Z',
  );
  assert.equal(
    dayBoundary('2026-03-08', 'America/New_York', true),
    '2026-03-09T04:00:00.000Z',
  );
});
