import { test } from 'node:test';
import { createCoreApi } from '../fixtures/core-api.js';
import { integrityCases } from './core/integrityCases.js';
import { taskCrudCases } from './core/taskCrudCases.js';
import { concurrencyCases } from './core/concurrencyCases.js';
import { preferenceCategoryCases } from './core/preferenceCategoryCases.js';
import { preferenceConcurrencyCases } from './core/preferenceConcurrencyCases.js';
void test(
  'task core against an isolated PostgreSQL schema',
  { timeout: 120000 },
  async (t) => {
    const context = await createCoreApi(t);
    await integrityCases(t, context);
    await taskCrudCases(t, context);
    await concurrencyCases(t, context);
    await preferenceCategoryCases(t, context);
    await preferenceConcurrencyCases(t, context);
  },
);
