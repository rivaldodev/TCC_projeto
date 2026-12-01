import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  integrityIssues,
  subjectOf,
  summarize,
  toHistoryRecord,
  type HistoryRow,
} from '../../src/modules/history/export-record.js';

const userId = '11111111-1111-4111-8111-111111111111';
const at = new Date('2026-11-19T14:27:45.000Z');

function interaction(
  attempt: number,
  overrides: Partial<HistoryRow['interactions'][number]> = {},
): HistoryRow['interactions'][number] {
  return {
    id: `00000000-0000-4000-8000-00000000000${attempt}`,
    requestId: '22222222-2222-4222-8222-222222222222',
    userId,
    attempt,
    model: 'gemma4',
    modelVersion: { buildInfo: 'b1' },
    promptVersion: 'task-recommendation-v3',
    validationVersion: 'recommendation-validation-v1',
    parameters: { temperature: 0.2, messagesSha256: 'abc' },
    runtime: 'Bun 1.4.2',
    hardware: { arch: 'x64' },
    input: { tasks: [{ title: 'Consulta médica privada' }] },
    output: { summary: 'Mover consulta' },
    rawOutput: '{"summary":"Mover consulta"}',
    structurallyValid: true,
    semanticallyValid: true,
    latencyMs: 53419,
    promptTokens: 548,
    completionTokens: 148,
    errorCode: null,
    startedAt: at,
    finishedAt: new Date(at.getTime() + 53419),
    ...overrides,
  };
}

function row(overrides: Partial<HistoryRow> = {}): HistoryRow {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    userId,
    kind: 'REORGANIZE',
    affectedTaskId: '33333333-3333-4333-8333-333333333333',
    status: 'COMPLETED',
    horizonFrom: at,
    horizonTo: new Date(at.getTime() + 43200000),
    unavailable: [],
    additionalContext: 'tenho consulta médica',
    idempotencyKey: 'secret-idempotency-key',
    inputHash: 'f'.repeat(64),
    attempts: 1,
    processingToken: null,
    processingLeaseUntil: null,
    errorCode: null,
    createdAt: at,
    updatedAt: at,
    completedAt: at,
    interactions: [interaction(1)],
    recommendation: {
      id: '44444444-4444-4444-8444-444444444444',
      requestId: '22222222-2222-4222-8222-222222222222',
      userId,
      contextSnapshot: { tasks: [{ title: 'Consulta médica privada' }] },
      proposal: { summary: 'Mover consulta' },
      validatedActions: [{ taskId: '33333333-3333-4333-8333-333333333333' }],
      validationVersion: 'recommendation-validation-v1',
      createdAt: at,
      decision: {
        recommendationId: '44444444-4444-4444-8444-444444444444',
        userId,
        decision: 'ACCEPTED',
        confirmed: true,
        selectedItems: [],
        createdAt: at,
      },
    },
    ...overrides,
  };
}

void test('metrics export links request, interactions, recommendation and decision without user text or secrets', () => {
  const record = toHistoryRecord(row(), { includeContent: false });
  const text = JSON.stringify(record);
  for (const hidden of [
    userId,
    'Consulta médica privada',
    'tenho consulta médica',
    'Mover consulta',
    'secret-idempotency-key',
    'f'.repeat(64),
  ])
    assert.ok(!text.includes(hidden), `leaked ${hidden}`);
  assert.equal(record.subject, subjectOf(userId));
  assert.equal(record.interactions[0]?.latencyMs, 53419);
  assert.deepEqual(record.interactions[0]?.parameters, {
    temperature: 0.2,
    messagesSha256: 'abc',
  });
  assert.equal(record.recommendation?.actionCount, 1);
  assert.deepEqual(record.decision, {
    decision: 'ACCEPTED',
    confirmed: true,
    createdAt: at.toISOString(),
  });
  const raw = '{"summary":"Mover consulta"}';
  assert.deepEqual(record.interactions[0]?.rawOutput, {
    omitted: true,
    bytes: Buffer.byteLength(raw),
    sha256: createHash('sha256').update(raw).digest('hex'),
  });
  assert.deepEqual(record.integrityIssues, []);
});

void test('content export keeps the texts needed to reproduce artificial experiments', () => {
  const record = toHistoryRecord(row(), { includeContent: true });
  assert.equal(record.additionalContext, 'tenho consulta médica');
  assert.equal(
    record.interactions[0]?.rawOutput,
    '{"summary":"Mover consulta"}',
  );
  assert.deepEqual(record.interactions[0]?.input, {
    tasks: [{ title: 'Consulta médica privada' }],
  });
  assert.ok(!JSON.stringify(record).includes('secret-idempotency-key'));
});

void test('digests are deterministic, so two exports of the same row are identical', () => {
  const first = toHistoryRecord(row(), { includeContent: false });
  const second = toHistoryRecord(row(), { includeContent: false });
  assert.deepEqual(first, second);
  assert.notEqual(subjectOf(userId), subjectOf(userId.replace('1', '2')));
});

void test('integrity checks flag broken links between request, attempts and decision', () => {
  assert.deepEqual(
    integrityIssues(
      row({
        attempts: 1,
        interactions: [interaction(1), interaction(3)],
      }),
    ).sort(),
    ['INTERACTION_ATTEMPT_GAP', 'MORE_INTERACTIONS_THAN_ATTEMPTS'].sort(),
  );
  assert.deepEqual(integrityIssues(row({ recommendation: null })), [
    'COMPLETED_WITHOUT_RECOMMENDATION',
  ]);
  const base = row();
  assert.ok(base.recommendation?.decision);
  assert.deepEqual(
    integrityIssues({
      ...base,
      interactions: [
        interaction(1, { structurallyValid: true, semanticallyValid: false }),
      ],
      recommendation: {
        ...base.recommendation,
        decision: { ...base.recommendation.decision, confirmed: false },
      },
    }).sort(),
    [
      'ACCEPTED_WITHOUT_CONFIRMATION',
      'RECOMMENDATION_WITHOUT_VALID_INTERACTION',
    ].sort(),
  );
  assert.deepEqual(
    integrityIssues(
      row({
        status: 'FAILED',
        errorCode: 'LLM_TIMEOUT',
        recommendation: null,
        interactions: [
          interaction(1, {
            output: null,
            rawOutput: null,
            structurallyValid: null,
            semanticallyValid: null,
            errorCode: 'LLM_TIMEOUT',
          }),
        ],
      }),
    ),
    [],
  );
});

void test('summary counts every linked entity and the records with issues', () => {
  const records = [
    toHistoryRecord(row(), { includeContent: false }),
    toHistoryRecord(row({ recommendation: null }), { includeContent: false }),
  ];
  assert.deepEqual(summarize(records), {
    requests: 2,
    interactions: 2,
    recommendations: 1,
    decisions: 1,
    recordsWithIntegrityIssues: 1,
  });
});
