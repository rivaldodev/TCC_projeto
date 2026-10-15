import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { InjectOptions } from 'fastify';
import { z } from 'zod';
import { createApiToken, hashApiToken } from '../../src/modules/auth/token.js';
import { UserRepository } from '../../src/modules/users/persistence/user-repository.js';
import { buildApp } from '../../src/server/app.js';
import { registerCore } from '../../src/server/core.js';
import { createCoreDatabase } from './core-database.js';

export const idResult = z.object({ id: z.uuid() });
export const taskResult = z.object({
  id: z.uuid(),
  title: z.string(),
  version: z.number(),
  status: z.string(),
  scheduledAt: z.string().nullable(),
  endsAt: z.string().nullable(),
  categoryId: z.string().nullable(),
  durationMinutes: z.number(),
});

export async function createCoreApi(t: TestContext) {
  const fixture = await createCoreDatabase();
  const app = buildApp(
    fixture.config,
    {
      postgres: () => Promise.resolve(),
      redis: () => Promise.resolve(),
      rabbitmq: () => Promise.resolve(),
    },
    false,
  );
  t.after(async () => {
    await app.close();
    await fixture.close();
  });
  registerCore(app, fixture.db, fixture.config.DATABASE_SCHEMA);
  const users = new UserRepository(fixture.db);
  async function owner() {
    const token = createApiToken();
    const user = await users.create(
      'Integration fixture',
      'America/Fortaleza',
      hashApiToken(token),
    );
    return { ...user, token };
  }
  function request(
    token: string,
    method: NonNullable<InjectOptions['method']>,
    url: string,
    payload?: Record<string, unknown>,
  ) {
    const options: InjectOptions = {
      method,
      url,
      headers: { authorization: `Bearer ${token}` },
    };
    if (payload) options.payload = payload;
    return app.inject(options);
  }
  async function createTask(
    token: string,
    fields: Record<string, unknown> = {},
  ) {
    const response = await request(token, 'POST', '/api/tasks', {
      title: 'Task fixture',
      durationMinutes: 60,
      ...fields,
    });
    assert.equal(response.statusCode, 201, response.body);
    return taskResult.parse(response.json());
  }
  async function createCategory(token: string, name: string) {
    const response = await request(token, 'POST', '/api/categories', {
      name,
    });
    assert.equal(response.statusCode, 201, response.body);
    return idResult.parse(response.json());
  }

  return { fixture, app, owner, request, createTask, createCategory };
}
export type CoreApi = Awaited<ReturnType<typeof createCoreApi>>;
