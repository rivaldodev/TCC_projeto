import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApplicationError } from '../../src/shared/application-error.js';
import {
  taskEnd,
  occupiesAgenda,
} from '../../src/modules/tasks/domain/task.js';
import { categoryNameKey } from '../../src/modules/tasks/domain/category.js';
import {
  createTaskSchema,
  updateTaskSchema,
  taskListQuery,
} from '../../src/modules/tasks/presentation/schemas.js';
import { TaskService } from '../../src/modules/tasks/application/task-service.js';
import type {
  TaskRepository,
  TaskUnitOfWork,
} from '../../src/modules/tasks/application/task-repository.js';
import type { TaskRecord } from '../../src/modules/tasks/domain/task.js';

const fields = createTaskSchema.parse({
  title: 'Estudar',
  durationMinutes: 60,
  scheduledAt: '2026-09-10T18:00:00-03:00',
});

void test('task end preserves the instant across timezone offsets', () => {
  assert.equal(taskEnd(fields)?.toISOString(), '2026-09-10T22:00:00.000Z');
});
void test('deadline permits ending exactly at the limit and rejects exceeding it', () => {
  assert.equal(
    taskEnd({
      ...fields,
      deadline: new Date('2026-09-10T22:00:00Z'),
    })?.toISOString(),
    '2026-09-10T22:00:00.000Z',
  );
  assert.throws(
    () => taskEnd({ ...fields, deadline: new Date('2026-09-10T21:59:59Z') }),
    (error: unknown) =>
      error instanceof ApplicationError && error.code === 'DEADLINE_EXCEEDED',
  );
});
void test('an unscheduled task has no interval', () =>
  assert.equal(taskEnd({ ...fields, scheduledAt: null }), null));
void test('completed and cancelled tasks do not occupy the agenda', () => {
  assert.equal(occupiesAgenda('PENDING'), true);
  assert.equal(occupiesAgenda('IN_PROGRESS'), true);
  assert.equal(occupiesAgenda('COMPLETED'), false);
  assert.equal(occupiesAgenda('CANCELLED'), false);
});

for (const [name, invalid] of [
  ['blank title', { title: '   ' }],
  ['zero duration', { durationMinutes: 0 }],
  ['fractional duration', { durationMinutes: 1.5 }],
  ['duration above one day', { durationMinutes: 1441 }],
  ['date without timezone', { scheduledAt: '2026-09-10T18:00:00' }],
  ['invalid calendar date', { scheduledAt: '2026-02-30T18:00:00Z' }],
  ['owner injection', { userId: 'forged-owner' }],
  ['computed end injection', { endsAt: '2026-09-10T18:00:00Z' }],
] as const) {
  void test(`task schema rejects ${name}`, () =>
    assert.equal(
      createTaskSchema.safeParse(
        Object.assign({ title: 'Task', durationMinutes: 30 }, invalid),
      ).success,
      false,
    ));
}

void test('updates require a version and at least one editable field', () => {
  assert.equal(updateTaskSchema.safeParse({ title: 'Changed' }).success, false);
  assert.equal(updateTaskSchema.safeParse({ version: 1 }).success, false);
  assert.equal(
    updateTaskSchema.safeParse({ version: 1, status: 'COMPLETED' }).success,
    true,
  );
});
void test('filters reject reversed ranges and unbounded pages', () => {
  assert.equal(
    taskListQuery.safeParse({
      from: '2026-09-11T00:00:00Z',
      to: '2026-09-10T00:00:00Z',
    }).success,
    false,
  );
  assert.equal(taskListQuery.safeParse({ limit: 101 }).success, false);
});
void test('category duplicate key normalizes case and unicode', () => {
  assert.equal(categoryNameKey(' ESTUDO '), categoryNameKey('estudo'));
  assert.equal(categoryNameKey('Saúde'), categoryNameKey('Sau\u0301de'));
});

function serviceFixture(
  options: {
    conflicts?: string[];
    version?: number;
    categoryExists?: boolean;
  } = {},
) {
  let writes = 0;
  const existing: TaskRecord = {
    ...fields,
    id: 'task-id',
    userId: 'owner-id',
    endsAt: taskEnd(fields),
    version: options.version ?? 1,
    deletedAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
  const unit: TaskUnitOfWork = {
    find: () => Promise.resolve(existing),
    categoryExists: () => Promise.resolve(options.categoryExists ?? true),
    conflicts: () => Promise.resolve(options.conflicts ?? []),
    create: (data, endsAt) => {
      writes++;
      return Promise.resolve({ ...existing, ...data, endsAt });
    },
    update: (_id, data, endsAt) => {
      writes++;
      return Promise.resolve({
        ...existing,
        ...data,
        endsAt,
        version: existing.version + 1,
      });
    },
    remove: () => {
      writes++;
      return Promise.resolve();
    },
  };
  const repository: TaskRepository = {
    find: () => Promise.resolve(existing),
    list: () => Promise.resolve([existing]),
    inAgenda: (_userId, action) => action(unit),
  };
  return { service: new TaskService(repository), writes: () => writes };
}

void test('conflicting task creation never reaches persistence', async () => {
  const fixture = serviceFixture({ conflicts: ['conflict-id'] });
  await assert.rejects(
    fixture.service.create('owner-id', fields),
    (error: unknown) =>
      error instanceof ApplicationError &&
      error.code === 'TASK_CONFLICT' &&
      error.details?.conflictIds?.[0] === 'conflict-id',
  );
  assert.equal(fixture.writes(), 0);
});
void test('stale updates and deletes never reach persistence', async () => {
  const fixture = serviceFixture({ version: 2 });
  await assert.rejects(
    fixture.service.update('owner-id', 'task-id', {
      version: 1,
      title: 'Changed',
    }),
    (error: unknown) =>
      error instanceof ApplicationError && error.code === 'STALE_VERSION',
  );
  await assert.rejects(fixture.service.remove('owner-id', 'task-id', 1));
  assert.equal(fixture.writes(), 0);
});
void test('foreign or missing category prevents persistence', async () => {
  const fixture = serviceFixture({ categoryExists: false });
  await assert.rejects(
    fixture.service.create('owner-id', {
      ...fields,
      categoryId: 'other-category',
    }),
    (error: unknown) =>
      error instanceof ApplicationError && error.code === 'INVALID_CATEGORY',
  );
  assert.equal(fixture.writes(), 0);
});
void test('partial edits preserve omitted scheduling fields and allow explicit null', async () => {
  const fixture = serviceFixture();
  const edited = await fixture.service.update('owner-id', 'task-id', {
    version: 1,
    notes: 'Updated',
  });
  assert.equal(
    edited.scheduledAt?.toISOString(),
    fields.scheduledAt?.toISOString(),
  );
  assert.equal(edited.title, fields.title);
  const unscheduled = await fixture.service.update('owner-id', 'task-id', {
    version: 1,
    scheduledAt: null,
  });
  assert.equal(unscheduled.endsAt, null);
});
