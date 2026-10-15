import assert from 'node:assert/strict';
import { test } from 'node:test';
import type {
  ContextTask,
  RecommendationContext,
} from '../../src/modules/recommendations/domain/context.js';
import type { PreferenceFields } from '../../src/modules/preferences/domain/preference.js';
import {
  validateRecommendation,
  type ValidationConditions,
} from '../../src/modules/recommendations/domain/validate-recommendation.js';
import { ApplicationError } from '../../src/shared/application-error.js';

const affectedId = '00000000-0000-4000-8000-000000000001';
const otherId = '00000000-0000-4000-8000-000000000002';
const foreignId = '00000000-0000-4000-8000-000000000003';
const now = new Date('2026-10-14T10:00:00Z');
const task: ContextTask = {
  id: affectedId,
  title: 'Estudar',
  categoryId: null,
  status: 'PENDING',
  priority: 'HIGH',
  scheduledAt: '2026-10-14T12:00:00Z',
  endsAt: '2026-10-14T13:00:00Z',
  durationMinutes: 60,
  deadline: null,
  flexibility: 'FLEXIBLE',
  canReschedule: true,
  version: 1,
};
const context: RecommendationContext = {
  version: 1,
  timezone: 'America/Fortaleza',
  horizon: { from: now.toISOString(), to: '2026-10-16T10:00:00Z' },
  affectedTaskId: affectedId,
  tasks: [task],
  preferences: [],
  additionalContext: '',
};
const conditions: ValidationConditions = {
  now,
  timezone: context.timezone,
  agenda: [task],
  agendaComplete: true,
  preferences: [],
  unavailable: [],
};
const action = {
  type: 'RESCHEDULE' as const,
  taskId: affectedId,
  scheduledAt: '2026-10-14T15:00:00Z',
  reason: 'Sem conflito.',
};
const proposal = {
  summary: 'Reagendar estudo',
  justification: 'Há um intervalo disponível.',
  actions: [action],
};
const preference: PreferenceFields = {
  type: 'MINIMUM_GAP',
  categoryId: null,
  enabled: true,
  daysOfWeek: [],
  startMinute: null,
  endMinute: null,
  minimumGapMinutes: 15,
  constraintText: null,
};

function rejects(
  value: unknown,
  updated: Partial<ValidationConditions>,
  code: string,
  snapshot: RecommendationContext = context,
) {
  assert.throws(
    () =>
      validateRecommendation(value, snapshot, { ...conditions, ...updated }),
    (error) => error instanceof ApplicationError && error.code === code,
  );
}

void test('validates a proposed schedule without changing source data or applying any mutation', () => {
  const before = JSON.stringify({ context, conditions, proposal });
  const result = validateRecommendation(proposal, context, conditions);
  assert.equal(
    result.actions[0]?.scheduledAt.toISOString(),
    new Date(action.scheduledAt).toISOString(),
  );
  assert.equal(
    result.actions[0]?.endsAt.toISOString(),
    '2026-10-14T16:00:00.000Z',
  );
  assert.equal(result.actions[0]?.expectedVersion, 1);
  assert.equal(JSON.stringify({ context, conditions, proposal }), before);
});

void test('rejects commands, extra fields, fabricated IDs and duplicate actions', () => {
  rejects(
    { ...proposal, command: 'execute' },
    {},
    'RECOMMENDATION_INVALID_RESPONSE',
  );
  rejects(
    { ...proposal, actions: [{ ...action, taskId: foreignId }] },
    {},
    'RECOMMENDATION_UNKNOWN_TASK',
  );
  rejects(
    { ...proposal, actions: [action, action] },
    {},
    'RECOMMENDATION_DUPLICATE_TASK',
  );
});

for (const [name, changed, code] of [
  ['stale version', { version: 2 }, 'RECOMMENDATION_STALE_TASK'],
  ['completed task', { status: 'COMPLETED' }, 'RECOMMENDATION_STALE_TASK'],
  ['fixed task', { flexibility: 'FIXED' }, 'RECOMMENDATION_FIXED_TASK'],
  [
    'rescheduling forbidden',
    { canReschedule: false },
    'RECOMMENDATION_FIXED_TASK',
  ],
  [
    'expired deadline',
    { deadline: '2026-10-14T15:59:59Z' },
    'RECOMMENDATION_DEADLINE',
  ],
] as const) {
  void test(`rejects ${name} using current authoritative data`, () =>
    rejects(proposal, { agenda: [{ ...task, ...changed }] }, code));
}

