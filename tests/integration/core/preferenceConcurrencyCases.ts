import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';
import type { TestContext } from 'node:test';
import { agendaTransaction } from '../../../src/infrastructure/database/agenda-transaction.js';
import { type CoreApi, idResult } from '../../fixtures/core-api.js';

export async function preferenceConcurrencyCases(
  t: TestContext,
  context: CoreApi,
) {
  const { fixture, owner, request, createTask } = context;
  for (const operation of ['create', 'replace', 'remove'] as const) {
    await t.test(
      `preference ${operation} waits for the owner's agenda lock`,
      async () => {
        const user = await owner();
        const other = await owner();
        const task = await createTask(user.token);
        const initial = await request(user.token, 'POST', '/api/preferences', {
          type: 'MINIMUM_GAP',
          minimumGapMinutes: 15,
        });
        assert.equal(initial.statusCode, 201);
        const { id } = idResult.parse(initial.json());
        let pending: Promise<Awaited<ReturnType<typeof request>>> | undefined;
        let settled = false;
        try {
          await agendaTransaction(
            fixture.db,
            fixture.config.DATABASE_SCHEMA,
            user.id,
            async (transaction) => {
              const [backend] = await transaction.$queryRaw<
                { pid: number }[]
              >`SELECT pg_backend_pid() AS pid`;
              assert.ok(backend);
              const mutation =
                operation === 'create'
                  ? request(user.token, 'POST', '/api/preferences', {
                      type: 'KEEP_ORIGINAL_TIME',
                    })
                  : operation === 'replace'
                    ? request(user.token, 'PUT', `/api/preferences/${id}`, {
                        type: 'MINIMUM_GAP',
                        minimumGapMinutes: 30,
                      })
                    : request(user.token, 'DELETE', `/api/preferences/${id}`);
              pending = Promise.resolve(mutation).then((response) => {
                settled = true;
                return response;
              });
              let blocked = false;
              const deadline = Date.now() + 4000;
              while (!settled && Date.now() < deadline) {
                const [state] = await fixture.db.$queryRaw<
                  { blocked: boolean }[]
                >`
              SELECT EXISTS (
                SELECT 1 FROM pg_stat_activity
                WHERE ${backend.pid}::integer = ANY(pg_blocking_pids(pid))
              ) AS blocked`;
                if (state?.blocked) {
                  blocked = true;
                  break;
                }
                await setTimeout(20);
              }
              assert.equal(
                blocked,
                true,
                'mutation must wait on the agenda transaction',
              );
              assert.equal(settled, false);
              const snapshot = await transaction.userPreference.findMany({
                where: { userId: user.id },
              });
              assert.equal(snapshot.length, 1);
              assert.equal(snapshot[0]?.minimumGapMinutes, 15);
              const unrelated = await request(
                other.token,
                'POST',
                '/api/preferences',
                { type: 'KEEP_ORIGINAL_TIME' },
              );
              assert.equal(unrelated.statusCode, 201, unrelated.body);
            },
          );
        } finally {
          // Drain the request after releasing the lock, including on assertion failure.
          if (pending) await pending;
        }
        assert.ok(pending);
        const response = await pending;
        assert.equal(
          response.statusCode,
          operation === 'create' ? 201 : operation === 'replace' ? 200 : 204,
          response.body,
        );
        const saved = await fixture.db.userPreference.findMany({
          where: { userId: user.id },
        });
        assert.equal(
          saved.length,
          operation === 'create' ? 2 : operation === 'replace' ? 1 : 0,
        );
        if (operation === 'replace')
          assert.equal(saved[0]?.minimumGapMinutes, 30);
        const unchanged = await fixture.db.task.findUniqueOrThrow({
          where: { id: task.id },
        });
        assert.equal(unchanged.version, 1);
        assert.equal(unchanged.scheduledAt, null);
      },
    );
  }
}
