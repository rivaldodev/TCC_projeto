import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RecommendationContextBuilder } from '../../src/modules/recommendations/application/context-builder.js';
import type { TaskRecord } from '../../src/modules/tasks/domain/task.js';
import type { PreferenceRecord } from '../../src/modules/preferences/domain/preference.js';
import { taskRecommendationInput } from '../../src/modules/llm/prompts/task-recommendation.v1.js';

const owner = '00000000-0000-4000-8000-000000000001';
const taskId = '00000000-0000-4000-8000-000000000002';
const relatedId = '00000000-0000-4000-8000-000000000003';
const from = new Date('2026-10-14T12:00:00Z');
const to = new Date('2026-10-15T12:00:00Z');
const input = {
  userId: owner,
  taskId,
  timezone: 'America/Fortaleza',
  from,
  to,
  additionalContext: 'Reunião entre 14 e 16 horas.',
};
const task: TaskRecord = {
  id: taskId,
  userId: owner,
  title: 'Estudar',
  description: 'private description',
  notes: 'private notes',
  categoryId: null,
  status: 'PENDING',
  priority: 'HIGH',
  scheduledAt: from,
  endsAt: new Date(from.getTime() + 3600000),
  durationMinutes: 60,
  deadline: to,
  flexibility: 'FLEXIBLE',
  canReschedule: true,
  version: 2,
  createdAt: from,
  updatedAt: from,
  deletedAt: null,
};
function builder(
  related: TaskRecord[] = [],
  preferences: PreferenceRecord[] = [],
  affected: TaskRecord | null = task,
) {
  return new RecommendationContextBuilder(
    {
      find: () => Promise.resolve(affected),
      list: (userId, filter) => {
        assert.equal(userId, owner);
        assert.equal(filter.limit, 101);
        assert.equal(filter.from?.toISOString(), from.toISOString());
        return Promise.resolve(related);
      },
    },
    { list: () => Promise.resolve(preferences) },
  );
}

void test('context contains only active relevant tasks and explicit scheduling fields, with no authentication data or private notes', async () => {
  const context = await builder([
    { ...task, id: relatedId },
    { ...task, id: owner, status: 'COMPLETED' },
  ]).build(input);
  assert.equal(context.tasks.length, 2);
  assert.equal(context.tasks[0]?.version, 2);
  assert.ok(!JSON.stringify(context).includes('private'));
  assert.ok(!('userId' in context.tasks[0]));
  assert.equal(
    taskRecommendationInput(context).promptVersion,
    'task-recommendation-v1',
  );
  assert.equal(
    taskRecommendationInput(context).messages[1]?.content,
    JSON.stringify(context),
  );
});

void test('context refuses missing tasks, owner mismatches, inactive tasks and incomplete oversized results', async () => {
  await assert.rejects(builder([], [], null).build(input), /TASK_NOT_FOUND/);
  await assert.rejects(
    builder([{ ...task, userId: relatedId }]).build(input),
    /CONTEXT_OWNER_MISMATCH/,
  );
  await assert.rejects(
    builder([], [], { ...task, status: 'COMPLETED' }).build(input),
    /TASK_NOT_ACTIVE/,
  );
  await assert.rejects(
    builder(Array.from({ length: 101 }, () => task)).build(input),
    /RECOMMENDATION_CONTEXT_LIMIT/,
  );
});

void test('context rejects invalid horizons and timezones before selecting data', async () => {
  await assert.rejects(
    builder().build({ ...input, to: from }),
    /INVALID_RECOMMENDATION_CONTEXT/,
  );
  await assert.rejects(
    builder().build({ ...input, to: new Date(from.getTime() + 15 * 86400000) }),
    /INVALID_RECOMMENDATION_CONTEXT/,
  );
  await assert.rejects(
    builder().build({ ...input, timezone: 'invalid-zone' }),
    /INVALID_TIMEZONE/,
  );
});

void test('preferences omit irrelevant categories and disabled records without sharing persistence metadata', async () => {
  const preference: PreferenceRecord = {
    id: relatedId,
    userId: owner,
    type: 'MINIMUM_GAP',
    categoryId: null,
    daysOfWeek: [],
    startMinute: null,
    endMinute: null,
    minimumGapMinutes: 15,
    enabled: true,
    constraintText: null,
    createdAt: from,
    updatedAt: from,
  };
  const context = await builder(
    [],
    [
      preference,
      { ...preference, enabled: false },
      { ...preference, categoryId: owner },
    ],
  ).build(input);
  assert.equal(context.preferences.length, 1);
  assert.equal(context.preferences[0]?.minimumGapMinutes, 15);
  assert.ok(!('userId' in context.preferences[0]));
});
