import { parseArgs } from 'node:util';
import { z } from 'zod';
import { createDatabase } from '../src/infrastructure/database/client.js';
import { ExperimentRunner } from '../src/modules/evaluation/application/experiment-runner.js';
import { experimentProtocolV1 } from '../src/modules/evaluation/domain/protocol.js';
import { experimentCodeSchema } from '../src/modules/evaluation/domain/result.js';
import { PrismaExperimentRepository } from '../src/modules/evaluation/persistence/prisma-experiment-repository.js';
import {
  scenarioSetV1,
  scenarioSetV1Version,
} from '../src/modules/evaluation/scenarios/scenario-set.v1.js';
import { safeCode } from '../src/modules/recommendations/application/generation-trace.js';
import { createLlmProvider } from '../src/server/llm.js';
import { readConfig } from '../src/shared/config.js';

const argsSchema = z.strictObject({
  experiment: experimentCodeSchema,
  repetitions: z.coerce.number().int().min(1).max(20).optional(),
  scenarios: z.string().min(1).optional(),
  'seed-repetition': z.coerce.number().int().min(1).optional(),
  prompt: z.enum(['v3', 'v4', 'v5', 'v6']).default('v3'),
});

try {
  const { values } = parseArgs({
    options: {
      experiment: { type: 'string' },
      repetitions: { type: 'string' },
      scenarios: { type: 'string' },
      'seed-repetition': { type: 'string' },
      prompt: { type: 'string' },
    },
  });
  const args = argsSchema.parse(values);
  const selected = args.scenarios?.split(',');
  const scenarios = selected
    ? scenarioSetV1.filter((scenario) => selected.includes(scenario.code))
    : scenarioSetV1;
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
    const runner = new ExperimentRunner(
      new PrismaExperimentRepository(db),
      provider,
      { model: config.LLM_MODEL, timeoutMs: config.LLM_TIMEOUT },
    );
    const plan = {
      experimentCode: args.experiment,
      scenarioSetVersion: scenarioSetV1Version,
      scenarios,
      repetitions: args.repetitions ?? experimentProtocolV1.repetitions,
      prompt: args.prompt,
      ...(args['seed-repetition'] === undefined
        ? {}
        : { seedRepetition: args['seed-repetition'] }),
    };
    process.stdout.write(
      `${JSON.stringify({
        kind: 'experiment run',
        experiment: plan.experimentCode,
        protocol: experimentProtocolV1.version,
        scenarioSet: plan.scenarioSetVersion,
        scenarios: scenarios.map((scenario) => scenario.code),
        repetitions: plan.repetitions,
        seedRepetition: plan.seedRepetition ?? null,
        prompt: plan.prompt,
        runtime: `Bun ${process.versions.bun ?? 'unavailable'}`,
        startedAt: new Date().toISOString(),
      })}\n`,
    );
    const summaries = await runner.run(plan, (summary) =>
      process.stdout.write(`${JSON.stringify(summary)}\n`),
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
    `EXPERIMENT_RUN_FAILED: ${error instanceof z.ZodError ? 'argumentos inválidos (--experiment EXP-NNN [--repetitions N] [--scenarios CEN-01,...] [--seed-repetition N] [--prompt v3|v4|v5|v6])' : safeCode(error)}.\n`,
  );
  process.exitCode = 1;
}
