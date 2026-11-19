import { z } from 'zod';
import { scenarioExpectationSchema } from './scenario.js';

/** Shape version of the aggregated report (Fase 9, passo 9.1). */
export const experimentReportVersion = 'experiment-report-v1';

export type Outcome = 'ACTIONS' | 'NO_ACTION' | 'REJECTED' | 'FAILED';

export interface ReportExecution {
  id: string;
  scenarioCode: string;
  scenarioCategory: string;
  expected: unknown;
  repetition: number;
  structurallyValid: boolean | null;
  semanticallyValid: boolean | null;
  validatedActions: unknown;
  errorCode: string | null;
  latencyMs: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
}

export interface ReportEvaluation {
  resultId: string;
  evaluator: string;
  rubricVersion: string;
  adequacy: number;
  coherence: number;
  utility: number;
}

export interface LatencySummary {
  count: number;
  meanMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  minMs: number | null;
  maxMs: number | null;
}

const actionsSchema = z.array(z.object({ taskId: z.string() }));

/** Linear interpolation between closest ranks, the method stated in dev.md for EXP-001. */
export function percentile(
  sorted: readonly number[],
  p: number,
): number | null {
  if (!sorted.length) return null;
  const rank = (sorted.length - 1) * p;
  const low = Math.floor(rank);
  const high = Math.min(low + 1, sorted.length - 1);
  const lower = sorted[low] ?? 0;
  const upper = sorted[high] ?? 0;
  return Math.round(lower + (upper - lower) * (rank - low));
}

export function latencySummary(
  values: readonly (number | null)[],
): LatencySummary {
  const sorted = values
    .filter((value): value is number => value !== null)
    .sort((left, right) => left - right);
  return {
    count: sorted.length,
    meanMs: sorted.length
      ? Math.round(
          sorted.reduce((sum, value) => sum + value, 0) / sorted.length,
        )
      : null,
    p50Ms: percentile(sorted, 0.5),
    p95Ms: percentile(sorted, 0.95),
    minMs: sorted[0] ?? null,
    maxMs: sorted.at(-1) ?? null,
  };
}

export function outcomeOf(execution: ReportExecution): Outcome {
  if (execution.semanticallyValid === true) {
    const actions = actionsSchema.safeParse(execution.validatedActions);
    return actions.success && actions.data.length ? 'ACTIONS' : 'NO_ACTION';
  }
  return execution.structurallyValid === true ? 'REJECTED' : 'FAILED';
}

/** Protocol rule (docs/experiments/protocol.v1.md, section 5). */
export function matchesExpectation(execution: ReportExecution): boolean {
  const expected = scenarioExpectationSchema.parse(execution.expected);
  const outcome = outcomeOf(execution);
  if (expected.outcome === 'NO_SOLUTION') return outcome === 'NO_ACTION';
  if (outcome !== 'ACTIONS') return false;
  const moved = actionsSchema.parse(execution.validatedActions);
  const movable = new Set(expected.movableTaskIds);
  return moved.every((action) => movable.has(action.taskId));
}

function rubricMeans(evaluations: readonly ReportEvaluation[]) {
  const mean = (key: 'adequacy' | 'coherence' | 'utility') =>
    evaluations.length
      ? Math.round(
          (evaluations.reduce((sum, item) => sum + item[key], 0) /
            evaluations.length) *
            100,
        ) / 100
      : null;
  return {
    evaluated: evaluations.length,
    adequacy: mean('adequacy'),
    coherence: mean('coherence'),
    utility: mean('utility'),
    utilityDistribution: [0, 1, 2].map(
      (score) => evaluations.filter((item) => item.utility === score).length,
    ),
  };
}

function countBy<T>(items: readonly T[], key: (item: T) => string | null) {
  const counts: Record<string, number> = {};
  for (const item of items) {
    const value = key(item);
    if (value !== null) counts[value] = (counts[value] ?? 0) + 1;
  }
  return Object.fromEntries(
    Object.entries(counts).sort(
      ([left, a], [right, b]) => b - a || left.localeCompare(right),
    ),
  );
}

function summarize(
  executions: readonly ReportExecution[],
  evaluations: readonly ReportEvaluation[],
) {
  const ids = new Set(executions.map((execution) => execution.id));
  const outcomes = countBy(executions, outcomeOf);
  return {
    executions: executions.length,
    structurallyValid: executions.filter((e) => e.structurallyValid === true)
      .length,
    semanticallyValid: executions.filter((e) => e.semanticallyValid === true)
      .length,
    outcomes: {
      ACTIONS: outcomes.ACTIONS ?? 0,
      NO_ACTION: outcomes.NO_ACTION ?? 0,
      REJECTED: outcomes.REJECTED ?? 0,
      FAILED: outcomes.FAILED ?? 0,
    },
    matchesExpectation: executions.filter(matchesExpectation).length,
    proposedConflicts: executions.filter(
      (e) => e.errorCode === 'RECOMMENDATION_CONFLICT',
    ).length,
    errorCodes: countBy(executions, (e) => e.errorCode),
    latency: latencySummary(executions.map((e) => e.latencyMs)),
    completionTokensMedian: percentile(
      executions
        .map((e) => e.completionTokens)
        .filter((value): value is number => value !== null)
        .sort((a, b) => a - b),
      0.5,
    ),
    rubric: rubricMeans(evaluations.filter((item) => ids.has(item.resultId))),
  };
}

/** Aggregates persisted executions only; nothing here calls the model or edits results. */
export function buildReport(
  experimentCode: string,
  executions: readonly ReportExecution[],
  evaluations: readonly ReportEvaluation[],
) {
  const codes = [...new Set(executions.map((e) => e.scenarioCode))].sort();
  return {
    reportVersion: experimentReportVersion,
    experimentCode,
    total: summarize(executions, evaluations),
    byScenario: codes.map((code) => {
      const items = executions.filter((e) => e.scenarioCode === code);
      return {
        scenario: code,
        category: items[0]?.scenarioCategory ?? '',
        expected: scenarioExpectationSchema.parse(items[0]?.expected).outcome,
        ...summarize(items, evaluations),
        perRepetition: items
          .sort((left, right) => left.repetition - right.repetition)
          .map((e) => ({
            repetition: e.repetition,
            outcome: outcomeOf(e),
            errorCode: e.errorCode,
            matches: matchesExpectation(e),
            latencyMs: e.latencyMs,
          })),
      };
    }),
    byRepetition: [...new Set(executions.map((e) => e.repetition))]
      .sort((a, b) => a - b)
      .map((repetition) => ({
        repetition,
        latency: latencySummary(
          executions
            .filter((e) => e.repetition === repetition)
            .map((e) => e.latencyMs),
        ),
      })),
    evaluators: [
      ...new Set(
        evaluations.map((item) => `${item.evaluator} (${item.rubricVersion})`),
      ),
    ],
  };
}

export type ExperimentReport = ReturnType<typeof buildReport>;
