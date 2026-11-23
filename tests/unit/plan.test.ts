import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planScenarioSetV1 } from '../../src/modules/evaluation/scenarios/plan-scenario-set.v1.js';
import { taskPlanInputV1 } from '../../src/modules/llm/prompts/task-plan.v1.js';
import {
  planProposalFromOutput,
  taskPlanInputV2,
} from '../../src/modules/llm/prompts/task-plan.v2.js';
import { buildPlanContext } from '../../src/modules/recommendations/application/plan-generation.js';
import type { PreferenceFields } from '../../src/modules/preferences/domain/preference.js';
import {
  planInputSchema,
  type PlanContext,
} from '../../src/modules/recommendations/domain/plan.js';
import {
  validatePlan,
  type PlanConditions,
} from '../../src/modules/recommendations/domain/validate-plan.js';

const study = '00000000-0000-4000-8000-0000000000c1';
const leisure = '00000000-0000-4000-8000-0000000000c2';
const timezone = 'America/Fortaleza';
const categories = [
  { id: study, name: 'Estudos' },
  { id: leisure, name: 'Lazer' },
];

function preference(fields: Partial<PreferenceFields>): PreferenceFields {
  return {
    type: 'AVOID_WINDOW',
    categoryId: null,
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startMinute: null,
    endMinute: null,
    minimumGapMinutes: null,
    enabled: true,
    constraintText: null,
    ...fields,
  };
}

// Tuesday 24/11/2026, 00:00 to 24:00 in Fortaleza (UTC-3); "now" is the previous evening.
function dayPlan(
  preferences: PreferenceFields[] = [],
  agenda: PlanConditions['agenda'] = [],
): { context: PlanContext; conditions: PlanConditions } {
  const conditions: PlanConditions = {
    now: new Date('2026-11-23T23:00:00.000Z'),
    timezone,
    agenda,
    agendaComplete: true,
    preferences,
    unavailable: [],
    categoryIds: new Set([study, leisure]),
  };
  const context = buildPlanContext(
    {
      horizon: {
        from: '2026-11-24T03:00:00.000Z',
        to: '2026-11-25T03:00:00.000Z',
      },
      unavailable: [],
      additionalContext: 'quero estudar mais',
      hobbies: ['violão'],
      categories,
    },
    conditions,
  );
  return { context, conditions };
}

function item(scheduledAt: string, categoryId: string | null = study) {
  return { title: 'Revisar', categoryId, scheduledAt, reason: 'Livre' };
}

function proposal(items: ReturnType<typeof item>[]) {
  return { items, summary: 'Plano', justification: 'Blocos livres' };
}

void test('an empty day offers one-hour blocks on whole hours from 07:00 to 21:00', () => {
  const { context } = dayPlan();
  assert.equal(context.period, 'DAY');
  assert.equal(context.maxItems, 6);
  assert.equal(context.blocks.length, 15);
  assert.equal(context.blocks[0]?.scheduledAt, '2026-11-24T07:00:00-03:00');
  assert.equal(context.blocks.at(-1)?.scheduledAt, '2026-11-24T21:00:00-03:00');
});

void test('avoid windows, existing tasks and preferred windows shape the blocks', () => {
  const { context } = dayPlan(
    [
      preference({ startMinute: 720, endMinute: 840 }),
      preference({
        type: 'PREFERRED_WINDOW',
        categoryId: study,
        startMinute: 1080,
        endMinute: 1200,
      }),
    ],
    [
      {
        id: '00000000-0000-4000-8000-000000000001',
        title: 'Aula',
        categoryId: study,
        status: 'PENDING',
        priority: 'HIGH',
        scheduledAt: '2026-11-24T11:00:00.000Z',
        endsAt: '2026-11-24T13:00:00.000Z',
        durationMinutes: 120,
        deadline: null,
        flexibility: 'FIXED',
        canReschedule: false,
        version: 1,
      },
    ],
  );
  const starts = context.blocks.map((block) => block.scheduledAt.slice(11, 16));
  for (const blocked of ['08:00', '09:00', '12:00', '13:00'])
    assert.ok(!starts.includes(blocked), blocked);
  const preferred = context.blocks.filter((block) =>
    block.preferredCategoryIds.includes(study),
  );
  assert.deepEqual(
    preferred.map((block) => block.scheduledAt.slice(11, 16)),
    ['18:00', '19:00'],
  );
  assert.equal(context.tasks.length, 1);
});

void test('a valid proposal keeps every item; invalid items are dropped, not repaired', () => {
  const { context, conditions } = dayPlan([
    preference({ startMinute: 720, endMinute: 840 }),
  ]);
  const result = validatePlan(
    proposal([
      item('2026-11-24T07:00:00-03:00'),
      item('2026-11-24T07:30:00-03:00'),
      item('2026-11-24T12:00:00-03:00'),
      item('2026-11-24T15:00:00-03:00', '00000000-0000-4000-8000-0000000000ff'),
      item('2026-11-25T10:00:00-03:00'),
      item('2026-11-24T18:00:00-03:00', leisure),
    ]),
    context,
    conditions,
  );
  assert.deepEqual(
    result.items.map((entry) => entry.index),
    [0, 5],
  );
  assert.deepEqual(
    result.dropped.map((entry) => entry.code),
    [
      'RECOMMENDATION_CONFLICT',
      'RECOMMENDATION_AVOID_WINDOW',
      'INVALID_CATEGORY',
      'RECOMMENDATION_OUTSIDE_HORIZON',
    ],
  );
  assert.equal(result.items[0]?.endsAt, '2026-11-24T11:00:00.000Z');
});

