import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  requestInputSchema,
  decisionInputSchema,
} from '../../src/modules/recommendations/domain/request.js';

const valid = {
  taskId: '00000000-0000-4000-8000-000000000001',
  from: '2026-11-01T00:00:00Z',
  to: '2026-11-02T00:00:00Z',
  unavailable: [{ from: '2026-11-01T09:00:00Z', to: '2026-11-01T10:00:00Z' }],
  additionalContext: '',
  idempotencyKey: 'fixture-key',
};
void test('request input rejects unbounded horizons, unverifiable fields and invalid structured intervals', () => {
  assert.equal(requestInputSchema.safeParse(valid).success, true);
  for (const fields of [
    { to: valid.from },
    { to: '2026-11-16T00:00:00Z' },
    { agendaComplete: true },
    { unavailable: [{ from: valid.from, to: valid.from }] },
    { unavailable: [{ from: '2026-10-01T00:00:00Z', to: valid.to }] },
    { from: '2026-11-01T00:00:00' },
    { idempotencyKey: '' },
  ])
    assert.equal(
      requestInputSchema.safeParse({ ...valid, ...fields }).success,
      false,
    );
});
void test('acceptance requires explicit true and rejection requires false', () => {
  assert.equal(
    decisionInputSchema.safeParse({ decision: 'ACCEPTED', confirmed: true })
      .success,
    true,
  );
  assert.equal(
    decisionInputSchema.safeParse({ decision: 'REJECTED', confirmed: false })
      .success,
    true,
  );
  for (const input of [
    { decision: 'ACCEPTED' },
    { decision: 'ACCEPTED', confirmed: false },
    { decision: 'REJECTED', confirmed: true },
    { decision: 'ACCEPTED', confirmed: true, actions: [] },
  ])
    assert.equal(decisionInputSchema.safeParse(input).success, false);
});
