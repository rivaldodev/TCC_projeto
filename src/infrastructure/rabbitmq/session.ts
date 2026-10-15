import { connect } from 'amqplib';
import {
  jobSchema,
  queueNames,
  type JobHandler,
  type QueueConnection,
  type QueueConnector,
  type QueueLog,
  type QueueSettings,
  type ConsumerChannel,
} from './contracts.js';
import { ConfirmedPublisher } from './publisher.js';
import { handleDelivery } from './consumer.js';

export class RabbitSession {
  private readonly abort = new AbortController();
  private readonly socketAbort = new AbortController();
  private readonly active = new Set<Promise<void>>();
  private connection?: QueueConnection;
  private channel?: ConsumerChannel;
  private publisher?: ConfirmedPublisher;
  private consumerTag?: string;
  private closing = false;
  private available = false;
  private resolveDisconnected!: () => void;
  readonly disconnected = new Promise<void>((resolve) => {
    this.resolveDisconnected = resolve;
  });

  constructor(
    private readonly settings: QueueSettings,
    private readonly log: QueueLog,
    private readonly connector: QueueConnector = connect,
  ) {}

  async open(handler?: JobHandler): Promise<void> {
    const deadline = setTimeout(
      () => this.invalidate(),
      this.settings.timeoutMs,
    );
    try {
      const connection = await this.connector(this.settings.url, {
        timeout: this.settings.timeoutMs,
        signal: this.socketAbort.signal,
        clientProperties: {
          connection_name: 'adaptive-task-manager-recommendations',
        },
      });
      this.connection = connection;
      connection.on('error', () => this.invalidate());
      connection.on('close', () => this.invalidate());
      connection.on('blocked', () => {
        this.available = false;
        this.log('queue_blocked');
      });
      connection.on('unblocked', () => {
        if (!this.abort.signal.aborted) this.available = true;
      });
      if (this.closing) {
        await connection.close();
        throw new Error('QUEUE_UNAVAILABLE');
      }
      this.abort.signal.throwIfAborted();
      const channel = await connection.createChannel();
      this.channel = channel;
      channel.on('error', () => this.invalidate());
      channel.on('close', () => this.invalidate());
      const publisherChannel = await connection.createConfirmChannel();
      publisherChannel.on('error', () => this.invalidate());
      publisherChannel.on('close', () => this.invalidate());
      this.publisher = new ConfirmedPublisher(
        publisherChannel,
        this.abort.signal,
        this.settings.timeoutMs,
        () => this.invalidate(),
      );
      const names = queueNames(this.settings.prefix);
      await channel.assertExchange(names.exchange, 'direct', { durable: true });
      await channel.assertExchange(names.deadExchange, 'direct', {
        durable: true,
      });
      await channel.assertQueue(names.queue, { durable: true });
      await channel.assertQueue(names.deadQueue, { durable: true });
      await channel.bindQueue(names.queue, names.exchange, 'request');
      await channel.bindQueue(names.deadQueue, names.deadExchange, 'request');
      await channel.prefetch(1);
      if (handler) {
        const publisher = this.publisher;
        const result = await channel.consume(
          names.queue,
          (message) => {
            if (!message) {
              this.invalidate();
              return;
            }
            const task = handleDelivery(
              message,
              channel,
              publisher,
              handler,
              this.settings,
              this.abort.signal,
              this.log,
            ).catch(() => {
              if (!this.closing) this.log('queue_delivery_interrupted');
              this.invalidate();
            });
            this.active.add(task);
            void task.finally(() => this.active.delete(task));
          },
          { noAck: false },
        );
        this.consumerTag = result.consumerTag;
      }
      this.abort.signal.throwIfAborted();
      this.available = true;
      this.log('queue_connected', {
        consumerActive: Boolean(handler),
        queue: names.queue,
      });
    } catch {
      await this.close();
      throw new Error('QUEUE_CONNECTION_FAILED');
    } finally {
      clearTimeout(deadline);
    }
  }

  async publish(recommendationRequestId: string): Promise<void> {
    const job = jobSchema.parse({
      version: 1,
      recommendationRequestId,
      attempt: 1,
    });
    if (!this.available || !this.publisher)
      throw new Error('QUEUE_UNAVAILABLE');
    await this.publisher.send(
      queueNames(this.settings.prefix).exchange,
      Buffer.from(JSON.stringify(job)),
      recommendationRequestId,
    );
  }

  invalidate(): void {
    this.available = false;
    this.abort.abort();
    this.socketAbort.abort();
    this.resolveDisconnected();
  }

  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    this.available = false;
    this.abort.abort();
    this.resolveDisconnected();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const release = async () => {
      if (this.consumerTag && this.channel) {
        try {
          await this.channel.cancel(this.consumerTag);
        } catch {
          this.log('queue_cancel_failed');
        }
      }
      if (this.connection) {
        try {
          await this.connection.close();
        } catch {
          this.log('queue_close_failed');
        }
      }
    };
    try {
      await Promise.race([
        release(),
        new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            this.socketAbort.abort();
            this.log('queue_session_close_timeout');
            resolve();
          }, this.settings.shutdownMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      this.socketAbort.abort();
    }
    if (this.active.size > 0)
      this.log('queue_handlers_aborted', { count: this.active.size });
  }
}
