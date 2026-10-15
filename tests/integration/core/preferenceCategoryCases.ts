import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { z } from 'zod';
import { type CoreApi, idResult } from '../../fixtures/core-api.js';
export async function preferenceCategoryCases(
  t: TestContext,
  context: CoreApi,
) {
  const { fixture, owner, request, createTask, createCategory } = context;
  await t.test(
    'categories enforce normalized names and prevent deletion while referenced',
    async () => {
      const user = await owner();
      const category = await createCategory(user.token, 'Estudo');
      assert.equal(
        (
          await request(user.token, 'POST', '/api/categories', {
            name: ' estudo ',
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (
          await request(user.token, 'PATCH', `/api/categories/${category.id}`, {
            name: 'Pesquisa',
          })
        ).statusCode,
        200,
      );
      const task = await createTask(user.token, { categoryId: category.id });
      assert.equal(
        (await request(user.token, 'DELETE', `/api/categories/${category.id}`))
          .statusCode,
        409,
      );
      assert.equal(
        (
          await request(user.token, 'PATCH', `/api/tasks/${task.id}`, {
            version: 1,
            categoryId: null,
          })
        ).statusCode,
        200,
      );
      assert.equal(
        (await request(user.token, 'DELETE', `/api/categories/${category.id}`))
          .statusCode,
        204,
      );
    },
  );
  await t.test(
    'structured preferences support CRUD and never modify tasks',
    async () => {
      const user = await owner();
      const task = await createTask(user.token, {
        scheduledAt: '2026-09-10T09:00:00Z',
      });
      const response = await request(user.token, 'POST', '/api/preferences', {
        type: 'AVOID_WINDOW',
        daysOfWeek: [4],
        startMinute: 0,
        endMinute: 1440,
      });
      assert.equal(response.statusCode, 201, response.body);
      const preference = idResult.parse(response.json());
      assert.equal(
        (await request(user.token, 'GET', `/api/preferences/${preference.id}`))
          .statusCode,
        200,
      );
      const replaced = await request(
        user.token,
        'PUT',
        `/api/preferences/${preference.id}`,
        { type: 'MINIMUM_GAP', minimumGapMinutes: 15 },
      );
      assert.equal(replaced.statusCode, 200);
      const result = z
        .object({
          daysOfWeek: z.array(z.number()),
          startMinute: z.null(),
          endMinute: z.null(),
          minimumGapMinutes: z.number(),
        })
        .parse(replaced.json());
      assert.deepEqual(result.daysOfWeek, []);
      assert.equal(result.minimumGapMinutes, 15);
      const saved = await fixture.db.task.findUniqueOrThrow({
        where: { id: task.id },
      });
      assert.equal(saved.version, 1);
      assert.equal(saved.scheduledAt?.toISOString(), task.scheduledAt);
      assert.equal(
        (
          await request(
            user.token,
            'DELETE',
            `/api/preferences/${preference.id}`,
          )
        ).statusCode,
        204,
      );
      assert.equal(
        (await request(user.token, 'GET', `/api/preferences/${preference.id}`))
          .statusCode,
        404,
      );
    },
  );
  await t.test(
    'preferences cannot be read or changed by another user',
    async () => {
      const alice = await owner();
      const bob = await owner();
      const category = await createCategory(alice.token, 'Private');
      const created = await request(alice.token, 'POST', '/api/preferences', {
        type: 'PRIORITY_CATEGORY',
        categoryId: category.id,
      });
      const preference = idResult.parse(created.json());
      assert.deepEqual(
        (await request(bob.token, 'GET', '/api/preferences')).json(),
        { items: [] },
      );
      assert.equal(
        (await request(bob.token, 'GET', `/api/preferences/${preference.id}`))
          .statusCode,
        404,
      );
      assert.equal(
        (
          await request(bob.token, 'PUT', `/api/preferences/${preference.id}`, {
            type: 'KEEP_ORIGINAL_TIME',
          })
        ).statusCode,
        404,
      );
      assert.equal(
        (
          await request(
            bob.token,
            'DELETE',
            `/api/preferences/${preference.id}`,
          )
        ).statusCode,
        404,
      );
      assert.equal(
        (
          await request(bob.token, 'POST', '/api/preferences', {
            type: 'PRIORITY_CATEGORY',
            categoryId: category.id,
          })
        ).statusCode,
        422,
      );
      assert.equal(
        (await request(alice.token, 'DELETE', `/api/categories/${category.id}`))
          .statusCode,
        409,
      );
    },
  );
}
