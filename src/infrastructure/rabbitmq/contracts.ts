import type { EventEmitter } from 'node:events';
import type {
  Channel,
  ConfirmChannel,
  ConsumeMessage,
  SocketOptions,
} from 'amqplib';
import { z } from 'zod';

export const jobSchema = z.strictObject({
  version: z.literal(1),
  recommendationRequestId: z.uuid(),
  attempt: z.number().int().min(1).max(10),
});
export type RecommendationJob = z.infer<typeof jobSchema>;
export type JobHandler = (
  job: RecommendationJob,
  signal: AbortSignal,
) => Promise<void>;
export type QueueLog = (
  event: string,
  fields?: Record<string, string | number | boolean>,
) => void;
type ChannelEvents = Pick<EventEmitter, 'on' | 'removeListener'>;
export type ConsumerChannel = ChannelEvents &
  Pick<
    Channel,
    | 'close'
    | 'assertExchange'
    | 'assertQueue'
    | 'bindQueue'
    | 'prefetch'
    | 'consume'
    | 'cancel'
    | 'ack'
  >;
export type PublisherChannel = ChannelEvents &
  Pick<ConfirmChannel, 'publish' | 'close'>;
export interface QueueConnection {
  on(event: string, listener: () => void): unknown;
  close(): Promise<void>;
  createChannel(): Promise<ConsumerChannel>;
  createConfirmChannel(): Promise<PublisherChannel>;
}
export type QueueConnector = (
  url: string,
  options: SocketOptions & { signal: AbortSignal },
) => Promise<QueueConnection>;
export interface QueueSettings {
  url: string;
  prefix: string;
  timeoutMs: number;
  retryDelayMs: number;
  maxAttempts: number;
  reconnectMs: number;
  shutdownMs: number;
}
export function queueNames(prefix: string) {
  return {
    exchange: `${prefix}.recommendations`,
    queue: `${prefix}.recommendations`,
    deadExchange: `${prefix}.recommendations.failed`,
    deadQueue: `${prefix}.recommendations.failed`,
  };
}
export function parseJob(
  message: ConsumeMessage,
  maxAttempts: number,
): RecommendationJob {
  if (
    message.content.length > 4096 ||
    message.properties.contentType !== 'application/json'
  )
    throw new Error('INVALID_JOB');
  const value: unknown = JSON.parse(message.content.toString('utf8'));
  const job = jobSchema.parse(value);
  if (
    job.attempt > maxAttempts ||
    message.properties.messageId !== job.recommendationRequestId
  )
    throw new Error('INVALID_JOB');
  return job;
}
