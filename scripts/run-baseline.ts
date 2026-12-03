import { Temporal } from '@js-temporal/polyfill';
import { scenarioInputs } from '../src/modules/evaluation/domain/scenario.js';
import {
  scenarioSetV1,
  scenarioSetV1Version,
} from '../src/modules/evaluation/scenarios/scenario-set.v1.js';
import {
  candidateSlots,
  candidateSlotsVersion,
} from '../src/modules/recommendations/domain/candidate-slots.js';
import { validateRecommendation } from '../src/modules/recommendations/domain/validate-recommendation.js';
import { ApplicationError } from '../src/shared/application-error.js';

/**
 * Baseline without a model: same scenarios and candidate slots as the v6 reorganization, but the
 * choice is a fixed rule (the earliest candidate). Deterministic, so one run per scenario. It
 * reads no database and calls no LLM; the proposal still goes through the production validator.
 */
const rule = 'first-candidate-v1';

const rows = scenarioSetV1.map((scenario) => {
  const { context, conditions } = scenarioInputs(scenario.fixture);
  const slots = candidateSlots(context, conditions);
  const chosen = slots[0];
  let outcome: 'ACTIONS' | 'NO_ACTION' | 'REJECTED' = 'NO_ACTION';
  if (chosen) {
    try {
      validateRecommendation(
        {
          summary: 'Regra',
          justification: 'Regra',
          actions: [
            {
              type: 'RESCHEDULE',
              taskId: context.affectedTaskId,
              scheduledAt: Temporal.Instant.from(chosen.scheduledAt).toString(),
              reason: 'Regra',
            },
          ],
        },
        context,
        conditions,
      );
      outcome = 'ACTIONS';
    } catch (error) {
      if (!(error instanceof ApplicationError)) throw error;
      outcome = 'REJECTED';
    }
  }
  const expected = scenario.expected.outcome;
  const matches =
    expected === 'NO_SOLUTION'
      ? outcome === 'NO_ACTION'
      : outcome === 'ACTIONS' &&
        scenario.expected.movableTaskIds.includes(context.affectedTaskId);
  return {
    scenario: scenario.code,
    category: scenario.category,
    expected,
    outcome,
    matches,
    candidates: slots.length,
    chosen: chosen?.scheduledAt ?? null,
    chosenInPreferredWindow: chosen?.inPreferredWindow ?? null,
    slots: slots.map((slot) => slot.scheduledAt),
  };
});

for (const row of rows) process.stdout.write(`${JSON.stringify(row)}\n`);
process.stdout.write(
  `${JSON.stringify({
    kind: 'baseline run',
    rule,
    scenarioSet: scenarioSetV1Version,
    candidateSlotsVersion,
    scenarios: rows.length,
    matches: rows.filter((row) => row.matches).length,
    runtime: `Bun ${process.versions.bun ?? 'unavailable'}`,
  })}\n`,
);
