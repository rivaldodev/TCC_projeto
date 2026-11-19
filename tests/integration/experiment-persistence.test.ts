import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from 'pg';
import { PrismaExperimentRepository } from '../../src/modules/evaluation/persistence/prisma-experiment-repository.js';
import type { ExperimentResultInput } from '../../src/modules/evaluation/domain/result.js';
import { createCoreDatabase } from '../fixtures/core-database.js';
import {
  scenarioTaskIds,
  testScenario,
} from '../fixtures/experiment-scenario.js';
import { serverInfoFixture } from '../fixtures/llm.js';
import { ExperimentRunner } from '../../src/modules/evaluation/application/experiment-runner.js';
import type {
  GenerationInput,
  LlmProvider,
} from '../../src/modules/llm/llm-provider.js';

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
      'the runner persists executions and resumes without rewriting',
      async () => {
        const data = {
          summary: 'Mover',
          justification: 'Livre.',
          actions: [
            {
              type: 'RESCHEDULE',
              taskId: scenarioTaskIds.affected,
              scheduledAt: '2026-12-01T23:30:00.000Z',
              reason: 'Livre.',
            },
          ],
        };
        const provider: LlmProvider = {
          healthCheck: () => Promise.resolve({ status: 'ready' }),
          getModelInfo: () => Promise.resolve({ model: 'fixture-model' }),
          getServerInfo: () => Promise.resolve(serverInfoFixture),
          generateRecommendation<T>(input: GenerationInput<T>) {
            return Promise.resolve({
              data: input.outputSchema.parse(data),
              rawContent: JSON.stringify(data),
              metric: {
                interactionId: 'fixture',
                operation: 'generation' as const,
                model: 'fixture-model',
                createdAt: new Date().toISOString(),
                latencyMs: 5,
                success: true,
              },
            });
          },
        };
        const runner = new ExperimentRunner(repository, provider, {
          model: 'fixture-model',
          timeoutMs: 5000,
        });
        const plan = {
          experimentCode: 'EXP-002',
          scenarioSetVersion: 'scenario-set-test',
          scenarios: [testScenario()],
          repetitions: 2,
        };
        await runner.run({ ...plan, repetitions: 1 });
        const summaries = await runner.run(plan);
        assert.deepEqual(
          summaries.map((summary) => summary.recorded),
          [false, true],
        );
        const rows = await repository.results('EXP-002');
        assert.deepEqual(
          rows.map((row) => [
            row.scenarioId,
            row.repetition,
            row.semanticallyValid,
          ]),
          [
            [scenario.id, 1, true],
            [scenario.id, 2, true],
          ],
        );
        assert.notEqual(rows[0]?.seed, rows[1]?.seed);
      },
    );

    await t.test(
      'human evaluations are append-only and limited to evaluable results',
      async () => {
        assert.deepEqual(
          (await repository.evaluableResults('EXP-001')).map((row) => row.id),
          [],
        );
        const evaluable = await repository.evaluableResults('EXP-002');
        assert.equal(evaluable.length, 2);
        const scores = evaluable.map((row) => ({
          resultId: row.id,
          scores: { adequacy: 2, coherence: 1, utility: 2 },
        }));
        assert.equal(
          await repository.recordEvaluations('Avaliador', 'rubric-v1', scores),
          2,
        );
        await assert.rejects(
          repository.recordEvaluations('Avaliador', 'rubric-v1', scores),
          { code: 'EXPERIMENT_EVALUATION_EXISTS' },
        );
        assert.equal(
          await repository.recordEvaluations('Outro', 'rubric-v1', scores),
          2,
        );
        await assert.rejects(
          repository.recordEvaluations('Terceiro', 'rubric-v1', [
            {
              ...scores[0]!,
              scores: { adequacy: 3, coherence: 0, utility: 0 },
            },
          ]),
        );
        const saved = await fixture.db.experimentEvaluation.findFirstOrThrow();
        for (const statement of [
          'UPDATE "ExperimentEvaluation" SET utility = 0 WHERE id = $1',
          'DELETE FROM "ExperimentEvaluation" WHERE id = $1',
        ])
          await assert.rejects(client.query(statement, [saved.id]), {
            code: 'P0001',
          });
        assert.equal(await fixture.db.experimentEvaluation.count(), 4);
      },
    );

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
