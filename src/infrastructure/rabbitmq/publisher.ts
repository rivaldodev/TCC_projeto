import { randomUUID } from 'node:crypto';
import type { Message } from 'amqplib';
import type { PublisherChannel } from './contracts.js';

export class ConfirmedPublisher {
  private tail: Promise<void> = Promise.resolve();
  private queued = 0;
  constructor(
    private readonly channel: PublisherChannel,
    private readonly signal: AbortSignal,
    private readonly timeoutMs: number,
    private readonly invalidate: () => void,
  ) {}

  async send(
    exchange: string,
    content: Buffer,
    messageId: string,
    contentType = 'application/json',
  ): Promise<void> {
    if (this.queued >= 64 || this.signal.aborted)
      throw new Error('QUEUE_UNAVAILABLE');
    this.queued++;
    const task = this.tail.then(() =>
      this.confirm(exchange, content, messageId, contentType),
    );
    this.tail = task.catch(() => undefined);
    try {
      await task;
    } finally {
      this.queued--;
    }
  }

  private confirm(
    exchange: string,
    content: Buffer,
    messageId: string,
    contentType: string,
  ): Promise<void> {
    this.signal.throwIfAborted();
    return new Promise<void>((resolve, reject) => {
      const correlationId = randomUUID();
      let confirmed = false;
      let drained = false;
      let returned = false;
      let finished = false;
      const finish = (error?: Error) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        this.channel.removeListener('return', onReturn);
        this.channel.removeListener('drain', onDrain);
        this.signal.removeEventListener('abort', onAbort);
        if (error) reject(error);
        else resolve();
      };
      const ready = () => {
        if (confirmed && drained)
          finish(returned ? new Error('QUEUE_UNROUTABLE') : undefined);
      };
      const onReturn = (message: Message) => {
        if (message.properties.correlationId === correlationId) returned = true;
      };
      const onDrain = () => {
        drained = true;
        ready();
      };
      const onAbort = () => finish(new Error('QUEUE_UNAVAILABLE'));
      const timer = setTimeout(() => {
        finish(new Error('QUEUE_CONFIRM_TIMEOUT'));
        this.invalidate();
      }, this.timeoutMs);
      this.channel.on('return', onReturn);
      this.channel.on('drain', onDrain);
      this.signal.addEventListener('abort', onAbort, { once: true });
      try {
        const writable = this.channel.publish(
          exchange,
          'request',
          content,
          {
            persistent: true,
            mandatory: true,
            messageId,
            correlationId,
            contentType,
            type: 'recommendation.requested.v1',
          },
          (error: unknown) => {
            if (error) {
              finish(new Error('QUEUE_CONFIRM_FAILED'));
              return;
            }
            confirmed = true;
            ready();
          },
        );
        if (writable) onDrain();
      } catch {
        finish(new Error('QUEUE_PUBLISH_FAILED'));
      }
    });
  }
}
