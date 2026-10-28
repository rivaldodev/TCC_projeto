import type { FastifyInstance } from 'fastify';
import { RabbitRuntime } from '../infrastructure/rabbitmq/runtime.js';
import type { Config } from '../shared/config.js';
import type { JobHandler } from '../infrastructure/rabbitmq/contracts.js';

export function registerMessaging(
  app: FastifyInstance,
  config: Config,
  handler?: JobHandler,
): RabbitRuntime | undefined {
  if (!config.RABBITMQ_ENABLED) return undefined;
  const runtime = new RabbitRuntime(
    {
      url: config.RABBITMQ_URL,
      prefix: config.RABBITMQ_PREFIX,
      timeoutMs: config.RABBITMQ_TIMEOUT_MS,
      retryDelayMs: config.RABBITMQ_RETRY_DELAY_MS,
      maxAttempts: config.RABBITMQ_MAX_ATTEMPTS,
      reconnectMs: config.RABBITMQ_RECONNECT_MS,
      shutdownMs: config.RABBITMQ_SHUTDOWN_MS,
    },
    (event, fields) => app.log.info({ event, ...fields }),
  );
  app.addHook('onReady', () => {
    runtime.start(handler);
    return Promise.resolve();
  });
  app.addHook('onClose', () => runtime.close());
  return runtime;
}
