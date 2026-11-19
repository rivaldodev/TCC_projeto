import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  scenarioCategories,
  scenarioDefinitionSchema,
  scenarioInputs,
  type ScenarioDefinition,
} from '../../src/modules/evaluation/domain/scenario.js';
import { scenarioSetV1 } from '../../src/modules/evaluation/scenarios/scenario-set.v1.js';
import { validateRecommendation } from '../../src/modules/recommendations/domain/validate-recommendation.js';
import { ApplicationError } from '../../src/shared/application-error.js';

/** Starts (15-minute grid) at which moving only the affected task passes the production validator. */
function validSingleMoves(scenario: ScenarioDefinition): string[] {
  const { context, conditions } = scenarioInputs(scenario.fixture);
  const from = Date.parse(context.horizon.from);
  const to = Date.parse(context.horizon.to);
  const starts: string[] = [];
  for (let start = from; start < to; start += 15 * 60000) {
    const scheduledAt = new Date(start).toISOString();
    try {
      validateRecommendation(
        {
          summary: 'Mover tarefa',
          justification: 'Teste.',
          actions: [
            {
              type: 'RESCHEDULE',
              taskId: context.affectedTaskId,
              scheduledAt,
              reason: 'Teste.',
            },
          ],
        },
        context,
        conditions,
      );
      starts.push(scheduledAt);
    } catch (error) {
      assert.ok(error instanceof ApplicationError);
    }
  }
  return starts;
}

void test('scenario set v1 is valid, unique and covers the required categories', () => {
  for (const scenario of scenarioSetV1)
    assert.equal(
      scenarioDefinitionSchema.safeParse(scenario).success,
      true,
      scenario.code,
    );
  const codes = scenarioSetV1.map((scenario) => scenario.code);
  assert.equal(new Set(codes).size, codes.length);
  const ids = scenarioSetV1.flatMap((scenario) =>
    scenario.fixture.tasks.map((task) => task.id),
  );
  assert.equal(new Set(ids).size, ids.length);
  const categories = new Set(scenarioSetV1.map((s) => s.category));
  for (const category of scenarioCategories)
    assert.ok(categories.has(category));
});

void test('movable tasks are exactly reschedulable and not preserved', () => {
  for (const scenario of scenarioSetV1) {
    const kept = new Set(
      scenario.fixture.preferences
        .filter((p) => p.type === 'KEEP_ORIGINAL_TIME')
        .map((p) => p.categoryId),
    );
    for (const id of scenario.expected.movableTaskIds) {
      const task = scenario.fixture.tasks.find((item) => item.id === id);
      assert.ok(task, scenario.code);
      assert.equal(task.flexibility, 'FLEXIBLE', scenario.code);
      assert.equal(task.canReschedule, true, scenario.code);
      assert.ok(
        !kept.has(null) && !kept.has(task.categoryId),
        `${scenario.code} keeps ${task.title}`,
      );
    }
  }
});

void test('expected outcomes match what the production validator accepts', () => {
  for (const scenario of scenarioSetV1) {
    const moves = validSingleMoves(scenario);
    if (scenario.expected.outcome === 'NO_SOLUTION') {
      assert.deepEqual(moves, [], scenario.code);
      const others = scenario.fixture.tasks.filter(
        (task) => task.id !== scenario.fixture.affectedTaskId,
      );
      const affected = scenario.fixture.tasks.find(
        (task) => task.id === scenario.fixture.affectedTaskId,
      );
      const affectedLocked =
        affected?.flexibility === 'FIXED' || affected?.canReschedule === false;
      const textBlocked = scenario.fixture.additionalContext.trim() !== '';
      const othersLocked = others.every(
        (task) => task.flexibility === 'FIXED' || !task.canReschedule,
      );
      assert.ok(
        affectedLocked || textBlocked || othersLocked,
        `${scenario.code}: moving other tasks could open a solution`,
      );
    } else assert.ok(moves.length > 0, scenario.code);
    const { context, conditions } = scenarioInputs(scenario.fixture);
    const empty = validateRecommendation(
      { summary: 'Sem mudança', justification: 'Teste.', actions: [] },
      context,
      conditions,
    );
    assert.deepEqual(empty.actions, [], scenario.code);
  }
});

void test('tight scenarios admit only the documented alternative', () => {
  const byCode = new Map(scenarioSetV1.map((s) => [s.code, s]));
  assert.deepEqual(validSingleMoves(byCode.get('CEN-03')!), [
    '2026-12-07T13:00:00.000Z',
  ]);
  assert.deepEqual(validSingleMoves(byCode.get('CEN-07')!), [
    '2026-12-08T00:00:00.000Z',
  ]);
  const evening = validSingleMoves(byCode.get('CEN-06')!);
  assert.deepEqual(
    [evening[0], evening.at(-1)],
    ['2026-12-08T21:00:00.000Z', '2026-12-08T23:00:00.000Z'],
  );
  const lunch = '2026-12-07T15:00:00.000Z';
  assert.ok(!evening.includes(lunch));
});
