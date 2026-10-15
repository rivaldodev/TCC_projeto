import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { connect, type Channel } from 'amqplib';
import { RabbitSession } from '../../src/infrastructure/rabbitmq/session.js';
import {
  queueNames,
  type QueueSettings,
} from '../../src/infrastructure/rabbitmq/contracts.js';
import { readConfig } from '../../src/shared/config.js';
import { buildApp } from '../../src/server/app.js';
import { registerMessaging } from '../../src/server/messaging.js';

void test(
  'real RabbitMQ confirms delivery, retries, quarantines poison messages and requeues interrupted work in an isolated namespace',
  { timeout: 30000 },
  async (t) => {
    const config = readConfig(process.env);
    const prefix = `phase4-test-${randomUUID()}`;
    assert.match(prefix, /^phase4-test-[a-f0-9-]{36}$/);
    assert.notEqual(prefix, config.RABBITMQ_PREFIX);
    const settings: QueueSettings = {
      url: config.RABBITMQ_URL,
      prefix,
      timeoutMs: 3000,
      retryDelayMs: 20,
      maxAttempts: 3,
      reconnectMs: 100,
      shutdownMs: 1000,
    };
    const names = queueNames(prefix);
    const admin = await connect(settings.url, { timeout: 3000 });
    admin.on('error', () => undefined);
    const inspector = await admin.createChannel();
    inspector.on('error', () => undefined);
    const sessions: RabbitSession[] = [];
    t.after(async () => {
      try {
        for (const session of sessions) await session.close();
        for (const queue of [names.queue, names.deadQueue])
          await inspector.deleteQueue(queue);
        for (const exchange of [names.exchange, names.deadExchange])
          await inspector.deleteExchange(exchange);
      } finally {
        await admin.close();
      }
    });
    const session = () => {
      const value = new RabbitSession(settings, () => undefined);
      sessions.push(value);
      return value;
    };
    await t.test(
      'server lifecycle starts the transport without consuming recommendations before phase 6',
      async () => {
        const up = () => Promise.resolve();
        const app = buildApp(
          { ...config, LOG_LEVEL: 'silent' },
          { postgres: up, redis: up, rabbitmq: up },
        );
        const runtime = registerMessaging(app, {
          ...config,
          RABBITMQ_ENABLED: true,
          RABBITMQ_PREFIX: prefix,
        });
        assert.ok(runtime);
        try {
          await app.ready();
          assert.equal((await app.inject('/health/live')).statusCode, 200);
          const requestId = randomUUID();
          await until(async () => {
            try {
              await runtime.publish(requestId);
              return true;
            } catch {
              return false;
            }
          });
          assert.equal(
            (await inspector.checkQueue(names.queue)).consumerCount,
            0,
          );
          assert.equal(
            (await take(inspector, names.queue)).properties.messageId,
            requestId,
          );
        } finally {
          await app.close();
        }
        await assert.rejects(
          runtime.publish(randomUUID()),
          /QUEUE_UNAVAILABLE/,
        );
      },
    );
    await t.test('successful processing and bounded retries', async () => {
      const attempts: number[] = [];
      const consumer = session();
      await consumer.open((job) => {
        attempts.push(job.attempt);
        return job.attempt < 3
          ? Promise.reject(new Error('fixture transient failure'))
          : Promise.resolve();
      });
      await consumer.publish(randomUUID());
      await until(
        async () =>
          attempts.length === 3 &&
          (await inspector.checkQueue(names.queue)).messageCount === 0,
      );
      assert.deepEqual(attempts, [1, 2, 3]);
      await consumer.close();
    });
    await t.test(
      'terminal failure is persisted in the isolated failed queue',
      async () => {
        const consumer = session();
        await consumer.open(() =>
          Promise.reject(new Error('fixture permanent failure')),
        );
        const requestId = randomUUID();
        await consumer.publish(requestId);
        const message = await take(inspector, names.deadQueue);
        const body: unknown = JSON.parse(message.content.toString('utf8'));
        assert.deepEqual(body, {
          version: 1,
          recommendationRequestId: requestId,
          attempt: 3,
        });
        await consumer.close();
      },
    );
    await t.test('invalid JSON never reaches the handler', async () => {
      let calls = 0;
      const consumer = session();
      await consumer.open(() => {
        calls++;
        return Promise.resolve();
      });
      const producer = await admin.createConfirmChannel();
      producer.on('error', () => undefined);
      try {
        producer.publish(
          names.exchange,
          'request',
          Buffer.from('invalid-json'),
          {
            contentType: 'application/json',
            persistent: true,
            messageId: randomUUID(),
          },
        );
        await producer.waitForConfirms();
        const failed = await take(inspector, names.deadQueue);
        assert.equal(failed.content.toString(), 'invalid-json');
        assert.equal(calls, 0);
      } finally {
        await producer.close();
        await consumer.close();
      }
    });
    await t.test(
      'interrupted deliveries remain available and are redelivered',
      async () => {
        let started = false;
        const interrupted = session();
        await interrupted.open((_job, signal) => {
          started = true;
          return delay(10000, undefined, { signal });
        });
        const requestId = randomUUID();
        await interrupted.publish(requestId);
        await until(() => Promise.resolve(started));
        await interrupted.close();
        const redelivery = await take(inspector, names.queue);
        assert.equal(redelivery.properties.messageId, requestId);
        assert.equal(redelivery.fields.redelivered, true);
      },
    );
  },
);

async function until(predicate: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await predicate()) return;
    await delay(20);
  }
  throw new Error('RABBITMQ_INTEGRATION_TIMEOUT');
}

async function take(channel: Channel, queue: string) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const message = await channel.get(queue, { noAck: true });
    if (message) return message;
    await delay(20);
  }
  throw new Error('RABBITMQ_MESSAGE_TIMEOUT');
}
