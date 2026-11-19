import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildReport,
  latencySummary,
  matchesExpectation,
  outcomeOf,
  type ReportExecution,
} from '../../src/modules/evaluation/domain/report.js';
import {
  latencyFigure,
  outcomeFigure,
  renderMarkdown,
} from '../../src/modules/evaluation/presentation/report-render.js';

const movable = '0e000000-0000-4000-8000-000000000001';
const fixed = '0e000000-0000-4000-8000-000000000002';
const reschedule = {
  outcome: 'RESCHEDULE',
  movableTaskIds: [movable],
  rationale: 'Há horário livre.',
};
const noSolution = {
  outcome: 'NO_SOLUTION',
  movableTaskIds: [],
  rationale: 'Sem alternativa.',
};

function execution(overrides: Partial<ReportExecution>): ReportExecution {
  return {
    id: crypto.randomUUID(),
    scenarioCode: 'CEN-01',
    scenarioCategory: 'SIMPLE_CONFLICT',
    expected: reschedule,
    repetition: 1,
    structurallyValid: true,
    semanticallyValid: true,
    validatedActions: [{ taskId: movable }],
    errorCode: null,
    latencyMs: 1000,
    promptTokens: 800,
    completionTokens: 150,
    ...overrides,
  };
}

void test('latency summary reproduces the EXP-001 figures transcribed in dev.md', () => {
  const exp001 = [
    25321, 61471, 45926, 26817, 46259, 60359, 34745, 49712, 52380, 38070, 52457,
    51687, 30153, 46754, 25618, 50097, 30063, 29683, 27790, 27575, 47855, 45662,
    60972, 40471, 46775, 8572, 26130, 28682, 27491, 27130, 9673, 24042, 27680,
    30423, 27722, 27254, 9698, 30856, 34149, 38198, 27000, 28269, 29672, 8816,
    29702, 28166, 27744, 7347, 26554, 30983, 9663, 29484, 27597, 28019, 7398,
  ];
  assert.equal(exp001.length, 55);
  assert.deepEqual(latencySummary(exp001), {
    count: 55,
    meanMs: 32342,
    p50Ms: 29484,
    p95Ms: 54828,
    minMs: 7347,
    maxMs: 61471,
  });
  assert.deepEqual(latencySummary([null]), {
    count: 0,
    meanMs: null,
    p50Ms: null,
    p95Ms: null,
    minMs: null,
    maxMs: null,
  });
});

void test('outcomes and expectation follow the protocol rule', () => {
  const valid = execution({});
  const empty = execution({ validatedActions: [] });
  const rejected = execution({
    semanticallyValid: false,
    validatedActions: null,
    errorCode: 'RECOMMENDATION_CONFLICT',
  });
  const failed = execution({
    structurallyValid: false,
    semanticallyValid: null,
    validatedActions: null,
    errorCode: 'LLM_INVALID_RESPONSE',
  });
  assert.deepEqual([valid, empty, rejected, failed].map(outcomeOf), [
    'ACTIONS',
    'NO_ACTION',
    'REJECTED',
    'FAILED',
  ]);
  assert.equal(matchesExpectation(valid), true);
  assert.equal(matchesExpectation(empty), false);
  assert.equal(
    matchesExpectation(execution({ validatedActions: [{ taskId: fixed }] })),
    false,
  );
  assert.equal(
    matchesExpectation(
      execution({ expected: noSolution, validatedActions: [] }),
    ),
    true,
  );
  assert.equal(matchesExpectation(execution({ expected: noSolution })), false);
});

void test('the report aggregates by scenario, code, repetition and rubric', () => {
  const a = execution({ repetition: 1, latencyMs: 10000 });
  const b = execution({
    repetition: 2,
    latencyMs: 30000,
    semanticallyValid: false,
    validatedActions: null,
    errorCode: 'RECOMMENDATION_CONFLICT',
  });
  const c = execution({
    scenarioCode: 'CEN-04',
    scenarioCategory: 'FIXED_TASK',
    expected: noSolution,
    validatedActions: [],
    latencyMs: 5000,
  });
  const report = buildReport(
    'EXP-001',
    [b, c, a],
    [
      {
        resultId: a.id,
        evaluator: 'Avaliador',
        rubricVersion: 'rubric-v1',
        adequacy: 2,
        coherence: 1,
        utility: 0,
      },
    ],
  );
  assert.equal(report.total.executions, 3);
  assert.equal(report.total.matchesExpectation, 2);
  assert.equal(report.total.proposedConflicts, 1);
  assert.deepEqual(report.total.errorCodes, { RECOMMENDATION_CONFLICT: 1 });
  assert.deepEqual(report.total.outcomes, {
    ACTIONS: 1,
    NO_ACTION: 1,
    REJECTED: 1,
    FAILED: 0,
  });
  assert.deepEqual(report.total.rubric, {
    evaluated: 1,
    adequacy: 2,
    coherence: 1,
    utility: 0,
    utilityDistribution: [1, 0, 0],
  });
  const [cen01, cen04] = report.byScenario;
  assert.equal(cen01?.scenario, 'CEN-01');
  assert.deepEqual(
    cen01?.perRepetition.map((r) => [r.repetition, r.outcome, r.matches]),
    [
      [1, 'ACTIONS', true],
      [2, 'REJECTED', false],
    ],
  );
  assert.equal(cen01?.latency.p50Ms, 20000);
  assert.equal(cen04?.expected, 'NO_SOLUTION');
  assert.equal(cen04?.rubric.evaluated, 0);
  assert.deepEqual(
    report.byRepetition.map((r) => [r.repetition, r.latency.count]),
    [
      [1, 2],
      [2, 1],
    ],
  );

  const markdown = renderMarkdown(report);
  assert.match(markdown, /\| Desfecho igual ao esperado \| 2 \(66,7%\) \|/);
  assert.match(
    markdown,
    /\| CEN-01 \| SIMPLE_CONFLICT \| RESCHEDULE \| 1\/2 \|/,
  );
  for (const svg of [outcomeFigure(report), latencyFigure(report)]) {
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.match(svg, /CEN-04/);
    assert.doesNotMatch(svg, /NaN|undefined/);
  }
});
