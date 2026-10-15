import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { ConsumeMessage } from 'amqplib';
import {
  parseJob,
  queueNames,
  type ConsumerChannel,
  type JobHandler,
  type QueueLog,
  type QueueSettings,
  type RecommendationJob,
} from './contracts.js';
import type { ConfirmedPublisher } from './publisher.js';

export async function handleDelivery(
  message: ConsumeMessage,
  channel: ConsumerChannel,
  publisher: ConfirmedPublisher,
  handler: JobHandler,
  settings: QueueSettings,
  signal: AbortSignal,
  log: QueueLog,
): Promise<void> {
  const names = queueNames(settings.prefix);
  let job: RecommendationJob;
  try {
    job = parseJob(message, settings.maxAttempts);
  } catch {
    await publisher.send(
      names.deadExchange,
      message.content.subarray(0, 4096),
      randomUUID(),
      'application/octet-stream',
    );
    signal.throwIfAborted();
    channel.ack(message);
    log('queue_invalid_message');
    return;
  }
  signal.throwIfAborted();
  try {
    await handler(job, signal);
    signal.throwIfAborted();
  } catch {
    signal.throwIfAborted();
    const final = job.attempt >= settings.maxAttempts;
    if (!final) await delay(settings.retryDelayMs, undefined, { signal });
    await publisher.send(
      final ? names.deadExchange : names.exchange,
      Buffer.from(
        JSON.stringify(final ? job : { ...job, attempt: job.attempt + 1 }),
      ),
      job.recommendationRequestId,
    );
    signal.throwIfAborted();
    channel.ack(message);
    log(final ? 'queue_job_failed' : 'queue_job_retry', {
      recommendationRequestId: job.recommendationRequestId,
      attempt: job.attempt,
    });
    return;
  }
  channel.ack(message);
  log('queue_job_completed', {
    recommendationRequestId: job.recommendationRequestId,
    attempt: job.attempt,
  });
}
