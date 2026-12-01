import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Client } from 'pg';
import { createCoreDatabase } from '../fixtures/core-database.js';
import { versionedMigrations } from '../fixtures/migrations.js';

void test(
  'recommendation persistence constraints in an isolated PostgreSQL schema',
  { timeout: 60000 },
  async (t) => {
    const fixture = await createCoreDatabase();
    t.after(() => fixture.close());
    const client = new Client({
      connectionString: fixture.config.DATABASE_URL,
    });
    await client.connect();
    t.after(() => client.end());
    await client.query(
      `SET search_path TO "${fixture.config.DATABASE_SCHEMA}"`,
    );
    const tables = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema=$1 AND table_name = ANY($2)`,
      [
        fixture.config.DATABASE_SCHEMA,
        [
          'RecommendationRequest',
          'RecommendationOutbox',
          'Recommendation',
          'RecommendationDecision',
          'LlmInteraction',
        ],
      ],
    );
    assert.equal(tables.rows[0]?.count, 5);
    const { db } = fixture;
    const user = await db.user.create({
      data: {
        name: 'Schema fixture',
        timezone: 'UTC',
        apiTokenHash: 'a'.repeat(64),
      },
    });
    const other = await db.user.create({
      data: {
        name: 'Other fixture',
        timezone: 'UTC',
        apiTokenHash: 'b'.repeat(64),
      },
    });
    const task = await db.task.create({
      data: { userId: user.id, title: 'Preserved task', durationMinutes: 30 },
    });
    const fields = {
      userId: user.id,
      affectedTaskId: task.id,
      horizonFrom: new Date('2026-11-01T00:00:00Z'),
      horizonTo: new Date('2026-11-02T00:00:00Z'),
      idempotencyKey: 'fixture-key',
      inputHash: 'c'.repeat(64),
    };
    const request = await db.recommendationRequest.create({
      data: { ...fields, outbox: { create: {} } },
    });
    await t.test(
      'idempotency and task ownership are enforced by the database',
      async () => {
        await assert.rejects(
          db.recommendationRequest.create({ data: fields }),
          { code: 'P2002' },
        );
        await assert.rejects(
          db.recommendationRequest.create({
            data: { ...fields, userId: other.id },
          }),
          { code: 'P2003' },
        );
        const outcomes = await Promise.allSettled(
          [1, 2].map(() =>
            db.recommendationRequest.create({
              data: { ...fields, idempotencyKey: 'concurrent' },
            }),
          ),
        );
        assert.equal(
          outcomes.filter((result) => result.status === 'fulfilled').length,
          1,
        );
        const rejected = outcomes.find(
          (result) => result.status === 'rejected',
        );
        assert.ok(rejected?.status === 'rejected');
        assert.equal(Reflect.get(rejected.reason as object, 'code'), 'P2002');
      },
    );
    await t.test(
      'invalid horizon, JSON, leases and terminal states are rejected',
      async () => {
        for (const assignment of [
          '"horizonTo" = "horizonFrom"',
          '"horizonTo" = "horizonFrom" + interval \'337 hours\'',
          '"unavailable" = \'{}\'::jsonb',
          '"inputHash" = \'invalid\'',
          '"attempts" = -1',
          '"processingToken" = gen_random_uuid()',
          '"status" = \'PROCESSING\'',
          '"status" = \'COMPLETED\'',
        ])
          await assert.rejects(
            client.query(
              `UPDATE "RecommendationRequest" SET ${assignment} WHERE id=$1`,
              [request.id],
            ),
            { code: '23514' },
          );
        await assert.rejects(
          client.query(
            'UPDATE "RecommendationOutbox" SET "claimToken"=$1 WHERE "requestId"=$2',
            [randomUUID(), request.id],
          ),
          { code: '23514' },
        );
        await client.query(
          'UPDATE "RecommendationRequest" SET status=\'PROCESSING\', "processingToken"=$1, "processingLeaseUntil"=now()+interval \'3 minutes\', attempts=1 WHERE id=$2',
          [randomUUID(), request.id],
        );
        await client.query(
          'UPDATE "RecommendationRequest" SET status=\'COMPLETED\', "processingToken"=NULL, "processingLeaseUntil"=NULL, "completedAt"=now() WHERE id=$1',
          [request.id],
        );
      },
    );
    const recommendationFields = {
      requestId: request.id,
      userId: user.id,
      contextSnapshot: {},
      proposal: {},
      validatedActions: [],
      validationVersion: 'recommendation-validation-v1',
    };
    const recommendation = await db.recommendation.create({
      data: recommendationFields,
    });
    await t.test(
      'one final proposal and decision, with owner and confirmation checks',
      async () => {
        await assert.rejects(
          db.recommendation.create({ data: recommendationFields }),
          { code: 'P2002' },
        );
        await assert.rejects(
          client.query('UPDATE "Recommendation" SET "userId"=$1 WHERE id=$2', [
            other.id,
            recommendation.id,
          ]),
          { code: '23503' },
        );
        await assert.rejects(
          client.query(
            'UPDATE "Recommendation" SET "validatedActions"=\'{}\'::jsonb WHERE id=$1',
            [recommendation.id],
          ),
          { code: '23514' },
        );
        await assert.rejects(
          client.query(
            'INSERT INTO "RecommendationDecision" ("recommendationId", "userId", decision) VALUES ($1,$2,\'ACCEPTED\')',
            [recommendation.id, user.id],
          ),
          { code: '23514' },
        );
        await assert.rejects(
          client.query(
            'INSERT INTO "RecommendationDecision" ("recommendationId", "userId", decision) VALUES ($1,$2,\'REJECTED\')',
            [recommendation.id, other.id],
          ),
          { code: '23503' },
        );
        await db.recommendationDecision.create({
          data: {
            recommendationId: recommendation.id,
            userId: user.id,
            decision: 'REJECTED',
          },
        });
        await assert.rejects(
          db.recommendationDecision.create({
            data: {
              recommendationId: recommendation.id,
              userId: user.id,
              decision: 'ACCEPTED',
              confirmed: true,
            },
          }),
          { code: 'P2002' },
        );
        await assert.rejects(
          db.recommendation.delete({ where: { id: recommendation.id } }),
          { code: 'P2003' },
        );
        await assert.rejects(
          db.recommendationRequest.delete({ where: { id: request.id } }),
          { code: 'P2003' },
        );
        await assert.rejects(db.task.delete({ where: { id: task.id } }), {
          code: 'P2003',
        });
      },
    );
    await t.test(
      'interactions retain attempts and enforce owner and metric integrity',
      async () => {
        const interaction = {
          requestId: request.id,
          userId: user.id,
          attempt: 1,
          model: 'artificial-model',
          promptVersion: 'task-recommendation-v1',
          validationVersion: 'recommendation-validation-v1',
          parameters: { temperature: 0.2 },
          runtime: `Bun ${process.versions.bun}`,
          input: {},
        };
        const saved = await db.llmInteraction.create({ data: interaction });
        assert.equal(saved.structurallyValid, null);
        await assert.rejects(db.llmInteraction.create({ data: interaction }), {
          code: 'P2002',
        });
        await db.llmInteraction.create({
          data: { ...interaction, attempt: 2, errorCode: 'LLM_TIMEOUT' },
        });
        await assert.rejects(
          db.llmInteraction.create({
            data: { ...interaction, userId: other.id, attempt: 3 },
          }),
          { code: 'P2003' },
        );
        for (const assignment of [
          '"latencyMs"=-1',
          '"parameters"=\'[]\'::jsonb',
          '"semanticallyValid"=true',
          '"finishedAt"="startedAt"-interval \'1 second\'',
        ]) {
          await assert.rejects(
            client.query(
              `UPDATE "LlmInteraction" SET ${assignment} WHERE id=$1`,
              [saved.id],
            ),
            { code: '23514' },
          );
        }
        assert.equal(
          await db.llmInteraction.count({ where: { requestId: request.id } }),
          2,
        );
      },
    );
    await t.test(
      'failed request/outbox transaction rolls back completely',
      async () => {
        const id = randomUUID();
        await assert.rejects(
          db.$transaction(async (transaction) => {
            await transaction.recommendationRequest.create({
              data: { ...fields, id, idempotencyKey: 'rollback' },
            });
            await transaction.recommendationOutbox.create({
              data: { requestId: id, attempts: -1 },
            });
          }),
        );
        assert.equal(
          await db.recommendationRequest.findUnique({ where: { id } }),
          null,
        );
        assert.equal(
          await db.recommendationOutbox.findUnique({
            where: { requestId: id },
          }),
          null,
        );
        assert.deepEqual(
          await db.task.findUniqueOrThrow({ where: { id: task.id } }),
          task,
        );
      },
    );
    await fixture.migrate();
    const migrations = await client.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL',
    );
    assert.equal(
      migrations.rows[0]?.count,
      (await versionedMigrations()).length,
    );
    await t.test('upgrade SQL preserves existing core rows', async () => {
      const schema = `${fixture.config.DATABASE_SCHEMA}_upgrade`;
      assert.match(schema, /^task_core_test_[a-f0-9]{32}_upgrade$/);
      assert.notEqual(schema, process.env.DATABASE_SCHEMA);
      await client.query(`CREATE SCHEMA "${schema}"`);
      try {
        await client.query(`SET search_path TO "${schema}"`);
        await client.query(
          await readFile(
            'prisma/migrations/20260905040000_task_core/migration.sql',
            'utf8',
          ),
        );
        await client.query(
          'INSERT INTO "User" (id,name,timezone,"apiTokenHash") VALUES ($1,\'Existing\',\'UTC\',$2)',
          [user.id, 'd'.repeat(64)],
        );
        await client.query(
          'INSERT INTO "Task" (id,"userId",title,"durationMinutes","updatedAt") VALUES ($1,$2,\'Existing task\',30,now())',
          [task.id, user.id],
        );
        const before = await client.query(
          'SELECT row_to_json(t) AS value FROM "Task" t',
        );
        const usersBefore = await client.query(
          'SELECT row_to_json(u) AS value FROM "User" u',
        );
        const [initial, ...later] = await versionedMigrations();
        assert.equal(initial, '20260905040000_task_core');
        assert.ok(later.includes('20261119010000_llm_interaction_raw_output'));
        for (const name of later)
          await client.query(
            await readFile(`prisma/migrations/${name}/migration.sql`, 'utf8'),
          );
        const rawOutput = await client.query(
          `SELECT is_nullable FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'LlmInteraction' AND column_name = 'rawOutput'`,
          [schema],
        );
        assert.deepEqual(rawOutput.rows, [{ is_nullable: 'YES' }]);
        assert.deepEqual(
          (await client.query('SELECT row_to_json(t) AS value FROM "Task" t'))
            .rows,
          before.rows,
        );
        assert.deepEqual(
          (await client.query('SELECT row_to_json(u) AS value FROM "User" u'))
            .rows,
          // DEC-060 only adds account columns, with neutral values for existing users.
          usersBefore.rows.map((row: { value: object }) => ({
            value: {
              ...row.value,
              username: null,
              passwordHash: null,
              hobbies: [],
            },
          })),
        );
      } finally {
        await client.query('ROLLBACK');
        await client.query(
          `SET search_path TO "${fixture.config.DATABASE_SCHEMA}"`,
        );
        await client.query(`DROP SCHEMA "${schema}" CASCADE`);
      }
    });
  },
);
