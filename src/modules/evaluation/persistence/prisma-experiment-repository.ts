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
import type { Scores } from '../domain/evaluation.js';
import {
  planScenarioSchemaVersion,
  type PlanScenarioDefinition,
} from '../scenarios/plan-scenario-set.v1.js';
import type { ReportEvaluation, ReportExecution } from '../domain/report.js';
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
    return this.storeScenario(parsed.data, experimentScenarioSchemaVersion);
  }

  /** Planning scenarios (EXP-005, DEC-063) share the table under their own schema version. */
  savePlanScenario(
    definition: PlanScenarioDefinition,
  ): Promise<ExperimentScenario> {
    return this.storeScenario(definition, planScenarioSchemaVersion);
  }

  private async storeScenario(
    definition: {
      code: string;
      version: number;
      category: string;
      title: string;
      fixture: unknown;
      expected: unknown;
    },
    schemaVersion: string,
  ): Promise<ExperimentScenario> {
    const { code, version, category, title, fixture, expected } = definition;
    const where = { code_version: { code, version } };
    const existing = await this.db.experimentScenario.findUnique({ where });
    if (existing) return sameScenario(existing, definition, schemaVersion);
    try {
      return await this.db.experimentScenario.create({
        data: {
          code,
          version,
          category,
          title,
          schemaVersion,
          fixture: jsonValue(fixture),
          expected: jsonValue(expected),
        },
      });
    } catch (error) {
      if (isUniqueViolation(error))
        return sameScenario(
          await this.db.experimentScenario.findUniqueOrThrow({ where }),
          definition,
          schemaVersion,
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

  /** Executions with a valid proposal containing actions: the ones the rubric applies to. */
  async evaluableResults(experimentCode: string) {
    const rows = await this.db.experimentResult.findMany({
      where: { experimentCode, semanticallyValid: true },
      include: { scenario: { select: { code: true, version: true } } },
      orderBy: { id: 'asc' },
    });
    return rows.filter(
      (row) =>
        Array.isArray(row.validatedActions) && row.validatedActions.length > 0,
    );
  }

  /** Stores all scores of one evaluator atomically; a repeated evaluation is refused. */
  async recordEvaluations(
    evaluator: string,
    rubric: string,
    scores: { resultId: string; scores: Scores }[],
  ): Promise<number> {
    try {
      const created = await this.db.experimentEvaluation.createMany({
        data: scores.map((item) => ({
          resultId: item.resultId,
          evaluator,
          rubricVersion: rubric,
          ...item.scores,
        })),
      });
      return created.count;
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ApplicationError(409, 'EXPERIMENT_EVALUATION_EXISTS');
      throw error;
    }
  }

  /** Read-only source of the aggregated report (Fase 9). */
  async reportData(experimentCode: string): Promise<{
    executions: ReportExecution[];
    evaluations: ReportEvaluation[];
  }> {
    const rows = await this.db.experimentResult.findMany({
      where: { experimentCode },
      include: {
        scenario: { select: { code: true, category: true, expected: true } },
        evaluations: {
          select: {
            resultId: true,
            evaluator: true,
            rubricVersion: true,
            adequacy: true,
            coherence: true,
            utility: true,
          },
        },
      },
      orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
    });
    return {
      executions: rows.map((row) => ({
        id: row.id,
        scenarioCode: row.scenario.code,
        scenarioCategory: row.scenario.category,
        expected: row.scenario.expected,
        repetition: row.repetition,
        structurallyValid: row.structurallyValid,
        semanticallyValid: row.semanticallyValid,
        validatedActions: row.validatedActions,
        errorCode: row.errorCode,
        latencyMs: row.latencyMs,
        promptTokens: row.promptTokens,
        completionTokens: row.completionTokens,
      })),
      evaluations: rows.flatMap((row) => row.evaluations),
    };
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
  definition: {
    category: string;
    title: string;
    fixture: unknown;
    expected: unknown;
  },
  schemaVersion: string,
): ExperimentScenario {
  const same =
    stored.category === definition.category &&
    stored.title === definition.title &&
    stored.schemaVersion === schemaVersion &&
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
