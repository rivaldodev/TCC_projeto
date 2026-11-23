import Fastify, { LogController, type FastifyServerOptions } from 'fastify';
import { createHealthService } from '../infrastructure/health/service.js';
import type { HealthProbes } from '../infrastructure/health/types.js';
import type { Config } from '../shared/config.js';
import { ApplicationError } from '../shared/application-error.js';

export function buildApp(
  config: Config,
  probes: HealthProbes,
  logger?: FastifyServerOptions['logger'],
) {
  const app = Fastify({
    logger: logger ?? { level: config.LOG_LEVEL },
    logController: new LogController({
      disableRequestLogging: true,
      requestIdLogLabel: 'requestId',
    }),
    requestIdHeader: false,
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 16384,
    requestTimeout: 10000,
    forceCloseConnections: 'idle',
  });
  const health = createHealthService(
    probes,
    config.HEALTH_TIMEOUT_MS,
    config.HEALTH_CACHE_TTL_MS,
  );

  app.addHook('onResponse', async (request, reply) => {
    request.log.info({
      event: 'request_completed',
      route: request.routeOptions.url ?? 'unmatched',
      statusCode: reply.statusCode,
      durationMs: Math.round(reply.elapsedTime),
    });
  });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApplicationError) {
      request.log.info({
        event: 'request_rejected',
        code: error.code,
        statusCode: error.statusCode,
      });
      if (error.statusCode === 401) reply.header('WWW-Authenticate', 'Bearer');
      if (error.details?.retryAfter)
        reply.header('Retry-After', error.details.retryAfter);
      void reply
        .code(error.statusCode)
        .send({ error: error.code, ...error.details });
      return;
    }
    const statusCode =
      error instanceof Error &&
      'statusCode' in error &&
      typeof error.statusCode === 'number' &&
      error.statusCode >= 400 &&
      error.statusCode < 500
        ? error.statusCode
        : 500;
    request.log.error({ event: 'request_failed', statusCode });
    void reply
      .code(statusCode)
      .send({ error: statusCode === 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST' });
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ error: 'NOT_FOUND' }),
  );

  app.get('/health/live', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { status: 'alive' };
  });
  app.get('/health/ready', async (request, reply) => {
    const report = await health.check();
    if (report.status === 'not_ready')
      request.log.warn({
        event: 'infrastructure_unavailable',
        dependencies: report.dependencies,
      });
    reply.header('Cache-Control', 'no-store');
    return reply.code(report.status === 'ready' ? 200 : 503).send(report);
  });
  return app;
}
