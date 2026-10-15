import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { z } from 'zod';
import { type CoreApi, taskResult } from '../../fixtures/core-api.js';
export async function taskCrudCases(t: TestContext, context: CoreApi) {
  const { fixture, owner, request, createTask, createCategory } = context;
  await t.test(
    'CRUD persists fields, supports completion, and logically deletes with version checks',
    async () => {
      const user = await owner();
      const category = await createCategory(user.token, 'Estudo');
      const task = await createTask(user.token, {
        categoryId: category.id,
        scheduledAt: '2026-09-10T18:00:00-03:00',
        deadline: '2026-09-10T19:00:00-03:00',
        priority: 'HIGH',
        notes: 'Fixture',
      });
      assert.equal(task.endsAt, '2026-09-10T22:00:00.000Z');
      assert.equal(
        (await request(user.token, 'GET', `/api/tasks/${task.id}`)).statusCode,
        200,
      );
      const patch = await request(
        user.token,
        'PATCH',
        `/api/tasks/${task.id}`,
        {
          version: 1,
          title: 'Changed',
          status: 'COMPLETED',
          categoryId: null,
        },
      );
      assert.equal(patch.statusCode, 200, patch.body);
      const updated = taskResult.parse(patch.json());
      assert.equal(updated.version, 2);
      assert.equal(updated.status, 'COMPLETED');
      assert.equal(updated.categoryId, null);
      assert.equal(updated.scheduledAt, task.scheduledAt);
      assert.equal(
        (await request(user.token, 'DELETE', `/api/tasks/${task.id}?version=1`))
          .statusCode,
        409,
      );
      assert.equal(
        (await request(user.token, 'DELETE', `/api/tasks/${task.id}?version=2`))
          .statusCode,
        204,
      );
      assert.equal(
        (await request(user.token, 'GET', `/api/tasks/${task.id}`)).statusCode,
        404,
      );
      const persisted = await fixture.db.task.findUniqueOrThrow({
        where: { id: task.id },
      });
      assert.ok(persisted.deletedAt);
      assert.equal(persisted.version, 3);
    },
  );
  await t.test(
    'filters use interval intersection, ownership, category, status, priority and pagination',
    async () => {
      const user = await owner();
      const category = await createCategory(user.token, 'Trabalho');
      const task = await createTask(user.token, {
        categoryId: category.id,
        scheduledAt: '2026-09-10T09:00:00Z',
        priority: 'HIGH',
      });
      await createTask(user.token);
      const query = new URLSearchParams({
        categoryId: category.id,
        status: 'PENDING',
        priority: 'HIGH',
        from: '2026-09-10T09:30:00Z',
        to: '2026-09-10T10:00:00Z',
        limit: '1',
        offset: '0',
      });
      const response = await request(user.token, 'GET', `/api/tasks?${query}`);
      const items = z
        .object({ items: z.array(taskResult) })
        .parse(response.json()).items;
      assert.deepEqual(
        items.map((item) => item.id),
        [task.id],
      );
      assert.deepEqual(
        (
          await request(user.token, 'GET', '/api/tasks?status=CANCELLED')
        ).json(),
        { items: [] },
      );
      assert.deepEqual(
        (
          await request(
            user.token,
            'GET',
            '/api/tasks?from=2026-09-10T10:00:00Z',
          )
        ).json(),
        { items: [] },
      );
      assert.deepEqual(
        (await request(user.token, 'GET', '/api/tasks?offset=2')).json(),
        { items: [] },
      );
    },
  );
  await t.test(
    'overlap is rejected, adjacent intervals are accepted and terminal tasks free time',
    async () => {
      const user = await owner();
      const first = await createTask(user.token, {
        scheduledAt: '2026-09-10T09:00:00Z',
      });
      const conflict = await request(user.token, 'POST', '/api/tasks', {
        title: 'Overlap',
        durationMinutes: 30,
        scheduledAt: '2026-09-10T09:30:00Z',
      });
      assert.equal(conflict.statusCode, 409, conflict.body);
      assert.deepEqual(conflict.json(), {
        error: 'TASK_CONFLICT',
        conflictIds: [first.id],
      });
      await createTask(user.token, { scheduledAt: '2026-09-10T10:00:00Z' });
      const deadline = await request(user.token, 'POST', '/api/tasks', {
        title: 'Deadline',
        durationMinutes: 60,
        scheduledAt: '2026-09-10T12:00:00Z',
        deadline: '2026-09-10T12:30:00Z',
      });
      assert.equal(deadline.statusCode, 422);
      assert.equal(
        (
          await request(user.token, 'PATCH', `/api/tasks/${first.id}`, {
            version: 1,
            status: 'CANCELLED',
          })
        ).statusCode,
        200,
      );
      await createTask(user.token, { scheduledAt: '2026-09-10T09:00:00Z' });
      const reactivate = await request(
        user.token,
        'PATCH',
        `/api/tasks/${first.id}`,
        { version: 2, status: 'PENDING' },
      );
      assert.equal(reactivate.statusCode, 409);
    },
  );
}
