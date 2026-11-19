import { isDeepStrictEqual } from 'node:util';
import {
  Prisma,
  type ExperimentResult,
  type ExperimentScenario,
} from '../../../generated/prisma/client.js';
import type { Database } from '../../../infrastructure/database/client.js';
import { ApplicationError } from '../../../shared/application-error.js';
import { jsonValue } from '../../recommendations/persistence/processing-store.js';
import {
  experimentScenarioSchemaVersion,
  scenarioDefinitionSchema,
  type ScenarioDefinition,
} from '../domain/scenario.js';
import {
  experimentCodeSchema,
  type ExperimentResultInput,
} from '../domain/result.js';

/** Experimental tables only; never reads or writes users, tasks or recommendation requests. */
export class PrismaExperimentRepository {
  constructor(private readonly db: Database) {}

  /**
   * Stores a scenario version. Saving the same definition again returns the stored row;
   * a different definition under an existing code and version is refused.
   */
  async saveScenario(
    definition: ScenarioDefinition,
  ): Promise<ExperimentScenario> {
    const parsed = scenarioDefinitionSchema.safeParse(definition);
    if (!parsed.success)
      throw new ApplicationError(422, 'EXPERIMENT_SCENARIO_INVALID');
    const { code, version, category, title, fixture, expected } = parsed.data;
    const where = { code_version: { code, version } };
    const existing = await this.db.experimentScenario.findUnique({ where });
    if (existing) return sameScenario(existing, parsed.data);
    try {
      return await this.db.experimentScenario.create({
        data: {
          code,
          version,
          category,
          title,
          schemaVersion: experimentScenarioSchemaVersion,
          fixture: jsonValue(fixture),
          expected: jsonValue(expected),
        },
      });
    } catch (error) {
      if (isUniqueViolation(error))
        return sameScenario(
          await this.db.experimentScenario.findUniqueOrThrow({ where }),
          parsed.data,
        );
      throw error;
    }
  }

  async recordResult(input: ExperimentResultInput): Promise<ExperimentResult> {
    if (!experimentCodeSchema.safeParse(input.experimentCode).success)
      throw new ApplicationError(422, 'EXPERIMENT_CODE_INVALID');
    try {
      return await this.db.experimentResult.create({
        data: {
          ...input,
          modelVersion: optionalJson(input.modelVersion),
          parameters: jsonValue(input.parameters),
          hardware: optionalJson(input.hardware),
          input: jsonValue(input.input),
          output: optionalJson(input.output),
          validatedActions: optionalJson(input.validatedActions),
        },
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ApplicationError(409, 'EXPERIMENT_RESULT_EXISTS');
      throw error;
    }
  }

  /** Keys `<scenarioId>:<repetition>` already recorded, so an interrupted run resumes without rewriting. */
  async recordedKeys(experimentCode: string): Promise<Set<string>> {
    const rows = await this.db.experimentResult.findMany({
      where: { experimentCode },
      select: { scenarioId: true, repetition: true },
    });
    return new Set(rows.map((row) => `${row.scenarioId}:${row.repetition}`));
  }

  results(experimentCode: string): Promise<ExperimentResult[]> {
    return this.db.experimentResult.findMany({
      where: { experimentCode },
      orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
    });
  }
}

function sameScenario(
  stored: ExperimentScenario,
  definition: ScenarioDefinition,
): ExperimentScenario {
  const same =
    stored.category === definition.category &&
    stored.title === definition.title &&
    stored.schemaVersion === experimentScenarioSchemaVersion &&
    isDeepStrictEqual(stored.fixture, jsonValue(definition.fixture)) &&
    isDeepStrictEqual(stored.expected, jsonValue(definition.expected));
  if (!same) throw new ApplicationError(409, 'EXPERIMENT_SCENARIO_CHANGED');
  return stored;
}

function optionalJson(
  value: unknown,
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return value === null || value === undefined
    ? Prisma.DbNull
    : jsonValue(value);
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}
