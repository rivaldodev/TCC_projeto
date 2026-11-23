import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { TestContext } from 'node:test';
import { Prisma } from '../../../src/generated/prisma/client.js';
import { hashApiToken } from '../../../src/modules/auth/token.js';
import { type CoreApi } from '../../fixtures/core-api.js';
import { versionedMigrations } from '../../fixtures/migrations.js';
export async function integrityCases(t: TestContext, context: CoreApi) {
  const { fixture, app, owner, request, createCategory } = context;
  await t.test(
    'provisioning CLI creates a usable token while persisting only its hash',
    async () => {
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [
          ...(process.versions.bun ? [] : ['--import', 'tsx']),
          'scripts/create-user.ts',
          '--name',
          'CLI fixture',
          '--timezone',
          'America/Fortaleza',
        ],
        {
          env: {
            ...process.env,
            DATABASE_SCHEMA: fixture.config.DATABASE_SCHEMA,
          },
          windowsHide: true,
        },
      );
      const output: unknown = JSON.parse(stdout);
      const account = z
        .object({ id: z.uuid(), token: z.string().regex(/^[a-f0-9]{64}$/) })
        .parse(output);
      const stored = await fixture.db.user.findUniqueOrThrow({
        where: { id: account.id },
      });
      assert.equal(stored.apiTokenHash, hashApiToken(account.token));
      assert.equal(
        (await request(account.token, 'GET', '/api/me')).statusCode,
        200,
      );
    },
  );
  await t.test(
    'migration is applied once and can be deployed again',
    async () => {
      await fixture.migrate();
      const table = Prisma.raw(
        `"${fixture.config.DATABASE_SCHEMA}"."_prisma_migrations"`,
      );
      const rows = await fixture.db.$queryRaw<{ count: number }[]>(
        Prisma.sql`SELECT count(*)::int AS count FROM ${table} WHERE finished_at IS NOT NULL`,
      );
      assert.equal(rows[0]?.count, (await versionedMigrations()).length);
    },
  );
  await t.test(
    'API rejects absent or invalid tokens and never exposes token hashes',
    async () => {
      const user = await owner();
      const missing = await app.inject({
        url: '/api/tasks',
        headers: { 'x-user-id': user.id },
      });
      assert.equal(missing.statusCode, 401);
      assert.equal(missing.headers['www-authenticate'], 'Bearer');
      assert.equal(
        (await request('0'.repeat(64), 'GET', '/api/tasks')).statusCode,
        401,
      );
      const me = await request(user.token, 'GET', '/api/me');
      assert.equal(me.statusCode, 200);
      assert.deepEqual(me.json(), {
        username: null,
        hobbies: [],
        id: user.id,
        name: user.name,
        timezone: user.timezone,
      });
      assert.ok(!me.body.includes(user.token));
      assert.ok(!me.body.includes(hashApiToken(user.token)));
      const injection = await request(user.token, 'POST', '/api/tasks', {
        title: 'Invalid owner',
        durationMinutes: 10,
        userId: user.id,
      });
      assert.equal(injection.statusCode, 400);
    },
  );
  await t.test(
    'database constraints reject invalid intervals, preference shapes and cross-user categories',
    async () => {
      const alice = await owner();
      const bob = await owner();
      const category = await createCategory(alice.token, 'Private');
      await assert.rejects(
        fixture.db.task.create({
          data: {
            userId: bob.id,
            categoryId: category.id,
            title: 'Foreign',
            durationMinutes: 10,
          },
        }),
      );
      await assert.rejects(
        fixture.db.task.create({
          data: {
            userId: alice.id,
            title: 'Invalid duration',
            durationMinutes: 0,
          },
        }),
      );
      await assert.rejects(
        fixture.db.task.create({
          data: {
            userId: alice.id,
            title: 'Invalid interval',
            durationMinutes: 10,
            scheduledAt: new Date('2026-09-10T09:00:00Z'),
          },
        }),
      );
      await assert.rejects(
        fixture.db.userPreference.create({
          data: {
            userId: alice.id,
            type: 'PREFERRED_WINDOW',
            daysOfWeek: [1],
          },
        }),
      );
      assert.equal(
        await fixture.db.task.count({
          where: { userId: { in: [alice.id, bob.id] } },
        }),
        0,
      );
    },
  );
}
