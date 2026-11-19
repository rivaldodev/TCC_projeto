import { z } from 'zod';
import type { RecommendationContext } from '../../recommendations/domain/context.js';
import type { ValidationConditions } from '../../recommendations/domain/validate-recommendation.js';

/** Shape version of `ExperimentScenario.fixture` and `expected` (DEC-055). */
export const experimentScenarioSchemaVersion = 'experiment-scenario-v1';

export const scenarioCategories = [
  'SIMPLE_CONFLICT',
  'DEADLINE',
  'FIXED_TASK',
  'AVOID_WINDOW',
  'MINIMUM_GAP',
  'KEEP_ORIGINAL_TIME',
  'NO_SOLUTION',
  'UNVERIFIABLE_CONTEXT',
] as const;

const instant = z.iso.datetime({ offset: true });
const minute = z.int().min(0).max(1440);

const taskSchema = z.strictObject({
  id: z.uuid(),
  title: z.string().trim().min(1).max(200),
  categoryId: z.uuid().nullable(),
  status: z.enum(['PENDING', 'IN_PROGRESS']),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  scheduledAt: instant.nullable(),
  endsAt: instant.nullable(),
  durationMinutes: z.int().min(1).max(1440),
  deadline: instant.nullable(),
  flexibility: z.enum(['FLEXIBLE', 'FIXED']),
  canReschedule: z.boolean(),
  version: z.int().min(1),
});

const preferenceSchema = z.strictObject({
  type: z.enum([
    'PREFERRED_WINDOW',
    'AVOID_WINDOW',
    'MINIMUM_GAP',
    'PRIORITY_CATEGORY',
    'KEEP_ORIGINAL_TIME',
    'ADDITIONAL_CONSTRAINT',
  ]),
  categoryId: z.uuid().nullable(),
  daysOfWeek: z.array(z.int().min(0).max(6)).max(7),
  startMinute: minute.nullable(),
  endMinute: minute.nullable(),
  minimumGapMinutes: z.int().min(1).max(1440).nullable(),
  enabled: z.boolean(),
  constraintText: z.string().trim().max(500).nullable(),
});

const interval = z.strictObject({ from: instant, to: instant });

export const scenarioFixtureSchema = z
  .strictObject({
    timezone: z.string().min(1),
    /** Fixed "current time" so validation does not depend on when the run happens. */
    now: instant,
    horizon: interval,
    affectedTaskId: z.uuid(),
    tasks: z.array(taskSchema).min(1).max(100),
    preferences: z.array(preferenceSchema).max(100),
    unavailable: z.array(interval).max(20),
    additionalContext: z.string().trim().max(2000),
  })
  .superRefine((fixture, issues) => {
    const ids = fixture.tasks.map((task) => task.id);
    const problem = fixtureProblem(fixture, ids);
    if (problem) issues.addIssue({ code: 'custom', message: problem });
  });

export const scenarioExpectationSchema = z.strictObject({
  /** RESCHEDULE: a valid proposal moving only `movableTaskIds` exists; NO_SOLUTION: none exists. */
  outcome: z.enum(['RESCHEDULE', 'NO_SOLUTION']),
  movableTaskIds: z.array(z.uuid()).max(100),
  rationale: z.string().trim().min(1).max(2000),
});

export const scenarioDefinitionSchema = z
  .strictObject({
    code: z.string().regex(/^[A-Z0-9][A-Z0-9-]{0,49}$/),
    version: z.int().min(1),
    category: z.enum(scenarioCategories),
    title: z.string().trim().min(1).max(200),
    fixture: scenarioFixtureSchema,
    expected: scenarioExpectationSchema,
  })
  .superRefine((definition, issues) => {
    const ids = new Set(definition.fixture.tasks.map((task) => task.id));
    const { outcome, movableTaskIds } = definition.expected;
    if (movableTaskIds.some((id) => !ids.has(id)))
      issues.addIssue({ code: 'custom', message: 'Unknown movable task' });
    if ((outcome === 'NO_SOLUTION') !== (movableTaskIds.length === 0))
      issues.addIssue({
        code: 'custom',
        message: 'Movable tasks must be listed exactly when a solution exists',
      });
  });

export type ScenarioFixture = z.infer<typeof scenarioFixtureSchema>;
export type ScenarioDefinition = z.infer<typeof scenarioDefinitionSchema>;

/**
 * The context and validation conditions the real generation service receives for a scenario.
 * The fixture already holds the selected agenda, so nothing is read from user tables.
 */
export function scenarioInputs(fixture: ScenarioFixture): {
  context: RecommendationContext;
  conditions: ValidationConditions;
} {
  const tasks = [...fixture.tasks]
    .map((task) => ({ ...task }))
    .sort((left, right) => left.id.localeCompare(right.id));
  return {
    context: {
      version: 1,
      timezone: fixture.timezone,
      horizon: { ...fixture.horizon },
      affectedTaskId: fixture.affectedTaskId,
      tasks,
      preferences: fixture.preferences.map((preference) => ({
        ...preference,
        daysOfWeek: [...preference.daysOfWeek],
      })),
      additionalContext: fixture.additionalContext,
      unavailable: fixture.unavailable.map((block) => ({ ...block })),
    },
    conditions: {
      now: new Date(fixture.now),
      timezone: fixture.timezone,
      agenda: tasks.map((task) => ({ ...task })),
      agendaComplete: true,
      preferences: fixture.preferences.map((preference) => ({
        ...preference,
        daysOfWeek: [...preference.daysOfWeek],
      })),
      unavailable: fixture.unavailable.map((block) => ({ ...block })),
    },
  };
}

function fixtureProblem(
  fixture: ScenarioFixture,
  ids: string[],
): string | undefined {
  try {
    new Intl.DateTimeFormat('pt-BR', { timeZone: fixture.timezone });
  } catch {
    return 'Invalid timezone';
  }
  if (new Set(ids).size !== ids.length) return 'Duplicate task id';
  if (!ids.includes(fixture.affectedTaskId)) return 'Unknown affected task';
  const from = Date.parse(fixture.horizon.from);
  const to = Date.parse(fixture.horizon.to);
  if (!(to > from) || to - from > 14 * 86400000) return 'Invalid horizon';
  for (const task of fixture.tasks) {
    if ((task.scheduledAt === null) !== (task.endsAt === null))
      return 'Task interval must be complete';
    if (
      task.scheduledAt &&
      task.endsAt &&
      Date.parse(task.endsAt) - Date.parse(task.scheduledAt) !==
        task.durationMinutes * 60000
    )
      return 'Task interval must match its duration';
    if (
      task.endsAt &&
      task.deadline &&
      Date.parse(task.endsAt) > Date.parse(task.deadline)
    )
      return 'Task must end before its deadline';
  }
  if (
    fixture.unavailable.some(
      (block) => !(Date.parse(block.to) > Date.parse(block.from)),
    )
  )
    return 'Invalid unavailable interval';
  return undefined;
}
