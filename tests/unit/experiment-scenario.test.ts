import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  scenarioDefinitionSchema,
  scenarioInputs,
  type ScenarioDefinition,
} from '../../src/modules/evaluation/domain/scenario.js';
import { validateRecommendation } from '../../src/modules/recommendations/domain/validate-recommendation.js';
import { ApplicationError } from '../../src/shared/application-error.js';
import {
  scenarioTaskIds,
  testScenario,
} from '../fixtures/experiment-scenario.js';

function withFixture(
  change: (fixture: ScenarioDefinition['fixture']) => void,
): ScenarioDefinition {
  const scenario = structuredClone(testScenario());
  change(scenario.fixture);
  return scenario;
}

void test('a consistent scenario definition is accepted', () => {
  assert.equal(
    scenarioDefinitionSchema.safeParse(testScenario()).success,
    true,
  );
});

void test('inconsistent fixtures and expectations are rejected', () => {
  const invalid: ScenarioDefinition[] = [
    withFixture((fixture) => {
      fixture.affectedTaskId = '0e000000-0000-4000-8000-000000000099';
    }),
    withFixture((fixture) => {
      fixture.tasks[1]!.id = scenarioTaskIds.work;
    }),
    withFixture((fixture) => {
      fixture.tasks[1]!.endsAt = '2026-12-01T23:30:00.000Z';
    }),
    withFixture((fixture) => {
      fixture.tasks[1]!.deadline = '2026-12-01T22:00:00.000Z';
    }),
    withFixture((fixture) => {
      fixture.horizon.to = fixture.horizon.from;
    }),
    withFixture((fixture) => {
      fixture.timezone = 'Not/AZone';
    }),
    withFixture((fixture) => {
      fixture.unavailable = [
        { from: '2026-12-01T12:00:00.000Z', to: '2026-12-01T12:00:00.000Z' },
      ];
    }),
    testScenario({
      expected: {
        outcome: 'NO_SOLUTION',
        movableTaskIds: [scenarioTaskIds.affected],
        rationale: 'Contradiz a lista de tarefas móveis.',
      },
    }),
    testScenario({
      expected: {
        outcome: 'RESCHEDULE',
        movableTaskIds: ['0e000000-0000-4000-8000-000000000099'],
        rationale: 'Tarefa inexistente.',
      },
    }),
    testScenario({ code: 'lower-case' }),
  ];
  for (const scenario of invalid)
    assert.equal(
      scenarioDefinitionSchema.safeParse(scenario).success,
      false,
      JSON.stringify(scenario.expected),
    );
});

void test('scenario inputs feed the production validator without touching user data', () => {
  const { fixture } = testScenario();
  const { context, conditions } = scenarioInputs(fixture);
  assert.deepEqual(
    context.tasks.map((task) => task.id),
    [scenarioTaskIds.affected, scenarioTaskIds.work],
  );
  assert.deepEqual(Object.keys(context), [
    'version',
    'timezone',
    'horizon',
    'affectedTaskId',
    'tasks',
    'preferences',
    'additionalContext',
    'unavailable',
  ]);
  assert.equal(conditions.now.toISOString(), fixture.now);
  const valid = validateRecommendation(
    {
      summary: 'Mover academia',
      justification: 'Depois do trabalho há horário livre.',
      actions: [
        {
          type: 'RESCHEDULE',
          taskId: scenarioTaskIds.affected,
          scheduledAt: '2026-12-01T23:30:00.000Z',
          reason: 'Sem conflito.',
        },
      ],
    },
    context,
    conditions,
  );
  assert.equal(valid.actions.length, 1);
  assert.throws(
    () =>
      validateRecommendation(
        {
          summary: 'Mover trabalho',
          justification: 'Inválido.',
          actions: [
            {
              type: 'RESCHEDULE',
              taskId: scenarioTaskIds.work,
              scheduledAt: '2026-12-01T13:00:00.000Z',
              reason: 'Tarefa fixa.',
            },
          ],
        },
        context,
        conditions,
      ),
    ApplicationError,
  );
  fixture.tasks[0]!.title = 'Alterado depois';
  assert.notEqual(context.tasks[1]!.title, 'Alterado depois');
});