void test('an active free-text constraint blocks every block, as in reorganization', () => {
  const { context } = dayPlan([
    preference({
      type: 'ADDITIONAL_CONSTRAINT',
      constraintText: 'nada depois do almoço',
    }),
  ]);
  assert.equal(context.blocks.length, 0);
  const decoding = taskPlanInputV2(context).decodingSchema.schema;
  assert.deepEqual(decoding.properties.items, {
    type: 'array',
    maxItems: 0,
    items: decoding.properties.items.items,
  });
});

void test('v2 grammar restricts block numbers and category names; answers map back to times and ids', () => {
  const { context } = dayPlan();
  const input = taskPlanInputV2(context);
  const items = input.decodingSchema.schema.properties.items;
  assert.equal(input.promptVersion, 'task-plan-v2');
  assert.equal(input.maxTokens, 768);
  assert.equal(items.maxItems, 6);
  assert.deepEqual(
    items.items.properties.block.enum,
    context.blocks.map((_, index) => index),
  );
  assert.deepEqual(items.items.properties.category, {
    type: 'string',
    enum: ['Estudos', 'Lazer'],
  });
  const view = input.messages[1]?.content ?? '';
  assert.ok(view.includes('"focus":"quero estudar mais"'));
  assert.ok(view.includes('"at":"ter 24/11 07:00"'));
  assert.ok(!view.includes(study));
  const mapped = planProposalFromOutput(
    {
      items: [
        { block: 2, category: 'Lazer', title: 'Violão' },
        { block: 99, category: 'Inexistente', title: 'X' },
      ],
      summary: 'Plano',
      justification: 'Livre',
    },
    context,
  );
  assert.equal(mapped.items[0]?.scheduledAt, context.blocks[2]?.scheduledAt);
  assert.equal(mapped.items[0]?.categoryId, leisure);
  const { conditions } = dayPlan();
  const validated = validatePlan(mapped, context, conditions);
  assert.deepEqual(
    validated.items.map((entry) => entry.index),
    [0],
  );
  assert.equal(validated.dropped[0]?.code, 'INVALID_CATEGORY');
});

void test('v1 grammar (recorded in EXP-005) restricts starts to the blocks and categories to the user ones', () => {
  const { context } = dayPlan();
  const input = taskPlanInputV1(context);
  const items = input.decodingSchema.schema.properties.items;
  assert.equal(input.promptVersion, 'task-plan-v1');
  assert.equal(input.maxTokens, 1536);
  assert.equal(items.maxItems, 6);
  assert.deepEqual(
    items.items.properties.scheduledAt.enum,
    context.blocks.map((block) => block.scheduledAt),
  );
  assert.deepEqual(items.items.properties.categoryId, {
    type: 'string',
    enum: [study, leisure],
  });
  assert.ok(input.messages[1]?.content.includes('quero estudar mais'));
});

void test('a week plan spans at most seven days and is sampled to 24 blocks', () => {
  assert.equal(
    planInputSchema.safeParse({
      from: '2026-11-24T03:00:00.000Z',
      to: '2026-12-02T03:00:00.000Z',
      idempotencyKey: 'k',
    }).success,
    false,
  );
  const conditions: PlanConditions = {
    ...dayPlan().conditions,
  };
  const week = buildPlanContext(
    {
      horizon: {
        from: '2026-11-24T03:00:00.000Z',
        to: '2026-12-01T03:00:00.000Z',
      },
      unavailable: [],
      additionalContext: '',
      hobbies: [],
      categories,
    },
    conditions,
  );
  assert.equal(week.period, 'WEEK');
  assert.equal(week.maxItems, 7);
  assert.equal(week.blocks.length, 24);
  assert.equal(
    new Set(week.blocks.map((b) => b.scheduledAt.slice(0, 10))).size,
    7,
  );
});

void test('plan scenarios have free blocks exactly when suggestions are expected', () => {
  for (const scenario of planScenarioSetV1) {
    const { fixture } = scenario;
    const context = buildPlanContext(
      {
        horizon: fixture.horizon,
        unavailable: [],
        additionalContext: fixture.additionalContext,
        hobbies: fixture.hobbies,
        categories: fixture.categories,
      },
      {
        now: new Date(fixture.now),
        timezone: fixture.timezone,
        agenda: fixture.agenda,
        agendaComplete: true,
        preferences: fixture.preferences,
        unavailable: [],
        categoryIds: new Set(fixture.categories.map((item) => item.id)),
      },
    );
    assert.equal(
      context.blocks.length > 0,
      scenario.expected.outcome === 'ITEMS',
      scenario.code,
    );
    assert.ok(context.blocks.length <= 24, scenario.code);
  }
});
