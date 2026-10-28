import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { RecommendationProcessingStore } from '../../src/modules/recommendations/persistence/processing-store.js';
import { RecommendationOutboxPublisher } from '../../src/modules/recommendations/application/outbox-publisher.js';
import { createCoreDatabase } from '../fixtures/core-database.js';

void test(
  'processing claims and publication recover safely in isolated PostgreSQL',
  { timeout: 60000 },
  async (t) => {
    const fixture = await createCoreDatabase();
    t.after(() => fixture.close());
    const { db } = fixture;
    const user = await db.user.create({
      data: {
        name: 'Worker fixture',
        timezone: 'UTC',
        apiTokenHash: randomUUID().replaceAll('-', '').repeat(2),
      },
    });
    const task = await db.task.create({
      data: { userId: user.id, title: 'Artificial task', durationMinutes: 30 },
    });
    async function request() {
      return db.recommendationRequest.create({
        data: {
          userId: user.id,
          affectedTaskId: task.id,
          horizonFrom: new Date('2026-11-01T00:00:00Z'),
          horizonTo: new Date('2026-11-02T00:00:00Z'),
          idempotencyKey: randomUUID(),
          inputHash: 'a'.repeat(64),
          outbox: { create: {} },
        },
      });
    }
    const store = new RecommendationProcessingStore(db);
    await t.test(
      'only one consumer owns a live claim and expired claims are fenced',
      async () => {
        const row = await request();
        const claims = await Promise.all([
          store.claim(row.id, 10000, 3),
          store.claim(row.id, 10000, 3),
        ]);
        const claim = claims.find((value) => value !== null);
        assert.ok(claim);
        assert.equal(claims.filter(Boolean).length, 1);
        await db.recommendationRequest.update({
          where: { id: row.id },
          data: { processingLeaseUntil: new Date(0) },
        });
        const recovered = await store.claim(row.id, 10000, 3);
        assert.ok(recovered);
        assert.notEqual(recovered.processingToken, claim.processingToken);
        assert.equal(recovered.attempts, 2);
        assert.equal(await store.fail(claim, 'LLM_TIMEOUT', false), false);
        assert.equal(
          await store.fail(recovered, 'LLM_INVALID_RESPONSE', false),
          true,
        );
        assert.equal(await store.claim(row.id, 10000, 3), null);
      },
    );
    await t.test(
      'confirmed publication, failure and abandoned claims are recoverable',
      async () => {
        const row = await request();
        const published: string[] = [];
        const publisher = new RecommendationOutboxPublisher(
          db,
          { pollMs: 20, leaseMs: 10000, recoveryMs: 60000 },
          (id) => {
            published.push(id);
            return Promise.resolve();
          },
        );
        await publisher.tick();
        assert.ok(published.includes(row.id));
        assert.ok(
          (
            await db.recommendationOutbox.findUniqueOrThrow({
              where: { requestId: row.id },
            })
          ).publishedAt,
        );
        const abandoned = await request();
        await db.recommendationOutbox.update({
          where: { requestId: abandoned.id },
          data: { claimToken: randomUUID(), leaseUntil: new Date(0) },
        });
        await publisher.tick();
        assert.ok(published.includes(abandoned.id));
        const failure = await request();
        const failing = new RecommendationOutboxPublisher(
          db,
          { pollMs: 20, leaseMs: 10000, recoveryMs: 60000 },
          () => Promise.reject(new Error('sensitive detail')),
        );
        await failing.tick();
        const outbox = await db.recommendationOutbox.findUniqueOrThrow({
          where: { requestId: failure.id },
        });
        assert.equal(outbox.publishedAt, null);
        assert.equal(outbox.claimToken, null);
        assert.equal(outbox.errorCode, 'QUEUE_UNAVAILABLE');
        await db.recommendationOutbox.update({
          where: { requestId: failure.id },
          data: { availableAt: new Date(0) },
        });
        await publisher.tick();
        assert.ok(published.includes(failure.id));
      },
    );
    await t.test(
      'competing publishers and expired publication fencing tolerate duplication',
      async () => {
        const row = await request();
        const published: string[] = [];
        const send = (id: string) => {
          published.push(id);
          return Promise.resolve();
        };
        const settings = { pollMs: 20, leaseMs: 10000, recoveryMs: 60000 };
        const first = new RecommendationOutboxPublisher(db, settings, send);
        const second = new RecommendationOutboxPublisher(db, settings, send);
        await Promise.all([first.tick(), second.tick()]);
        assert.equal(published.filter((id) => id === row.id).length, 1);
        const stale = await request();
        const replacementToken = randomUUID();
        const replaced = new RecommendationOutboxPublisher(
          db,
          settings,
          async (id) => {
            if (id === stale.id)
              await db.recommendationOutbox.update({
                where: { requestId: id },
                data: {
                  claimToken: replacementToken,
                  leaseUntil: new Date(Date.now() + 10000),
                },
              });
          },
        );
        await replaced.tick();
        const pending = await db.recommendationOutbox.findUniqueOrThrow({
          where: { requestId: stale.id },
        });
        assert.equal(pending.publishedAt, null);
        assert.equal(pending.claimToken, replacementToken);
        await db.recommendationOutbox.update({
          where: { requestId: stale.id },
          data: { leaseUntil: new Date(0) },
        });
        await first.tick();
        assert.ok(
          (
            await db.recommendationOutbox.findUniqueOrThrow({
              where: { requestId: stale.id },
            })
          ).publishedAt,
        );
      },
    );
    await t.test(
      'lost publications and expired workers requeue, while live workers do not',
      async () => {
        const row = await request();
        const published: string[] = [];
        const publisher = new RecommendationOutboxPublisher(
          db,
          { pollMs: 20, leaseMs: 10000, recoveryMs: 60000 },
          (id) => {
            published.push(id);
            return Promise.resolve();
          },
        );
        await publisher.tick();
        await db.recommendationOutbox.update({
          where: { requestId: row.id },
          data: { publishedAt: new Date(0) },
        });
        await publisher.tick();
        assert.equal(published.filter((id) => id === row.id).length, 2);
        const claim = await store.claim(row.id, 10000, 3);
        assert.ok(claim);
        await db.recommendationOutbox.update({
          where: { requestId: row.id },
          data: { publishedAt: new Date(0) },
        });
        await publisher.tick();
        assert.equal(published.filter((id) => id === row.id).length, 2);
        await db.recommendationRequest.update({
          where: { id: row.id },
          data: { processingLeaseUntil: new Date(0) },
        });
        await publisher.tick();
        assert.equal(published.filter((id) => id === row.id).length, 3);
      },
    );
  },
);
