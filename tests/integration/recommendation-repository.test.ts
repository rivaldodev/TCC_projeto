import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createCoreDatabase } from '../fixtures/core-database.js';
import { PrismaRecommendationRepository } from '../../src/modules/recommendations/persistence/prisma-recommendation-repository.js';
import {
  loadValidationConditions,
  snapshotTask,
} from '../../src/modules/recommendations/persistence/agenda-loader.js';
import { ApplicationError } from '../../src/shared/application-error.js';
import { readStoredRecommendation } from '../../src/modules/recommendations/persistence/stored-recommendation.js';
import type { RecommendationContext } from '../../src/modules/recommendations/domain/context.js';

void test(
  'recommendation repositories isolate, serialize and revalidate decisions',
  { timeout: 60000 },
  async (t) => {
    const fixture = await createCoreDatabase();
    t.after(() => fixture.close());
    const { db } = fixture;
    const repository = new PrismaRecommendationRepository(
      db,
      fixture.config.DATABASE_SCHEMA,
    );
    const base = Date.now() + 86400000;
    const from = new Date(base).toISOString();
    const to = new Date(base + 2 * 86400000).toISOString();
    async function owner() {
      return db.user.create({
        data: {
          name: 'Repository fixture',
          timezone: 'UTC',
          apiTokenHash: randomUUID().replaceAll('-', '').repeat(2),
        },
      });
    }
    const alice = await owner();
    const bob = await owner();
    async function task(userId = alice.id) {
      return db.task.create({
        data: {
          userId,
          title: 'Artificial task',
          durationMinutes: 30,
          scheduledAt: new Date(base + 3600000),
          endsAt: new Date(base + 5400000),
        },
      });
    }
    const affected = await task();
    const input = {
      taskId: affected.id,
      from,
      to,
      additionalContext: '',
      unavailable: [],
      idempotencyKey: randomUUID(),
    };
    const created = await repository.create(alice.id, input);
    await t.test(
      'request and outbox are atomic and duplicate keys return one persisted request',
      async () => {
        const requests = await Promise.all([
          repository.create(alice.id, input),
          repository.create(alice.id, input),
        ]);
        assert.deepEqual(
          requests.map((request) => request.id),
          [created.id, created.id],
        );
        assert.equal(
          await db.recommendationOutbox.count({
            where: { requestId: created.id },
          }),
          1,
        );
        await assert.rejects(
          repository.create(alice.id, {
            ...input,
            additionalContext: 'changed',
          }),
          (error) =>
            error instanceof ApplicationError &&
            error.code === 'IDEMPOTENCY_CONFLICT',
        );
        await assert.rejects(
          repository.create(bob.id, { ...input, idempotencyKey: randomUUID() }),
          (error) =>
            error instanceof ApplicationError && error.statusCode === 404,
        );
        await assert.rejects(
          repository.get(bob.id, created.id),
          (error) =>
            error instanceof ApplicationError && error.statusCode === 404,
        );
        assert.deepEqual(await repository.list(bob.id, affected.id), []);
        assert.equal(
          (await db.task.findUniqueOrThrow({ where: { id: affected.id } }))
            .version,
          1,
        );
      },
    );
    async function proposal() {
      const ownTask = await task();
      const request = await repository.create(alice.id, {
        ...input,
        taskId: ownTask.id,
        idempotencyKey: randomUUID(),
      });
      const snapshot: RecommendationContext = {
        version: 1,
        timezone: 'UTC',
        horizon: { from, to },
        affectedTaskId: ownTask.id,
        tasks: [snapshotTask(ownTask)],
        preferences: [],
        additionalContext: '',
      };
      const proposed = new Date(base + 5 * 3600000).toISOString();
      const recommendation = await db.recommendation.create({
        data: {
          requestId: request.id,
          userId: alice.id,
          contextSnapshot: JSON.parse(JSON.stringify(snapshot)) as object,
          proposal: {
            summary: 'Move artificial task',
            justification: 'Artificial fixture',
            actions: [
              {
                type: 'RESCHEDULE',
                taskId: ownTask.id,
                scheduledAt: proposed,
                reason: 'Fixture',
              },
            ],
          },
          validatedActions: [
            {
              taskId: ownTask.id,
              expectedVersion: 1,
              scheduledAt: proposed,
              endsAt: new Date(base + 5.5 * 3600000).toISOString(),
            },
          ],
          validationVersion: 'recommendation-validation-v1',
        },
      });
      await db.recommendationRequest.update({
        where: { id: request.id },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });
      return { ownTask, recommendation, request, proposed };
    }
    await t.test(
      'acceptance requires confirmation and unchanged current conditions',
      async () => {
        const value = await proposal();
        await assert.rejects(
          repository.decide(
            alice.id,
            value.recommendation.id,
            'ACCEPTED',
            false,
          ),
          (error) =>
            error instanceof ApplicationError && error.statusCode === 422,
        );
        assert.deepEqual(
          await db.task.findUniqueOrThrow({ where: { id: value.ownTask.id } }),
          value.ownTask,
        );
        await assert.rejects(
          repository.decide(bob.id, value.recommendation.id, 'ACCEPTED', true),
          (error) =>
            error instanceof ApplicationError && error.statusCode === 404,
        );
        await db.task.update({
          where: { id: value.ownTask.id },
          data: { version: 2 },
        });
        await assert.rejects(
          repository.decide(
            alice.id,
            value.recommendation.id,
            'ACCEPTED',
            true,
          ),
          (error) =>
            error instanceof ApplicationError &&
            error.code === 'RECOMMENDATION_STALE_TASK',
        );
        assert.equal(
          await db.recommendationDecision.count({
            where: { recommendationId: value.recommendation.id },
          }),
          0,
        );
        await db.task.update({
          where: { id: value.ownTask.id },
          data: { deletedAt: new Date() },
        });
      },
    );
    await t.test(
      'reject records one idempotent decision without task changes',
      async () => {
        const value = await proposal();
        assert.deepEqual(
          await repository.decide(
            alice.id,
            value.recommendation.id,
            'REJECTED',
            false,
          ),
          { decision: 'REJECTED' },
        );
        assert.deepEqual(
          await repository.decide(
            alice.id,
            value.recommendation.id,
            'REJECTED',
            false,
          ),
          { decision: 'REJECTED' },
        );
        assert.deepEqual(
          await db.task.findUniqueOrThrow({ where: { id: value.ownTask.id } }),
          value.ownTask,
        );
        await assert.rejects(
          repository.decide(
            alice.id,
            value.recommendation.id,
            'ACCEPTED',
            true,
          ),
          (error) =>
            error instanceof ApplicationError &&
            error.code === 'DECISION_CONFLICT',
        );
        await db.task.update({
          where: { id: value.ownTask.id },
          data: { deletedAt: new Date() },
        });
      },
    );
    await t.test(
      'concurrent accepts apply once and repeated acceptance stays idempotent',
      async () => {
        const value = await proposal();
        const responses = await Promise.all([
          repository.decide(
            alice.id,
            value.recommendation.id,
            'ACCEPTED',
            true,
          ),
          repository.decide(
            alice.id,
            value.recommendation.id,
            'ACCEPTED',
            true,
          ),
        ]);
        assert.deepEqual(responses, [
          { decision: 'ACCEPTED' },
          { decision: 'ACCEPTED' },
        ]);
        const saved = await db.task.findUniqueOrThrow({
          where: { id: value.ownTask.id },
        });
        assert.equal(saved.version, 2);
        assert.equal(saved.scheduledAt?.toISOString(), value.proposed);
        assert.equal(
          await db.recommendationDecision.count({
            where: { recommendationId: value.recommendation.id },
          }),
          1,
        );
        await db.task.update({
          where: { id: value.ownTask.id },
          data: { deletedAt: new Date() },
        });
      },
    );
    await t.test(
      'new conflicting tasks and malformed persisted snapshots prevent acceptance',
      async () => {
        const value = await proposal();
        const conflict = await db.task.create({
          data: {
            userId: alice.id,
            title: 'New collision',
            durationMinutes: 30,
            scheduledAt: new Date(value.proposed),
            endsAt: new Date(base + 5.5 * 3600000),
          },
        });
        await assert.rejects(
          repository.decide(
            alice.id,
            value.recommendation.id,
            'ACCEPTED',
            true,
          ),
          (error) =>
            error instanceof ApplicationError &&
            error.code === 'RECOMMENDATION_CONFLICT',
        );
        assert.deepEqual(
          await db.task.findUniqueOrThrow({ where: { id: value.ownTask.id } }),
          value.ownTask,
        );
        assert.equal(
          await db.recommendationDecision.count({
            where: { recommendationId: value.recommendation.id },
          }),
          0,
        );
        await db.task.update({
          where: { id: conflict.id },
          data: { deletedAt: new Date() },
        });
        await db.recommendation.update({
          where: { id: value.recommendation.id },
          data: { contextSnapshot: {} },
        });
        await assert.rejects(
          repository.decide(
            alice.id,
            value.recommendation.id,
            'ACCEPTED',
            true,
          ),
          (error) =>
            error instanceof ApplicationError &&
            error.code === 'RECOMMENDATION_INVALID_STORED_DATA',
        );
        await db.task.update({
          where: { id: value.ownTask.id },
          data: { deletedAt: new Date() },
        });
      },
    );
    await t.test(
      'a database failure during the second action rolls back the first action and decision',
      async () => {
        const value = await proposal();
        const second = await task();
        const parsed = readStoredRecommendation(value.recommendation);
        parsed.context.tasks.push(snapshotTask(second));
        const secondStart = new Date(base + 6 * 3600000).toISOString();
        parsed.proposal.actions.push({
          type: 'RESCHEDULE',
          taskId: second.id,
          scheduledAt: secondStart,
          reason: 'Second artificial action',
        });
        await db.recommendation.update({
          where: { id: value.recommendation.id },
          data: {
            contextSnapshot: JSON.parse(
              JSON.stringify(parsed.context),
            ) as object,
            proposal: parsed.proposal,
          },
        });
        const schema = fixture.config.DATABASE_SCHEMA;
        assert.match(schema, /^task_core_test_[a-f0-9]{32}$/);
        assert.match(second.id, /^[a-f0-9-]{36}$/);
        await db.$executeRawUnsafe(
          `CREATE FUNCTION "${schema}".fail_fixture_task_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id = '${second.id}'::uuid THEN RAISE EXCEPTION 'artificial write failure'; END IF; RETURN NEW; END $$`,
        );
        await db.$executeRawUnsafe(
          `CREATE TRIGGER fail_fixture_task_update BEFORE UPDATE ON "${schema}"."Task" FOR EACH ROW EXECUTE FUNCTION "${schema}".fail_fixture_task_update()`,
        );
        try {
          await assert.rejects(
            repository.decide(
              alice.id,
              value.recommendation.id,
              'ACCEPTED',
              true,
            ),
            /artificial write failure/,
          );
          assert.deepEqual(
            await db.task.findUniqueOrThrow({
              where: { id: value.ownTask.id },
            }),
            value.ownTask,
          );
          assert.deepEqual(
            await db.task.findUniqueOrThrow({ where: { id: second.id } }),
            second,
          );
          assert.equal(
            await db.recommendationDecision.count({
              where: { recommendationId: value.recommendation.id },
            }),
            0,
          );
        } finally {
          await db.$executeRawUnsafe(
            `DROP TRIGGER fail_fixture_task_update ON "${schema}"."Task"`,
          );
          await db.$executeRawUnsafe(
            `DROP FUNCTION "${schema}".fail_fixture_task_update()`,
          );
        }
        await db.task.updateMany({
          where: { id: { in: [value.ownTask.id, second.id] } },
          data: { deletedAt: new Date() },
        });
      },
    );
    await t.test(
      'authoritative agenda includes owner neighbors outside the model horizon and refuses truncation',
      async () => {
        const neighbor = await db.task.create({
          data: {
            userId: alice.id,
            title: 'Outside horizon',
            durationMinutes: 30,
            scheduledAt: new Date(base + 10 * 86400000),
            endsAt: new Date(base + 10 * 86400000 + 1800000),
          },
        });
        const foreign = await task(bob.id);
        const current = await loadValidationConditions(db, alice.id, []);
        assert.equal(current.agendaComplete, true);
        assert.ok(current.agenda.some((row) => row.id === neighbor.id));
        assert.ok(current.agenda.every((row) => row.id !== foreign.id));
        await db.task.createMany({
          data: Array.from({ length: 1001 }, (_, index) => ({
            userId: bob.id,
            title: `Limit ${index}`,
            durationMinutes: 1,
          })),
        });
        await assert.rejects(
          loadValidationConditions(db, bob.id, []),
          (error) =>
            error instanceof ApplicationError &&
            error.code === 'RECOMMENDATION_AGENDA_LIMIT',
        );
        await db.userPreference.createMany({
          data: Array.from({ length: 101 }, () => ({
            userId: alice.id,
            type: 'KEEP_ORIGINAL_TIME' as const,
          })),
        });
        await assert.rejects(
          loadValidationConditions(db, alice.id, []),
          (error) =>
            error instanceof ApplicationError &&
            error.code === 'RECOMMENDATION_PREFERENCE_LIMIT',
        );
      },
    );
  },
);
