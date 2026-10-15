import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInfrastructureProbes } from '../../src/infrastructure/health/probes.js';
import { readConfig } from '../../src/shared/config.js';
import { buildApp } from '../../src/server/app.js';

void test('HTTP server exposes authenticated readiness and shuts down', async (t) => {
  const config = readConfig(process.env);
  const app = buildApp(config, createInfrastructureProbes(config), false);
  t.after(() => app.close());
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const live = await fetch(`${address}/health/live`);
  assert.equal(live.status, 200);
  assert.deepEqual(await live.json(), { status: 'alive' });
  const ready = await fetch(`${address}/health/ready`);
  const report: unknown = await ready.json();
  assert.equal(ready.status, 200, JSON.stringify(report));
  await app.close();
  assert.equal(app.server.listening, false);
});