void test('rejects missing tasks, changed timezone and incomplete or truncated authoritative agenda', () => {
  rejects(proposal, { agenda: [] }, 'RECOMMENDATION_STALE_TASK');
  rejects(proposal, { timezone: 'UTC' }, 'RECOMMENDATION_STALE_TIMEZONE');
  rejects(
    proposal,
    { agendaComplete: false },
    'RECOMMENDATION_INCOMPLETE_AGENDA',
  );
  rejects(
    proposal,
    { agenda: Array.from({ length: 1001 }, () => task) },
    'RECOMMENDATION_INCOMPLETE_AGENDA',
  );
});

void test('rejects past schedules, horizon overflow and no-op suggestions', () => {
  rejects(
    {
      ...proposal,
      actions: [{ ...action, scheduledAt: '2026-10-14T09:00:00Z' }],
    },
    {},
    'RECOMMENDATION_OUTSIDE_HORIZON',
  );
  rejects(
    {
      ...proposal,
      actions: [{ ...action, scheduledAt: '2026-10-16T09:01:00Z' }],
    },
    {},
    'RECOMMENDATION_OUTSIDE_HORIZON',
  );
  rejects(
    { ...proposal, actions: [{ ...action, scheduledAt: task.scheduledAt }] },
    {},
    'RECOMMENDATION_NO_CHANGE',
  );
});

void test('detects conflicts with tasks created after context construction and accepts adjacency', () => {
  const other = {
    ...task,
    id: otherId,
    scheduledAt: '2026-10-14T15:30:00Z',
    endsAt: '2026-10-14T16:30:00Z',
  };
  rejects(proposal, { agenda: [task, other] }, 'RECOMMENDATION_CONFLICT');
  assert.equal(
    validateRecommendation(proposal, context, {
      ...conditions,
      agenda: [
        task,
        {
          ...other,
          scheduledAt: '2026-10-14T16:00:00Z',
          endsAt: '2026-10-14T17:00:00Z',
        },
      ],
    }).actions.length,
    1,
  );
});

void test('validates all proposed changes together so swaps are possible but mutual collisions are rejected', () => {
  const other = {
    ...task,
    id: otherId,
    scheduledAt: '2026-10-14T15:00:00Z',
    endsAt: '2026-10-14T16:00:00Z',
  };
  const snapshot = { ...context, tasks: [task, other] };
  const swap = {
    ...proposal,
    actions: [
      action,
      { ...action, taskId: otherId, scheduledAt: '2026-10-14T12:00:00Z' },
    ],
  };
  assert.equal(
    validateRecommendation(swap, snapshot, {
      ...conditions,
      agenda: [task, other],
    }).actions.length,
    2,
  );
  rejects(
    {
      ...swap,
      actions: [
        action,
        { ...action, taskId: otherId, scheduledAt: '2026-10-14T15:30:00Z' },
      ],
    },
    { agenda: [task, other] },
    'RECOMMENDATION_CONFLICT',
    snapshot,
  );
});

void test('cannot present unrelated changes as a solution for the affected task', () => {
  const other = { ...task, id: otherId };
  rejects(
    { ...proposal, actions: [{ ...action, taskId: otherId }] },
    { agenda: [task, other] },
    'RECOMMENDATION_AFFECTED_TASK_REQUIRED',
    { ...context, tasks: [task, other] },
  );
});

void test('respects structured unavailability using half-open intervals', () => {
  rejects(
    proposal,
    {
      unavailable: [
        { from: '2026-10-14T15:59:00Z', to: '2026-10-14T17:00:00Z' },
      ],
    },
    'RECOMMENDATION_UNAVAILABLE',
  );
  assert.equal(
    validateRecommendation(proposal, context, {
      ...conditions,
      unavailable: [
        { from: '2026-10-14T16:00:00Z', to: '2026-10-14T17:00:00Z' },
      ],
    }).actions.length,
    1,
  );
});

void test('text restrictions cannot be silently interpreted as validated constraints', () => {
  rejects(proposal, {}, 'RECOMMENDATION_UNVERIFIED_TEXT', {
    ...context,
    additionalContext: 'Não posso realizar antes de determinada condição.',
  });
  rejects(
    proposal,
    {
      preferences: [
        {
          ...preference,
          type: 'ADDITIONAL_CONSTRAINT',
          minimumGapMinutes: null,
          constraintText: 'Não viajar.',
        },
      ],
    },
    'RECOMMENDATION_UNVERIFIED_TEXT',
  );
  assert.deepEqual(
    validateRecommendation(
      { ...proposal, actions: [] },
      { ...context, additionalContext: 'Ambíguo.' },
      conditions,
    ).actions,
    [],
  );
});

