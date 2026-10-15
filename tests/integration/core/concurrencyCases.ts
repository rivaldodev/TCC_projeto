import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { type CoreApi } from '../../fixtures/core-api.js';
export async function concurrencyCases(t: TestContext, context: CoreApi) {
  const { fixture, owner, request, createTask, createCategory } = context;
  await t.test(
    'two concurrent conflicting creates persist only one task',
    async () => {
      const user = await owner();
      const responses = await Promise.all(
        [1, 2].map((index) =>
          request(user.token, 'POST', '/api/tasks', {
            title: `Concurrent ${index}`,
            durationMinutes: 60,
            scheduledAt: '2026-09-10T09:00:00Z',
          }),
        ),
      );
      assert.deepEqual(
        responses.map((response) => response.statusCode).sort(),
        [201, 409],
      );
      assert.equal(
        await fixture.db.task.count({ where: { userId: user.id } }),
        1,
      );
    },
  );
  await t.test(
    'concurrent edits with the same version cannot overwrite each other',
    async () => {
      const user = await owner();
      const task = await createTask(user.token);
      const responses = await Promise.all(
        ['First', 'Second'].map((title) =>
          request(user.token, 'PATCH', `/api/tasks/${task.id}`, {
            version: 1,
            title,
          }),
        ),
      );
      assert.deepEqual(
        responses.map((response) => response.statusCode).sort(),
        [200, 409],
      );
      const saved = await fixture.db.task.findUniqueOrThrow({
        where: { id: task.id },
      });
      assert.equal(saved.version, 2);
    },
  );
  await t.test(
    'task reads, updates, deletes and category references are scoped to the owner',
    async () => {
      const alice = await owner();
      const bob = await owner();
      const category = await createCategory(alice.token, 'Private');
      const task = await createTask(alice.token);
      assert.deepEqual((await request(bob.token, 'GET', '/api/tasks')).json(), {
        items: [],
      });
      assert.equal(
        (await request(bob.token, 'GET', `/api/tasks/${task.id}`)).statusCode,
        404,
      );
      assert.equal(
        (
          await request(bob.token, 'PATCH', `/api/tasks/${task.id}`, {
            version: 1,
            title: 'Tamper',
          })
        ).statusCode,
        404,
      );
      assert.equal(
        (await request(bob.token, 'DELETE', `/api/tasks/${task.id}?version=1`))
          .statusCode,
        404,
      );
      assert.equal(
        (
          await request(bob.token, 'POST', '/api/tasks', {
            title: 'Wrong category',
            durationMinutes: 10,
            categoryId: category.id,
          })
        ).statusCode,
        422,
      );
      assert.equal(
        (
          await request(bob.token, 'PATCH', `/api/categories/${category.id}`, {
            name: 'Tamper',
          })
        ).statusCode,
        404,
      );
      assert.equal(
        (await request(bob.token, 'DELETE', `/api/categories/${category.id}`))
          .statusCode,
        404,
      );
    },
  );
}
