import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInfrastructureProbes } from '../../src/infrastructure/health/probes.js';
import { createHealthService } from '../../src/infrastructure/health/service.js';
import { readConfig } from '../../src/shared/config.js';

void test('configured infrastructure authenticates using read-only health operations', async () => {
  const config = readConfig(process.env);
  const health = createHealthService(
    createInfrastructureProbes(config),
    config.HEALTH_TIMEOUT_MS,
    0,
  );
  const report = await health.check();
  assert.equal(report.status, 'ready', JSON.stringify(report));
});
