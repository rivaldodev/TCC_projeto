import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scenarioInputs } from '../../src/modules/evaluation/domain/scenario.js';
import { scenarioSetV1 } from '../../src/modules/evaluation/scenarios/scenario-set.v1.js';
import { taskRecommendationInputV4 } from '../../src/modules/llm/prompts/task-recommendation.v4.js';
import { taskRecommendationInputV5 } from '../../src/modules/llm/prompts/task-recommendation.v5.js';
import { taskRecommendationInputV6 } from '../../src/modules/llm/prompts/task-recommendation.v6.js';
import { candidateSlots } from '../../src/modules/recommendations/domain/candidate-slots.js';
import type { RecommendationContext } from '../../src/modules/recommendations/domain/context.js';
import {
  validateRecommendation,
  type ValidationConditions,
} from '../../src/modules/recommendations/domain/validate-recommendation.js';

function propose(taskId: string, scheduledAt: string) {
  return {
    summary: 'Mover',
    justification: 'Livre',
    actions: [{ type: 'RESCHEDULE', taskId, scheduledAt, reason: 'Livre' }],
  };
}

void test('candidates exist exactly for the scenarios that have a solution, and all validate', () => {
  for (const scenario of scenarioSetV1) {
    const { context, conditions } = scenarioInputs(scenario.fixture);
    const slots = candidateSlots(context, conditions);
    assert.equal(
      slots.length > 0,
      scenario.expected.outcome === 'RESCHEDULE',
      scenario.code,
    );
    assert.ok(slots.length <= 24, scenario.code);
    for (const slot of slots)
      validateRecommendation(
        propose(context.affectedTaskId, slot.scheduledAt),
        context,
        conditions,
      );
    const starts = slots.map((slot) => Date.parse(slot.scheduledAt));
    assert.deepEqual(
      starts,
      [...starts].sort((a, b) => a - b),
      scenario.code,
    );
  }
});

const affected = '00000000-0000-4000-8000-000000000001';
const category = '00000000-0000-4000-8000-0000000000c1';
// The case reported in production on 23/11/2026: a preferred evening window and a 14:00 deadline.
function deadlineCase(): {
  context: RecommendationContext;
  conditions: ValidationConditions;
} {
  const task = {
    id: affected,
    title: 'Academia',
    categoryId: category,
    status: 'PENDING' as const,
    priority: 'MEDIUM' as const,
    scheduledAt: '2026-11-23T16:00:00.000Z',
    endsAt: '2026-11-23T16:30:00.000Z',
    durationMinutes: 30,
    deadline: '2026-11-23T17:00:00.000Z',
    flexibility: 'FLEXIBLE' as const,
    canReschedule: true,
    version: 1,
  };
  const preference = {
    type: 'PREFERRED_WINDOW' as const,
    categoryId: category,
    daysOfWeek: [1, 2, 3, 4, 5],
    startMinute: 1240,
    endMinute: 1380,
    minimumGapMinutes: null,
    enabled: true,
    constraintText: null,
  };
  return {
    context: {
      version: 1,
      timezone: 'America/Fortaleza',
      horizon: {
        from: '2026-11-23T16:00:00.000Z',
        to: '2026-11-23T17:00:00.000Z',
      },
      affectedTaskId: affected,
      tasks: [task],
      preferences: [preference],
      additionalContext: '',
      unavailable: [],
    },
    conditions: {
      now: new Date('2026-11-23T15:31:00.000Z'),
      timezone: 'America/Fortaleza',
      agenda: [task],
      agendaComplete: true,
      preferences: [preference],
      unavailable: [],
    },
  };
}

void test('the reported deadline case yields the only valid start, in local time', () => {
  const { context, conditions } = deadlineCase();
  assert.deepEqual(candidateSlots(context, conditions), [
    { scheduledAt: '2026-11-23T13:30:00-03:00', inPreferredWindow: false },
  ]);
});

void test('starts in a preferred window are flagged and kept first in the selection', () => {
  const { context, conditions } = deadlineCase();
  const widened: RecommendationContext = {
    ...context,
    horizon: {
      from: '2026-11-23T16:00:00.000Z',
      to: '2026-11-26T03:00:00.000Z',
    },
    tasks: context.tasks.map((task) => ({ ...task, deadline: null })),
  };
  const slots = candidateSlots(widened, {
    ...conditions,
    agenda: widened.tasks,
  });
  assert.equal(slots.length, 24);
  const preferred = slots.filter((slot) => slot.inPreferredWindow);
  assert.equal(preferred.length, 12);
  // 30-minute grid: the first start inside the 20:40 window is 21:00.
  assert.equal(preferred[0]?.scheduledAt, '2026-11-23T21:00:00-03:00');
});

void test('free text or an affected task that cannot move leaves no candidates', () => {
  const { context, conditions } = deadlineCase();
  assert.deepEqual(
    candidateSlots(
      { ...context, additionalContext: 'qualquer coisa' },
      conditions,
    ),
    [],
  );
  const fixed = context.tasks.map((task) => ({
    ...task,
    flexibility: 'FIXED' as const,
  }));
  assert.deepEqual(
    candidateSlots(
      { ...context, tasks: fixed },
      { ...conditions, agenda: fixed },
    ),
    [],
  );
});

void test('prompt v5 differs from v4 only by the candidateSlots sentence', () => {
  const { context } = deadlineCase();
  const v4 = taskRecommendationInputV4(context).messages[0]?.content ?? '';
  const input = taskRecommendationInputV5(context);
  const v5 = input.messages[0]?.content ?? '';
  assert.equal(input.promptVersion, 'task-recommendation-v5');
  const added = v5.split('\n').filter((line) => !v4.split('\n').includes(line));
  assert.equal(added.length, 1);
  assert.match(added[0] ?? '', /^candidateSlots .*actions=\[\]\.$/);
  assert.deepEqual(
    v4.split('\n'),
    v5.split('\n').filter((line) => line !== added[0]),
  );
});

void test('prompt v6 keeps the v5 messages and only admits a verified candidate', () => {
  const { context, conditions } = deadlineCase();
  context.candidateSlots = candidateSlots(context, conditions);
  const v5 = taskRecommendationInputV5(context);
  const v6 = taskRecommendationInputV6(context);
  assert.equal(v6.promptVersion, 'task-recommendation-v6');
  assert.deepEqual(v6.messages, v5.messages);
  assert.equal(v6.decodingSchema.version, 'recommendation-decoding-v2');
  const schema = v6.decodingSchema.schema;
  assert.deepEqual(Object.keys(schema.properties), [
    'actions',
    'summary',
    'justification',
  ]);
  const actions = schema.properties.actions;
  assert.equal(actions.minItems, 1);
  assert.equal(actions.maxItems, 1);
  assert.deepEqual(actions.items.properties.scheduledAt, {
    type: 'string',
    enum: ['2026-11-23T13:30:00-03:00'],
  });
  assert.deepEqual(actions.items.properties.taskId, {
    type: 'string',
    const: affected,
  });
  const empty = taskRecommendationInputV6({ ...context, candidateSlots: [] })
    .decodingSchema.schema.properties.actions;
  assert.equal(empty.maxItems, 0);
  assert.equal('minItems' in empty, false);
});
