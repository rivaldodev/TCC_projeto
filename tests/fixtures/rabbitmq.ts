import { EventEmitter } from 'node:events';
import type { ConsumeMessage, Message, Options, Replies } from 'amqplib';
import type {
  ConsumerChannel,
  QueueConnection,
  QueueSettings,
} from '../../src/infrastructure/rabbitmq/contracts.js';

export const queueSettings: QueueSettings = {
  url: 'amqp://test:placeholder@127.0.0.1:5672/%2F',
  prefix: 'test-queue',
  timeoutMs: 200,
  retryDelayMs: 1,
  maxAttempts: 3,
  reconnectMs: 100,
  shutdownMs: 300,
};
export const requestId = '00000000-0000-4000-8000-000000000001';
export function delivery(
  value: unknown = {
    version: 1,
    recommendationRequestId: requestId,
    attempt: 1,
  },
): ConsumeMessage {
  return {
    content: Buffer.from(JSON.stringify(value)),
    fields: {
      deliveryTag: 1,
      redelivered: false,
      exchange: 'test',
      routingKey: 'request',
      consumerTag: 'test',
    },
    properties: {
      contentType: 'application/json',
      contentEncoding: undefined,
      headers: undefined,
      deliveryMode: 2,
      priority: undefined,
      correlationId: undefined,
      replyTo: undefined,
      expiration: undefined,
      messageId: requestId,
      timestamp: undefined,
      type: undefined,
      userId: undefined,
      appId: undefined,
      clusterId: undefined,
    },
  };
}

export class FakePublisher extends EventEmitter {
  readonly sent: {
    exchange: string;
    content: Buffer;
    options: Options.Publish;
  }[] = [];
  mode: 'ok' | 'return' | 'nack' | 'stall' | 'backpressure' = 'ok';
  publish(
    exchange: string,
    _routingKey: string,
    content: Buffer,
    options?: Options.Publish,
    callback?: (error: unknown, ok: Replies.Empty) => void,
  ) {
    this.sent.push({ exchange, content, options: options ?? {} });
    if (this.mode !== 'stall')
      queueMicrotask(() => {
        if (this.mode === 'return')
          this.emit('return', {
            properties: { correlationId: options?.correlationId },
          });
        callback?.(
          this.mode === 'nack' ? new Error('broker secret') : null,
          {},
        );
        if (this.mode === 'backpressure') this.emit('drain');
      });
    return this.mode !== 'backpressure';
  }
  close() {
    this.emit('close');
    return Promise.resolve();
  }
}

export class FakeConsumer extends EventEmitter implements ConsumerChannel {
  readonly acks: Message[] = [];
  readonly queues: string[] = [];
  readonly exchanges: string[] = [];
  callback?: (message: ConsumeMessage | null) => void;
  cancelled = false;
  prefetchCount = 0;
  assertQueue(queue: string) {
    this.queues.push(queue);
    return Promise.resolve({ queue, messageCount: 0, consumerCount: 0 });
  }
  assertExchange(exchange: string) {
    this.exchanges.push(exchange);
    return Promise.resolve({ exchange });
  }
  bindQueue() {
    return Promise.resolve({});
  }
  prefetch(count: number) {
    this.prefetchCount = count;
    return Promise.resolve({});
  }
  consume(_queue: string, callback: (message: ConsumeMessage | null) => void) {
    this.callback = callback;
    return Promise.resolve({ consumerTag: 'test' });
  }
  cancel() {
    this.cancelled = true;
    return Promise.resolve({});
  }
  ack(message: Message) {
    this.acks.push(message);
  }
  close() {
    this.emit('close');
    return Promise.resolve();
  }
}

export class FakeConnection extends EventEmitter implements QueueConnection {
  readonly consumer = new FakeConsumer();
  readonly publisher = new FakePublisher();
  closed = false;
  createChannel() {
    return Promise.resolve(this.consumer);
  }
  createConfirmChannel() {
    return Promise.resolve(this.publisher);
  }
  close() {
    this.closed = true;
    this.emit('close');
    return Promise.resolve();
  }
}
