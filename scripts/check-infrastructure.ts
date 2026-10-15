import { createInfrastructureProbes } from '../src/infrastructure/health/probes.js';
import { createHealthService } from '../src/infrastructure/health/service.js';
import { ConfigurationError, readConfig } from '../src/shared/config.js';

try {
  const config = readConfig(process.env);
  const health = createHealthService(
    createInfrastructureProbes(config),
    config.HEALTH_TIMEOUT_MS,
    0,
  );
  const report = await health.check();
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (report.status !== 'ready') process.exitCode = 1;
} catch (error) {
  process.stderr.write(
    `${JSON.stringify(error instanceof ConfigurationError ? { error: 'INVALID_CONFIG', fields: error.fields } : { error: 'INFRA_CHECK_FAILED' })}\n`,
  );
  process.exitCode = 1;
}
