import { setTimeout as delay } from 'node:timers/promises';
import type {
  JobHandler,
  QueueConnector,
  QueueLog,
  QueueSettings,
} from './contracts.js';
import { RabbitSession } from './session.js';

export class RabbitRuntime {
  private readonly abort = new AbortController();
  private session?: RabbitSession;
  private running?: Promise<void>;
  constructor(
    private readonly settings: QueueSettings,
    private readonly log: QueueLog,
    private readonly connector?: QueueConnector,
  ) {}

  start(handler?: JobHandler): void {
    if (!this.running && !this.abort.signal.aborted)
      this.running = this.run(handler);
  }

  async publish(recommendationRequestId: string): Promise<void> {
    if (!this.session || this.abort.signal.aborted)
      throw new Error('QUEUE_UNAVAILABLE');
    await this.session.publish(recommendationRequestId);
  }

  private async run(handler?: JobHandler): Promise<void> {
    let failures = 0;
    while (!this.abort.signal.aborted) {
      const session = new RabbitSession(
        this.settings,
        this.log,
        this.connector,
      );
      this.session = session;
      try {
        await session.open(handler);
        failures = 0;
        await session.disconnected;
      } catch {
        if (!this.abort.signal.aborted) this.log('queue_connection_failed');
      } finally {
        await session.close();
      }
      if (this.abort.signal.aborted) break;
      const retryMs = Math.min(
        30000,
        this.settings.reconnectMs * 2 ** Math.min(failures++, 8),
      );
      this.log('queue_reconnect_scheduled', { delayMs: retryMs });
      try {
        await delay(retryMs, undefined, { signal: this.abort.signal });
      } catch {
        break;
      }
    }
  }

  async close(): Promise<void> {
    this.abort.abort();
    const closing = this.session?.close();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all([closing, this.running]),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error('QUEUE_SHUTDOWN_TIMEOUT')),
            this.settings.shutdownMs,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}