void test('checks minimum gap against authoritative neighbors outside the generation horizon', () => {
  const other = {
    ...task,
    id: otherId,
    scheduledAt: '2026-10-16T10:00:00Z',
    endsAt: '2026-10-16T11:00:00Z',
  };
  const value = {
    ...proposal,
    actions: [{ ...action, scheduledAt: '2026-10-16T09:00:00Z' }],
  };
  rejects(
    value,
    { agenda: [task, other], preferences: [preference] },
    'RECOMMENDATION_MINIMUM_GAP',
  );
  assert.equal(
    validateRecommendation(value, context, {
      ...conditions,
      agenda: [task, { ...other, scheduledAt: '2026-10-16T10:15:00Z' }],
      preferences: [preference],
    }).actions.length,
    1,
  );
});

void test('enforces KEEP_ORIGINAL_TIME only when applicable to an existing schedule', () => {
  rejects(
    proposal,
    {
      preferences: [
        { ...preference, type: 'KEEP_ORIGINAL_TIME', minimumGapMinutes: null },
      ],
    },
    'RECOMMENDATION_KEEP_ORIGINAL',
  );
  assert.equal(
    validateRecommendation(proposal, context, {
      ...conditions,
      preferences: [
        {
          ...preference,
          type: 'KEEP_ORIGINAL_TIME',
          minimumGapMinutes: null,
          categoryId: foreignId,
        },
      ],
    }).actions.length,
    1,
  );
});

void test('avoided windows use the user timezone and exclude the exact end boundary', () => {
  const avoided = {
    ...preference,
    type: 'AVOID_WINDOW' as const,
    minimumGapMinutes: null,
    daysOfWeek: [3],
    startMinute: 12 * 60,
    endMinute: 13 * 60,
  };
  rejects(proposal, { preferences: [avoided] }, 'RECOMMENDATION_AVOID_WINDOW');
  assert.equal(
    validateRecommendation(proposal, context, {
      ...conditions,
      preferences: [{ ...avoided, startMinute: 11 * 60, endMinute: 12 * 60 }],
    }).actions.length,
    1,
  );
});

void test('avoided windows support 24:00 and intervals crossing midnight', () => {
  const overnight = {
    ...proposal,
    actions: [{ ...action, scheduledAt: '2026-10-15T02:30:00Z' }],
  };
  rejects(
    overnight,
    {
      preferences: [
        {
          ...preference,
          type: 'AVOID_WINDOW',
          minimumGapMinutes: null,
          daysOfWeek: [3],
          startMinute: 23 * 60,
          endMinute: 1440,
        },
      ],
    },
    'RECOMMENDATION_AVOID_WINDOW',
  );
  rejects(
    overnight,
    {
      preferences: [
        {
          ...preference,
          type: 'AVOID_WINDOW',
          minimumGapMinutes: null,
          daysOfWeek: [4],
          startMinute: 0,
          endMinute: 30,
        },
      ],
    },
    'RECOMMENDATION_AVOID_WINDOW',
  );
});

void test('ambiguous daylight-saving windows conservatively cover both occurrences', () => {
  const zone = 'America/New_York';
  const snapshot = {
    ...context,
    timezone: zone,
    horizon: { from: '2026-11-01T00:00:00Z', to: '2026-11-02T12:00:00Z' },
  };
  for (const start of ['2026-11-01T05:00:00Z', '2026-11-01T06:00:00Z'])
    rejects(
      { ...proposal, actions: [{ ...action, scheduledAt: start }] },
      {
        timezone: zone,
        preferences: [
          {
            ...preference,
            type: 'AVOID_WINDOW',
            minimumGapMinutes: null,
            daysOfWeek: [0],
            startMinute: 60,
            endMinute: 120,
          },
        ],
      },
      'RECOMMENDATION_AVOID_WINDOW',
      snapshot,
    );
});

void test('existing unrelated agenda violations do not authorize or force changes outside the proposal', () => {
  const other = {
    ...task,
    id: otherId,
    scheduledAt: '2026-10-14T17:00:00Z',
    endsAt: '2026-10-14T18:00:00Z',
  };
  const duplicateInterval = { ...other, id: foreignId };
  assert.equal(
    validateRecommendation(proposal, context, {
      ...conditions,
      agenda: [task, other, duplicateInterval],
    }).actions.length,
    1,
  );
});
