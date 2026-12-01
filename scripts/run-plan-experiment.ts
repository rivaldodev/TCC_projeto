import { parseArgs } from 'node:util';
import { z } from 'zod';
import { createDatabase } from '../src/infrastructure/database/client.js';
import { PlanExperimentRunner } from '../src/modules/evaluation/application/plan-experiment-runner.js';
import { experimentProtocolV1 } from '../src/modules/evaluation/domain/protocol.js';
import { experimentCodeSchema } from '../src/modules/evaluation/domain/result.js';
import { PrismaExperimentRepository } from '../src/modules/evaluation/persistence/prisma-experiment-repository.js';
import {
  planScenarioSetV1,
  planScenarioSetV1Version,
} from '../src/modules/evaluation/scenarios/plan-scenario-set.v1.js';
import { safeCode } from '../src/modules/recommendations/application/generation-trace.js';
import { createLlmProvider } from '../src/server/llm.js';
import { readConfig } from '../src/shared/config.js';

const argsSchema = z.strictObject({
  experiment: experimentCodeSchema,
  repetitions: z.coerce.number().int().min(1).max(20).optional(),
  scenarios: z.string().min(1).optional(),
});

try {
  const { values } = parseArgs({
    options: {
      experiment: { type: 'string' },
      repetitions: { type: 'string' },
      scenarios: { type: 'string' },
    },
  });
  const args = argsSchema.parse(values);
  const selected = args.scenarios?.split(',');
  const scenarios = selected
    ? planScenarioSetV1.filter((scenario) => selected.includes(scenario.code))
    : planScenarioSetV1;
  if (selected && scenarios.length !== new Set(selected).size)
    throw new z.ZodError([]);
  const config = readConfig(process.env);
  const db = createDatabase(config, () =>
    process.stderr.write('DATABASE_CONNECTION_ERROR\n'),
  );
  try {
    const provider = createLlmProvider(config, () => undefined);
    await provider.healthCheck();
    await provider.getModelInfo();
    const runner = new PlanExperimentRunner(
      new PrismaExperimentRepository(db),
      provider,
      { model: config.LLM_MODEL, timeoutMs: config.PLAN_LLM_TIMEOUT },
    );
    const repetitions = args.repetitions ?? experimentProtocolV1.repetitions;
    process.stdout.write(
      `${JSON.stringify({
        kind: 'plan experiment run',
        experiment: args.experiment,
        protocol: experimentProtocolV1.version,
        scenarioSet: planScenarioSetV1Version,
        scenarios: scenarios.map((scenario) => scenario.code),
        repetitions,
        runtime: `Bun ${process.versions.bun ?? 'unavailable'}`,
        startedAt: new Date().toISOString(),
      })}\n`,
    );
    const summaries = await runner.run(
      {
        experimentCode: args.experiment,
        scenarioSetVersion: planScenarioSetV1Version,
        scenarios,
        repetitions,
      },
      (summary) => process.stdout.write(`${JSON.stringify(summary)}\n`),
    );
    const recorded = summaries.filter((summary) => summary.recorded);
    process.stdout.write(
      `${JSON.stringify({
        finishedAt: new Date().toISOString(),
        recorded: recorded.length,
        skipped: summaries.length - recorded.length,
        failed: recorded.filter((summary) => summary.errorCode).length,
      })}\n`,
    );
  } finally {
    await db.$disconnect();
  }
} catch (error) {
  process.stderr.write(
    `PLAN_EXPERIMENT_RUN_FAILED: ${error instanceof z.ZodError ? 'argumentos inválidos (--experiment EXP-NNN [--repetitions N] [--scenarios PLN-01,...])' : safeCode(error)}.\n`,
  );
  process.exitCode = 1;
}
