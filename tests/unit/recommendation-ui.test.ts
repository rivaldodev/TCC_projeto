import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildRecommendationRequest,
  recommendationRequestSchema,
} from '../../web/src/recommendation-api.js';
import { Api } from '../../web/src/api.js';
import { z } from 'zod';

const taskId = '10000000-0000-4000-8000-000000000001';
const key = '10000000-0000-4000-8000-000000000002';

void test('recommendation form converts structured periods in the user timezone', () => {
  assert.deepEqual(
    buildRecommendationRequest(taskId, key, 'America/Fortaleza', {
      from: '2026-11-01T08:00',
      to: '2026-11-02T08:00',
      additionalContext: '  Reunião extra  ',
      unavailable: [{ from: '2026-11-01T14:00', to: '2026-11-01T16:00' }],
    }),
    {
      taskId,
      idempotencyKey: key,
      from: '2026-11-01T11:00:00.000Z',
      to: '2026-11-02T11:00:00.000Z',
      additionalContext: 'Reunião extra',
      unavailable: [
        { from: '2026-11-01T17:00:00.000Z', to: '2026-11-01T19:00:00.000Z' },
      ],
    },
  );
});

void test('recommendation form refuses invalid horizon and unavailable periods', () => {
  const form = {
    from: '2026-11-01T08:00',
    to: '2026-11-02T08:00',
    additionalContext: '',
    unavailable: [] as { from: string; to: string }[],
  };
  for (const invalid of [
    { ...form, from: '' },
    { ...form, to: form.from },
    { ...form, to: '2026-11-16T08:00' },
    { ...form, unavailable: [{ from: '', to: '' }] },
    { ...form, unavailable: [{ from: form.to, to: form.from }] },
    { ...form, unavailable: [{ from: '2026-10-31T08:00', to: form.to }] },
  ]) {
    assert.throws(() =>
      buildRecommendationRequest(taskId, key, 'UTC', invalid),
    );
  }
});

void test('recommendation response validation refuses malformed action data', () => {
  const response = {
    id: taskId,
    status: 'COMPLETED',
    errorCode: null,
    recommendation: {
      id: key,
      summary: 'Mover tarefa',
      justification: 'Evitar indisponibilidade',
      decision: null,
      actions: [
        {
          taskId,
          title: 'Estudar',
          from: null,
          to: '2026-11-01T14:00:00Z',
          reason: 'Horário livre',
          expectedVersion: 1,
          durationMinutes: 60,
          priority: 'HIGH',
          deadline: null,
        },
      ],
    },
  };
  assert.equal(recommendationRequestSchema.safeParse(response).success, true);
  response.recommendation.actions[0]!.expectedVersion = 0;
  assert.equal(recommendationRequestSchema.safeParse(response).success, false);
});

void test('recommendation rate limit explains the server retry interval', async (t) => {
  t.mock.method(globalThis, 'fetch', () =>
    Promise.resolve(
      Response.json(
        { error: 'RATE_LIMITED' },
        { status: 429, headers: { 'Retry-After': '45' } },
      ),
    ),
  );
  await assert.rejects(
    new Api('fixture-token', () => undefined).request(
      '/recommendation-requests',
      z.unknown(),
      'POST',
      {},
    ),
    /45 segundos/,
  );
});
