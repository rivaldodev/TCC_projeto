import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { readConfig } from '../src/shared/config.js';
import { connect } from 'amqplib';
import { z } from 'zod';
import { createCoreDatabase } from '../tests/fixtures/core-database.js';
import { buildApp } from '../src/server/app.js';
import { registerCore } from '../src/server/core.js';
import { registerRecommendations } from '../src/server/recommendations-runtime.js';
import { queueNames } from '../src/infrastructure/rabbitmq/contracts.js';
import { createApiToken, hashApiToken } from '../src/modules/auth/token.js';
import {
  historyExportVersion,
  toHistoryRecord,
} from '../src/modules/history/export-record.js';
import { loadHistory } from '../src/modules/history/history-query.js';

const original = readConfig(process.env);
assert.ok(
  original.LLM_BASE_URL && original.LLM_MODEL,
  'Configure LLM_BASE_URL and LLM_MODEL before operational verification',
);
const fixture = await createCoreDatabase();
const config = {
  ...fixture.config,
  RABBITMQ_PREFIX: `real-flow-${randomUUID()}`,
  RECOMMENDATION_RATE_PREFIX: `real-rate-${randomUUID()}`,
  RECOMMENDATION_POLL_MS: 200,
  RECOMMENDATION_MAX_ATTEMPTS: 1,
};
assert.ok(config.LLM_BASE_URL && config.LLM_MODEL);
const up = () => Promise.resolve();
const app = buildApp(config, { postgres: up, redis: up, rabbitmq: up }, false);
const runtime = registerRecommendations(app, fixture.db, config);
registerCore(app, fixture.db, config.DATABASE_SCHEMA, runtime.service);
const summary: Record<string, unknown> = {
  kind: 'operational verification, not experiment',
  runtime: process.versions.bun,
  model: config.LLM_MODEL,
  promptVersion: 'task-recommendation-v3',
  validationVersion: 'recommendation-validation-v1',
  decodingSchemaVersion: 'recommendation-decoding-v1',
  timeoutMs: config.LLM_TIMEOUT,
  maxTokens: config.LLM_MAX_TOKENS,
  temperature: config.LLM_TEMPERATURE,
};
try {
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const token = createApiToken();
  const user = await fixture.db.user.create({
    data: {
      name: 'Artificial operational fixture',
      timezone: 'UTC',
      apiTokenHash: hashApiToken(token),
    },
  });
  const from = new Date();
  from.setUTCDate(from.getUTCDate() + 1);
  from.setUTCHours(7, 0, 0, 0);
  const to = new Date(from.getTime() + 12 * 3600000);
  const originalStart = new Date(from.getTime() + 2 * 3600000);
  const originalEnd = new Date(originalStart.getTime() + 3600000);
  const task = await fixture.db.task.create({
    data: {
      userId: user.id,
      title: 'Revisar capítulo de metodologia',
      durationMinutes: 60,
      scheduledAt: originalStart,
      endsAt: originalEnd,
    },
  });
  async function request(method: string, path: string, body?: unknown) {
    const response = await fetch(`${address}/api${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result: unknown = await response.json();
    assert.ok(
      response.ok,
      `HTTP ${response.status}: ${JSON.stringify(result)}`,
    );
    return result;
  }
  const dto = z.object({
    id: z.uuid(),
    status: z.string(),
    errorCode: z.string().nullable(),
    recommendation: z
      .object({
        id: z.uuid(),
        actions: z.array(z.object({ taskId: z.uuid(), to: z.string() })),
      })
      .nullable(),
  });
  const started = performance.now();
  const created = dto.parse(
    await request('POST', '/recommendation-requests', {
      taskId: task.id,
      from: from.toISOString(),
      to: to.toISOString(),
      unavailable: [
        { from: originalStart.toISOString(), to: originalEnd.toISOString() },
      ],
      additionalContext: '',
      idempotencyKey: randomUUID(),
    }),
  );
  let result = created;
  const deadline = Date.now() + config.LLM_TIMEOUT + 30000;
  while (Date.now() < deadline) {
    result = dto.parse(
      await request('GET', `/recommendation-requests/${created.id}`),
    );
    if (result.status === 'COMPLETED' || result.status === 'FAILED') break;
    await delay(1000);
  }
  summary.status = result.status;
  summary.errorCode = result.errorCode;
  summary.elapsedMs = Math.round(performance.now() - started);
  const unchanged = await fixture.db.task.findUniqueOrThrow({
    where: { id: task.id },
  });
  assert.deepEqual(unchanged, task);
  summary.unchangedBeforeDecision = true;
  const interaction = await fixture.db.llmInteraction.findFirstOrThrow({
    where: { requestId: created.id },
  });
  summary.latencyMs = interaction.latencyMs;
  summary.structurallyValid = interaction.structurallyValid;
  summary.semanticallyValid = interaction.semanticallyValid;
  assert.equal(result.status, 'COMPLETED', JSON.stringify(summary));
  assert.ok(result.recommendation);
  summary.actions = result.recommendation.actions.length;
  assert.ok(
    result.recommendation.actions.length > 0,
    'Real model returned no action; application path needs another controlled scenario',
  );
  await request(
    'POST',
    `/recommendations/${result.recommendation.id}/decision`,
    { decision: 'ACCEPTED', confirmed: true },
  );
  const applied = await fixture.db.task.findUniqueOrThrow({
    where: { id: task.id },
  });
  assert.equal(applied.version, 2);
  assert.equal(
    applied.scheduledAt?.toISOString(),
    new Date(result.recommendation.actions[0]!.to).toISOString(),
  );
  assert.notEqual(
    applied.scheduledAt?.toISOString(),
    task.scheduledAt?.toISOString(),
  );
  summary.appliedOnlyAfterConfirmation = true;
  summary.outboxConfirmed = Boolean(
    (
      await fixture.db.recommendationOutbox.findUniqueOrThrow({
        where: { requestId: created.id },
      })
    ).publishedAt,
  );
  assert.equal(summary.outboxConfirmed, true);
  const [history] = (
    await loadHistory(fixture.db, { requestId: created.id })
  ).map((row) => toHistoryRecord(row, { includeContent: false }));
  const attempt = history?.interactions.at(-1);
  summary.history = {
    exportVersion: historyExportVersion,
    integrityIssues: history?.integrityIssues,
    decision: history?.decision?.decision,
    modelVersion: attempt?.modelVersion,
    messagesSha256: Boolean(
      z
        .object({ messagesSha256: z.string().length(64) })
        .safeParse(attempt?.parameters).success,
    ),
    rawOutput: attempt?.rawOutput,
    tokens: [attempt?.promptTokens, attempt?.completionTokens],
  };
  assert.deepEqual(history?.integrityIssues, []);
} finally {
  console.log(JSON.stringify(summary));
  try {
    await app.close();
    const connection = await connect(config.RABBITMQ_URL);
    try {
      const channel = await connection.createChannel();
      const names = queueNames(config.RABBITMQ_PREFIX);
      for (const queue of [names.queue, names.deadQueue])
        await channel.deleteQueue(queue);
      for (const exchange of [names.exchange, names.deadExchange])
        await channel.deleteExchange(exchange);
    } finally {
      await connection.close();
    }
  } finally {
    await fixture.close();
  }
}
