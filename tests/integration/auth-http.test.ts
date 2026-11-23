import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { AccountService } from '../../src/modules/auth/account-service.js';
import { UserRepository } from '../../src/modules/users/persistence/user-repository.js';
import { buildApp } from '../../src/server/app.js';
import { registerCore } from '../../src/server/core.js';
import { ApplicationError } from '../../src/shared/application-error.js';
import { createCoreDatabase } from '../fixtures/core-database.js';

const grantSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.iso.datetime({ offset: true }),
  user: z.object({
    id: z.uuid(),
    username: z.string(),
    hobbies: z.array(z.string()),
  }),
});

void test('accounts: register, login, profile, logout and session expiry over HTTP', async (t) => {
  const fixture = await createCoreDatabase();
  let now = new Date();
  let refuse = false;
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
  const accounts = new AccountService(
    new UserRepository(fixture.db),
    {
      consume: () =>
        refuse
          ? Promise.reject(
              new ApplicationError(429, 'AUTH_RATE_LIMIT', { retryAfter: 30 }),
            )
          : Promise.resolve(),
    },
    3600000,
    () => now,
  );
  registerCore(
    app,
    fixture.db,
    fixture.config.DATABASE_SCHEMA,
    undefined,
    accounts,
  );
  const post = (url: string, payload?: object, token?: string) =>
    app.inject({
      method: 'POST',
      url,
      ...(payload ? { payload } : {}),
      ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
    });
  const registration = {
    username: 'Pessoa.Teste',
    password: 'senha-segura',
    name: 'Pessoa',
    timezone: 'America/Fortaleza',
    hobbies: ['Corrida', 'Leitura'],
  };

  const created = await post('/api/auth/register', registration);
  assert.equal(created.statusCode, 201, created.body);
  const grant = grantSchema.parse(created.json());
  assert.equal(grant.user.username, 'pessoa.teste');
  const stored = await fixture.db.user.findUniqueOrThrow({
    where: { id: grant.user.id },
    select: { passwordHash: true, hobbies: true },
  });
  assert.match(stored.passwordHash ?? '', /^scrypt\$/);
  assert.ok(!stored.passwordHash?.includes('senha-segura'));
  assert.deepEqual(stored.hobbies, ['Corrida', 'Leitura']);
  const session = await fixture.db.userSession.findFirstOrThrow({
    where: { userId: grant.user.id },
  });
  assert.notEqual(session.tokenHash, grant.token);

  const duplicate = await post('/api/auth/register', registration);
  assert.equal(duplicate.statusCode, 409);
  assert.equal(duplicate.json<{ error: string }>().error, 'USERNAME_TAKEN');

  for (const password of ['senha-errada', 'x']) {
    const wrong = await post('/api/auth/login', {
      username: 'pessoa.teste',
      password,
    });
    assert.equal(wrong.statusCode, 401);
    assert.equal(wrong.json<{ error: string }>().error, 'INVALID_CREDENTIALS');
  }
  const unknown = await post('/api/auth/login', {
    username: 'ninguem',
    password: 'senha-segura',
  });
  assert.equal(unknown.json<{ error: string }>().error, 'INVALID_CREDENTIALS');

  const logged = await post('/api/auth/login', {
    username: 'PESSOA.TESTE',
    password: 'senha-segura',
  });
  assert.equal(logged.statusCode, 200, logged.body);
  const token = grantSchema.parse(logged.json()).token;
  const auth = { authorization: `Bearer ${token}` };

  const me = await app.inject({ method: 'GET', url: '/api/me', headers: auth });
  assert.equal(me.statusCode, 200);
  assert.deepEqual(me.json<{ hobbies: string[] }>().hobbies, [
    'Corrida',
    'Leitura',
  ]);
  const tasks = await app.inject({
    method: 'GET',
    url: '/api/tasks',
    headers: auth,
  });
  assert.equal(tasks.statusCode, 200);

  const profile = await app.inject({
    method: 'PUT',
    url: '/api/me/profile',
    headers: auth,
    payload: { hobbies: ['Violão'] },
  });
  assert.equal(profile.statusCode, 200, profile.body);
  assert.deepEqual(profile.json<{ hobbies: string[] }>().hobbies, ['Violão']);
  const invalidProfile = await app.inject({
    method: 'PUT',
    url: '/api/me/profile',
    headers: auth,
    payload: { hobbies: ['ok'], name: 'outro' },
  });
  assert.equal(invalidProfile.statusCode, 400);

  const out = await post('/api/auth/logout', undefined, token);
  assert.equal(out.statusCode, 204);
  const afterLogout = await app.inject({
    method: 'GET',
    url: '/api/me',
    headers: auth,
  });
  assert.equal(afterLogout.statusCode, 401);

  now = new Date(Date.now() - 2 * 3600000);
  const stale = await post('/api/auth/login', {
    username: 'pessoa.teste',
    password: 'senha-segura',
  });
  const expired = await app.inject({
    method: 'GET',
    url: '/api/me',
    headers: {
      authorization: `Bearer ${grantSchema.parse(stale.json()).token}`,
    },
  });
  assert.equal(expired.statusCode, 401);

  refuse = true;
  const limited = await post('/api/auth/login', {
    username: 'pessoa.teste',
    password: 'senha-segura',
  });
  assert.equal(limited.statusCode, 429);
  assert.equal(limited.headers['retry-after'], '30');
  assert.equal(
    (await post('/api/auth/logout')).statusCode,
    401,
    'logout requires a session',
  );
});
