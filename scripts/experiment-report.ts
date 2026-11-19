import { parseArgs } from 'node:util';
import { z } from 'zod';
import { createDatabase } from '../src/infrastructure/database/client.js';
import { buildReport } from '../src/modules/evaluation/domain/report.js';
import { experimentCodeSchema } from '../src/modules/evaluation/domain/result.js';
import { PrismaExperimentRepository } from '../src/modules/evaluation/persistence/prisma-experiment-repository.js';
import { safeCode } from '../src/modules/recommendations/application/generation-trace.js';
import { readConfig } from '../src/shared/config.js';

/** Reads persisted executions and evaluations only; prints the aggregated report as JSON. */
try {
  const { values } = parseArgs({ options: { experiment: { type: 'string' } } });
  const args = z
    .strictObject({ experiment: experimentCodeSchema })
    .parse(values);
  const db = createDatabase(readConfig(process.env), () =>
    process.stderr.write('DATABASE_CONNECTION_ERROR\n'),
  );
  try {
    const data = await new PrismaExperimentRepository(db).reportData(
      args.experiment,
    );
    if (!data.executions.length) throw new Error('EXPERIMENT_NOT_FOUND');
    process.stdout.write(
      `${JSON.stringify({
        generatedAt: new Date().toISOString(),
        runtime: `Bun ${process.versions.bun ?? 'unavailable'}`,
        ...buildReport(args.experiment, data.executions, data.evaluations),
      })}\n`,
    );
  } finally {
    await db.$disconnect();
  }
} catch (error) {
  process.stderr.write(
    `EXPERIMENT_REPORT_FAILED: ${error instanceof z.ZodError ? 'argumentos inválidos (--experiment EXP-NNN)' : error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : safeCode(error)}.\n`,
  );
  process.exitCode = 1;
}
