import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { parseJob } from '../../src/infrastructure/rabbitmq/contracts.js';
import { ConfirmedPublisher } from '../../src/infrastructure/rabbitmq/publisher.js';
import { handleDelivery } from '../../src/infrastructure/rabbitmq/consumer.js';
import { RabbitSession } from '../../src/infrastructure/rabbitmq/session.js';
import { RabbitRuntime } from '../../src/infrastructure/rabbitmq/runtime.js';
import {
  delivery,
  FakeConnection,
  FakeConsumer,
  FakePublisher,
  queueSettings,
  requestId,
} from '../fixtures/rabbitmq.js';

const log = () => undefined;

void test('closing a consumer releases its connection even if a handler does not cooperate with cancellation', async () => {
  const connection = new FakeConnection();
  const session = new RabbitSession(queueSettings, log, () =>
    Promise.resolve(connection),
  );
  await session.open(() => new Promise<void>(() => undefined));
  connection.consumer.callback?.(delivery());
  await session.close();
  assert.equal(connection.closed, true);
  assert.equal(connection.consumer.acks.length, 0);
});

void test('job contract rejects invented formats, excessive attempts, oversized content and mismatched IDs', () => {
  assert.equal(parseJob(delivery(), 3).recommendationRequestId, requestId);
  for (const body of [
    { version: 2, recommendationRequestId: requestId, attempt: 1 },
    { version: 1, recommendationRequestId: 'not-an-id', attempt: 1 },
    { version: 1, recommendationRequestId: requestId, attempt: 4 },
    {
      version: 1,
      recommendationRequestId: requestId,
      attempt: 1,
      command: 'execute',
    },
  ])
    assert.throws(() => parseJob(delivery(body), 3));
  const message = delivery();
  message.content = Buffer.alloc(4097);
  assert.throws(() => parseJob(message, 3));
  const mismatch = delivery();
  mismatch.properties.messageId = 'other';
  assert.throws(() => parseJob(mismatch, 3));
});

for (const mode of ['ok', 'return', 'nack', 'backpressure', 'stall'] as const) {
  void test(`confirmed publishing handles ${mode} without leaking listeners or broker errors`, async () => {
    const channel = new FakePublisher();
    channel.mode = mode;
    let invalidated = false;
    const publisher = new ConfirmedPublisher(
      channel,
      new AbortController().signal,
      20,
      () => {
        invalidated = true;
      },
    );
    const result = publisher.send('test', Buffer.from('{}'), requestId);
    if (mode === 'return' || mode === 'nack' || mode === 'stall')
      await assert.rejects(
        result,
        (error) =>
          error instanceof Error &&
          error.message.startsWith('QUEUE_') &&
          !error.message.includes('secret'),
      );
    else await result;
    assert.equal(channel.sent[0]?.options.persistent, true);
    assert.equal(channel.sent[0]?.options.mandatory, true);
    assert.equal(channel.listenerCount('return'), 0);
    assert.equal(channel.listenerCount('drain'), 0);
    assert.equal(invalidated, mode === 'stall');
  });
}

void test('successful processing acknowledges only after the handler completes', async () => {
  const channel = new FakeConsumer();
  const wire = new FakePublisher();
  const publisher = new ConfirmedPublisher(
    wire,
    new AbortController().signal,
    100,
    log,
  );
  await handleDelivery(
    delivery(),
    channel,
    publisher,
    () => {
      assert.equal(channel.acks.length, 0);
      return Promise.resolve();
    },
    queueSettings,
    new AbortController().signal,
    log,
  );
  assert.equal(channel.acks.length, 1);
  assert.equal(wire.sent.length, 0);
});

