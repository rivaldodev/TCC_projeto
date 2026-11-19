import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from 'pg';
import { PrismaExperimentRepository } from '../../src/modules/evaluation/persistence/prisma-experiment-repository.js';
import type { ExperimentResultInput } from '../../src/modules/evaluation/domain/result.js';
import { createCoreDatabase } from '../fixtures/core-database.js';
import { testScenario } from '../fixtures/experiment-scenario.js';

void test(
  'experiment scenarios and results are append-only and independent of user data',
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
    const repository = new PrismaExperimentRepository(fixture.db);
    const scenario = await repository.saveScenario(testScenario());

    await t.test('saving the same scenario version is idempotent', async () => {
      const again = await repository.saveScenario(testScenario());
      assert.equal(again.id, scenario.id);
      assert.equal(again.schemaVersion, 'experiment-scenario-v1');
      await assert.rejects(
        repository.saveScenario(testScenario({ title: 'Outro título' })),
        { code: 'EXPERIMENT_SCENARIO_CHANGED' },
      );
      const next = await repository.saveScenario(
        testScenario({ version: 2, title: 'Outro título' }),
      );
      assert.notEqual(next.id, scenario.id);
    });

    const result: ExperimentResultInput = {
      experimentCode: 'EXP-001',
      scenarioId: scenario.id,
      repetition: 1,
      seed: 1234,
      model: 'artificial-model',
      modelVersion: { buildInfo: 'artificial' },
      promptVersion: 'task-recommendation-v3',
      validationVersion: 'recommendation-validation-v1',
      parameters: { temperature: 0.2, seed: 1234 },
      runtime: `Bun ${process.versions.bun}`,
      hardware: { arch: process.arch },
      input: { version: 1 },
      rawOutput: '{"summary":"s","justification":"j","actions":[]}',
      output: { summary: 's', justification: 'j', actions: [] },
      validatedActions: [],
      structurallyValid: true,
      semanticallyValid: true,
      errorCode: null,
      latencyMs: 10,
      promptTokens: 5,
      completionTokens: 3,
      startedAt: new Date('2026-12-01T09:00:00Z'),
      finishedAt: new Date('2026-12-01T09:00:01Z'),
    };
    const saved = await repository.recordResult(result);

    await t.test('a result is recorded once and never rewritten', async () => {
      await assert.rejects(repository.recordResult(result), {
        code: 'EXPERIMENT_RESULT_EXISTS',
      });
      await assert.rejects(
        repository.recordResult({ ...result, experimentCode: 'EXP-1' }),
        { code: 'EXPERIMENT_CODE_INVALID' },
      );
      for (const statement of [
        'UPDATE "ExperimentResult" SET "latencyMs" = 1 WHERE id = $1',
        'DELETE FROM "ExperimentResult" WHERE id = $1',
      ])
        await assert.rejects(client.query(statement, [saved.id]), {
          code: 'P0001',
        });
      for (const statement of [
        'UPDATE "ExperimentScenario" SET title = \'x\' WHERE id = $1',
        'DELETE FROM "ExperimentScenario" WHERE id = $1',
      ])
        await assert.rejects(client.query(statement, [scenario.id]), {
          code: 'P0001',
        });
      assert.deepEqual(
        (await repository.results('EXP-001')).map((row) => row.id),
        [saved.id],
      );
    });

    await t.test('database checks reject incoherent results', async () => {
      const failed = {
        ...result,
        repetition: 2,
        rawOutput: null,
        output: null,
        validatedActions: null,
        structurallyValid: null,
        semanticallyValid: null,
        errorCode: 'LLM_TIMEOUT',
      };
      await repository.recordResult(failed);
      for (const invalid of [
        { ...failed, repetition: 3, errorCode: null },
        { ...failed, repetition: 4, semanticallyValid: true },
        { ...failed, repetition: 5, validatedActions: [] },
        { ...failed, repetition: 6, seed: -1 },
        {
          ...failed,
          repetition: 7,
          finishedAt: new Date('2026-12-01T08:00:00Z'),
        },
      ])
        await assert.rejects(repository.recordResult(invalid));
      assert.equal(
        await fixture.db.experimentResult.count({
          where: { experimentCode: 'EXP-001' },
        }),
        2,
      );
    });

    await t.test(
      'experimental rows create no user, task or request',
      async () => {
        assert.equal(await fixture.db.user.count(), 0);
        assert.equal(await fixture.db.task.count(), 0);
        assert.equal(await fixture.db.recommendationRequest.count(), 0);
        assert.equal(await fixture.db.llmInteraction.count(), 0);
      },
    );
  },
);
