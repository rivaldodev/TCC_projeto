import type { FastifyInstance } from 'fastify';
import type { Database } from '../infrastructure/database/client.js';
import type { Config } from '../shared/config.js';
import type { LlmProvider } from '../modules/llm/llm-provider.js';
import { RedisRecommendationLimiter } from '../infrastructure/redis/recommendation-limiter.js';
import { PrismaRecommendationRepository } from '../modules/recommendations/persistence/prisma-recommendation-repository.js';
import { RecommendationRequestService } from '../modules/recommendations/application/request-service.js';
import { RecommendationWorker } from '../modules/recommendations/application/worker.js';
import { RecommendationOutboxPublisher } from '../modules/recommendations/application/outbox-publisher.js';
import { createLlmProvider } from './llm.js';
import { registerMessaging } from './messaging.js';

export function registerRecommendations(
  app: FastifyInstance,
  db: Database,
  config: Config,
  provider?: LlmProvider,
) {
  const enabled =
    config.RABBITMQ_ENABLED && Boolean(config.LLM_BASE_URL && config.LLM_MODEL);
  const repository = new PrismaRecommendationRepository(
    db,
    config.DATABASE_SCHEMA,
  );
  const limiter = new RedisRecommendationLimiter(config.REDIS_URL, {
    prefix: config.RECOMMENDATION_RATE_PREFIX,
    limit: config.RECOMMENDATION_RATE_LIMIT,
    windowSeconds: config.RECOMMENDATION_RATE_WINDOW_SECONDS,
    timeoutMs: config.HEALTH_TIMEOUT_MS,
  });
  const service = new RecommendationRequestService(
    repository,
    limiter,
    enabled,
  );
  const leaseMs = Math.max(config.LLM_TIMEOUT, config.PLAN_LLM_TIMEOUT) + 30000;
  const worker = new RecommendationWorker(
    db,
    config.DATABASE_SCHEMA,
    {
      timeoutMs: config.LLM_TIMEOUT,
      planTimeoutMs: config.PLAN_LLM_TIMEOUT,
      leaseMs,
      maxAttempts: config.RECOMMENDATION_MAX_ATTEMPTS,
      model: config.LLM_MODEL,
      temperature: config.LLM_TEMPERATURE,
      maxTokens: config.LLM_MAX_TOKENS,
    },
    provider ??
      createLlmProvider(config, (metric) =>
        app.log.info({ event: 'llm_metric', ...metric }),
      ),
  );
  const active = new Set<Promise<void>>();
  app.addHook('onClose', async () => {
    await Promise.allSettled([...active]);
  });
  const runtime = registerMessaging(
    app,
    config,
    enabled
      ? (job, signal) => {
          const task = worker.handle(job.recommendationRequestId, signal);
          active.add(task);
          return task.finally(() => active.delete(task));
        }
      : undefined,
  );
  const publisher =
    runtime && enabled
      ? new RecommendationOutboxPublisher(
          db,
          {
            pollMs: config.RECOMMENDATION_POLL_MS,
            leaseMs: Math.max(15000, config.RABBITMQ_TIMEOUT_MS + 5000),
            recoveryMs: leaseMs,
          },
          (id) => runtime.publish(id),
          (event, fields) => app.log.info({ event, ...fields }),
        )
      : undefined;
  app.addHook('onReady', () => {
    publisher?.start();
    return Promise.resolve();
  });
  // Stop publication before closing transport; close hooks execute in reverse registration order.
  app.addHook('onClose', async () => {
    await publisher?.close();
  });
  return { service, repository, worker, publisher, runtime };
}