void test('failure republishes bounded attempts and sends exhausted jobs to the failed queue', async () => {
  const channel = new FakeConsumer();
  const wire = new FakePublisher();
  const signal = new AbortController().signal;
  const publisher = new ConfirmedPublisher(wire, signal, 100, log);
  const handler = () => Promise.reject(new Error('private context'));
  await handleDelivery(
    delivery(),
    channel,
    publisher,
    handler,
    queueSettings,
    signal,
    log,
  );
  assert.equal(wire.sent[0]?.exchange, 'test-queue.recommendations');
  const retry: unknown = JSON.parse(wire.sent[0]?.content.toString() ?? 'null');
  assert.deepEqual(retry, {
    version: 1,
    recommendationRequestId: requestId,
    attempt: 2,
  });
  await handleDelivery(
    delivery({ version: 1, recommendationRequestId: requestId, attempt: 3 }),
    channel,
    publisher,
    handler,
    queueSettings,
    signal,
    log,
  );
  assert.equal(wire.sent[1]?.exchange, 'test-queue.recommendations.failed');
  assert.equal(channel.acks.length, 2);
});

void test('malformed messages are quarantined without invoking the handler', async () => {
  const channel = new FakeConsumer();
  const wire = new FakePublisher();
  const signal = new AbortController().signal;
  await handleDelivery(
    delivery({ command: 'execute' }),
    channel,
    new ConfirmedPublisher(wire, signal, 100, log),
    () => {
      throw new Error('Handler must not run');
    },
    queueSettings,
    signal,
    log,
  );
  assert.equal(wire.sent[0]?.exchange, 'test-queue.recommendations.failed');
  assert.equal(channel.acks.length, 1);
});

void test('failed retry publication leaves the original unacknowledged', async () => {
  const channel = new FakeConsumer();
  const wire = new FakePublisher();
  wire.mode = 'nack';
  const signal = new AbortController().signal;
  await assert.rejects(
    handleDelivery(
      delivery(),
      channel,
      new ConfirmedPublisher(wire, signal, 100, log),
      () => Promise.reject(new Error('failure')),
      queueSettings,
      signal,
      log,
    ),
  );
  assert.equal(channel.acks.length, 0);
});

void test('shutdown aborts a pending retry without acknowledging or publishing', async () => {
  const channel = new FakeConsumer();
  const wire = new FakePublisher();
  const abort = new AbortController();
  const pending = handleDelivery(
    delivery(),
    channel,
    new ConfirmedPublisher(wire, abort.signal, 100, log),
    () => Promise.reject(new Error('failure')),
    { ...queueSettings, retryDelayMs: 1000 },
    abort.signal,
    log,
  );
  abort.abort();
  await assert.rejects(pending);
  assert.equal(channel.acks.length, 0);
  assert.equal(wire.sent.length, 0);
});

void test('session declares topology, leaves messages unconsumed without a handler and rejects unavailable publishing', async () => {
  const connection = new FakeConnection();
  const session = new RabbitSession(queueSettings, log, () =>
    Promise.resolve(connection),
  );
  await assert.rejects(session.publish(requestId), /QUEUE_UNAVAILABLE/);
  await session.open();
  assert.equal(connection.consumer.callback, undefined);
  assert.equal(connection.consumer.queues.length, 2);
  await session.publish(requestId);
  await session.close();
  assert.equal(connection.closed, true);
  await assert.rejects(session.publish(requestId), /QUEUE_UNAVAILABLE/);
});

void test('runtime recovers after connection failure and broker cancellation, then stops reconnecting on close', async () => {
  let attempts = 0;
  const connections: FakeConnection[] = [];
  const runtime = new RabbitRuntime(queueSettings, log, () => {
    if (++attempts === 1) return Promise.reject(new Error('password=secret'));
    const connection = new FakeConnection();
    connections.push(connection);
    return Promise.resolve(connection);
  });
  runtime.start(() => Promise.resolve());
  for (let i = 0; i < 100 && !connections[0]?.consumer.callback; i++)
    await delay(5);
  assert.ok(connections[0]?.consumer.callback);
  connections[0].consumer.callback(null);
  for (let i = 0; i < 100 && !connections[1]?.consumer.callback; i++)
    await delay(5);
  assert.ok(connections[1]?.consumer.callback);
  await runtime.publish(requestId);
  await runtime.close();
  const stoppedAt = attempts;
  await delay(120);
  assert.equal(attempts, stoppedAt);
  assert.ok(connections.every((connection) => connection.closed));
});
