import { registerFrontend } from './frontend.js';
import { createInfrastructureProbes } from '../infrastructure/health/probes.js';
import { ConfigurationError, readConfig } from '../shared/config.js';
import { buildApp } from './app.js';
import { createDatabase } from '../infrastructure/database/client.js';
import { registerCore } from './core.js';
import { createAccountService } from './accounts.js';
import { registerRecommendations } from './recommendations-runtime.js';

async function main() {
  const config = readConfig(process.env);
  const app = buildApp(config, createInfrastructureProbes(config));
  const database = createDatabase(config, () =>
    app.log.error({ event: 'database_connection_error' }),
  );
  app.addHook('onClose', () => database.$disconnect());
  const recommendations = registerRecommendations(app, database, config);
  registerCore(
    app,
    database,
    config.DATABASE_SCHEMA,
    recommendations.service,
    createAccountService(database, config),
  );
  registerFrontend(app, config.NODE_ENV === 'development');
  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    app.log.info({ event: 'shutdown_started', signal });
    const deadline = setTimeout(
      () => {
        app.log.error({ event: 'shutdown_timeout' });
        process.exit(1);
      },
      Math.max(
        config.HEALTH_TIMEOUT_MS,
        config.RABBITMQ_SHUTDOWN_MS + config.RABBITMQ_TIMEOUT_MS + 20000,
      ),
    );
    deadline.unref();
    void app
      .close()
      .then(() => {
        clearTimeout(deadline);
        app.log.info({ event: 'shutdown_completed' });
      })
      .catch(() => {
        clearTimeout(deadline);
        app.log.error({ event: 'shutdown_failed' });
        process.exitCode = 1;
      });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  try {
    await app.listen({ port: config.PORT, host: config.HOST });
  } catch {
    await app.close();
    throw new Error('SERVER_START_FAILED');
  }
}

main().catch((error: unknown) => {
  const message =
    error instanceof ConfigurationError
      ? { event: 'configuration_invalid', fields: error.fields }
      : { event: 'server_start_failed' };
  process.stderr.write(`${JSON.stringify({ level: 'error', ...message })}\n`);
  process.exitCode = 1;
});
