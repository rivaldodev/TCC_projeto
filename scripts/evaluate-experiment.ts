import { parseArgs } from 'node:util';
import { z } from 'zod';
import { createDatabase } from '../src/infrastructure/database/client.js';
import {
  blindSheet,
  parseScores,
  rubricVersion,
} from '../src/modules/evaluation/domain/evaluation.js';
import { experimentCodeSchema } from '../src/modules/evaluation/domain/result.js';
import { PrismaExperimentRepository } from '../src/modules/evaluation/persistence/prisma-experiment-repository.js';
import { scenarioSetV1 } from '../src/modules/evaluation/scenarios/scenario-set.v1.js';
import { recommendationSchema } from '../src/modules/recommendations/domain/recommendation.js';
import { safeCode } from '../src/modules/recommendations/application/generation-trace.js';
import { readConfig } from '../src/shared/config.js';

const argsSchema = z.union([
  z.strictObject({ experiment: experimentCodeSchema }),
  z.strictObject({
    experiment: experimentCodeSchema,
    evaluator: z.string().trim().min(1).max(100),
    sheet: z.string().regex(/^[a-f0-9]{8}$/),
    scores: z.string().min(1),
  }),
]);

const actionsSchema = z.array(
  z.object({ taskId: z.uuid(), scheduledAt: z.string(), endsAt: z.string() }),
);

function local(instant: string, timezone: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: timezone,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(instant));
}

try {
  const { values } = parseArgs({
    options: {
      experiment: { type: 'string' },
      evaluator: { type: 'string' },
      sheet: { type: 'string' },
      scores: { type: 'string' },
    },
  });
  const args = argsSchema.parse(values);
  const db = createDatabase(readConfig(process.env), () =>
    process.stderr.write('DATABASE_CONNECTION_ERROR\n'),
  );
  try {
    const repository = new PrismaExperimentRepository(db);
    const { entries, sheetHash } = blindSheet(
      await repository.evaluableResults(args.experiment),
    );
    if (!('scores' in args)) {
      const sheet = entries.map(({ ref, result }) => {
        const scenario = scenarioSetV1.find(
          (item) =>
            item.code === result.scenario.code &&
            item.version === result.scenario.version,
        );
        const timezone = scenario?.fixture.timezone ?? 'UTC';
        const title = (id: string) =>
          scenario?.fixture.tasks.find((task) => task.id === id)?.title ?? id;
        const proposal = recommendationSchema.safeParse(result.output);
        return {
          ref,
          scenario: result.scenario.code,
          actions: actionsSchema
            .parse(result.validatedActions)
            .map((action) => ({
              task: title(action.taskId),
              from: local(action.scheduledAt, timezone),
              to: local(action.endsAt, timezone),
            })),
          summary: proposal.success ? proposal.data.summary : null,
          justification: proposal.success ? proposal.data.justification : null,
          reasons: proposal.success
            ? proposal.data.actions.map((action) => action.reason)
            : [],
        };
      });
      process.stdout.write(
        `${JSON.stringify({ experiment: args.experiment, rubricVersion, sheetHash, entries: sheet })}\n`,
      );
    } else {
      if (args.sheet !== sheetHash) throw new Error('SHEET_CHANGED');
      const scores = parseScores(args.scores);
      const byRef = new Map(entries.map((entry) => [entry.ref, entry.result]));
      if (
        scores.size !== entries.length ||
        [...scores.keys()].some((ref) => !byRef.has(ref))
      )
        throw new Error('SCORES_MUST_COVER_THE_WHOLE_SHEET');
      const count = await repository.recordEvaluations(
        args.evaluator,
        rubricVersion,
        [...scores].map(([ref, value]) => ({
          resultId: byRef.get(ref)?.id ?? '',
          scores: value,
        })),
      );
      process.stdout.write(
        `${JSON.stringify({ experiment: args.experiment, rubricVersion, sheetHash, recorded: count })}\n`,
      );
    }
  } finally {
    await db.$disconnect();
  }
} catch (error) {
  process.stderr.write(
    `EXPERIMENT_EVALUATION_FAILED: ${error instanceof z.ZodError ? 'argumentos inválidos (--experiment EXP-NNN [--evaluator NOME --sheet HASH --scores A01=212,...])' : error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : safeCode(error)}.\n`,
  );
  process.exitCode = 1;
}
