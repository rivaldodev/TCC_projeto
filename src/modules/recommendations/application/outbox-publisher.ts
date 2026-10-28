import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Database } from '../../../infrastructure/database/client.js';

export interface OutboxSettings {
  pollMs: number;
  leaseMs: number;
  recoveryMs: number;
}
type Log = (
  event: string,
  fields?: Record<string, string | number | boolean>,
) => void;

export class RecommendationOutboxPublisher {
  private readonly abort = new AbortController();
  private running?: Promise<void>;
  private ticking = false;
  constructor(
    private readonly db: Database,
    private readonly settings: OutboxSettings,
    private readonly publish: (id: string) => Promise<void>,
    private readonly log: Log = () => undefined,
  ) {}

  start(): void {
    this.running ??= this.run();
  }

  async tick(): Promise<void> {
    if (this.ticking || this.abort.signal.aborted) return;
    this.ticking = true;
    try {
      const now = new Date();
      await this.db.recommendationOutbox.updateMany({
        where: {
          publishedAt: {
            lte: new Date(now.getTime() - this.settings.recoveryMs),
          },
          OR: [{ claimToken: null }, { leaseUntil: { lte: now } }],
          request: {
            OR: [
              { status: 'PENDING' },
              { status: 'PROCESSING', processingLeaseUntil: { lte: now } },
            ],
          },
        },
        data: {
          publishedAt: null,
          claimToken: null,
          leaseUntil: null,
          availableAt: now,
        },
      });
      for (let count = 0; count < 20 && !this.abort.signal.aborted; count++) {
        const row = await this.db.recommendationOutbox.findFirst({
          where: {
            publishedAt: null,
            availableAt: { lte: now },
            OR: [{ claimToken: null }, { leaseUntil: { lte: now } }],
            request: { status: { in: ['PENDING', 'PROCESSING'] } },
          },
          orderBy: [{ availableAt: 'asc' }, { requestId: 'asc' }],
        });
        if (!row) break;
        const token = randomUUID();
        const changed = await this.db.recommendationOutbox.updateMany({
          where: {
            requestId: row.requestId,
            publishedAt: null,
            OR: [{ claimToken: null }, { leaseUntil: { lte: now } }],
          },
          data: {
            claimToken: token,
            leaseUntil: new Date(Date.now() + this.settings.leaseMs),
            attempts: { increment: 1 },
          },
        });
        if (!changed.count) continue;
        try {
          await this.publish(row.requestId);
          await this.db.recommendationOutbox.updateMany({
            where: {
              requestId: row.requestId,
              claimToken: token,
              leaseUntil: { gt: new Date() },
            },
            data: {
              publishedAt: new Date(),
              claimToken: null,
              leaseUntil: null,
              errorCode: null,
            },
          });
          this.log('recommendation_published', {
            recommendationRequestId: row.requestId,
          });
        } catch {
          await this.db.recommendationOutbox.updateMany({
            where: { requestId: row.requestId, claimToken: token },
            data: {
              claimToken: null,
              leaseUntil: null,
              errorCode: 'QUEUE_UNAVAILABLE',
              availableAt: new Date(Date.now() + this.settings.pollMs),
            },
          });
          this.log('recommendation_publish_failed', {
            recommendationRequestId: row.requestId,
          });
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  private async run() {
    while (!this.abort.signal.aborted) {
      try {
        await this.tick();
      } catch {
        this.log('recommendation_outbox_failed');
      }
      try {
        await delay(this.settings.pollMs, undefined, {
          signal: this.abort.signal,
        });
      } catch {
        break;
      }
    }
  }

  async close(): Promise<void> {
    this.abort.abort();
    await this.running;
  }
}
