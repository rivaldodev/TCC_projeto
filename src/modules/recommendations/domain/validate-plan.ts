import { ApplicationError } from '../../../shared/application-error.js';
import { occupiesAgenda } from '../../tasks/domain/task.js';
import {
  planBlockMinutes,
  planProposalSchema,
  type PlanContext,
  type PlannedTask,
  type PlanProposal,
} from './plan.js';
import { checkAgenda, overlaps, type Interval } from './schedule-validation.js';
import type { ValidationConditions } from './validate-recommendation.js';

export const planValidationVersion = 'plan-validation-v1';

export interface PlanConditions extends ValidationConditions {
  categoryIds: ReadonlySet<string>;
}

export interface ValidatedPlan {
  proposal: PlanProposal;
  items: PlannedTask[];
  dropped: { index: number; code: string }[];
}

/**
 * Items are independent creations, so each is checked on its own and against the items already
 * accepted, in the model's order. Invalid items are dropped and reported, never repaired.
 */
export function validatePlan(
  value: unknown,
  context: PlanContext,
  conditions: PlanConditions,
): ValidatedPlan {
  const parsed = planProposalSchema.safeParse(value);
  if (!parsed.success)
    throw new ApplicationError(422, 'RECOMMENDATION_INVALID_RESPONSE');
  if (conditions.timezone !== context.timezone)
    throw new ApplicationError(409, 'RECOMMENDATION_STALE_TIMEZONE');
  const proposal = parsed.data;
  const items: PlannedTask[] = [];
  const dropped: ValidatedPlan['dropped'] = [];
  const accepted: Interval[] = [];
  proposal.items.forEach((item, index) => {
    if (items.length >= context.maxItems) {
      dropped.push({ index, code: 'PLAN_TOO_MANY_ITEMS' });
      return;
    }
    const start = Date.parse(item.scheduledAt);
    const code = itemProblem(
      start,
      item.categoryId,
      accepted,
      context,
      conditions,
    );
    if (code) {
      dropped.push({ index, code });
      return;
    }
    const end = start + planBlockMinutes * 60000;
    accepted.push({
      start,
      end,
      taskId: `plan-${index}`,
      categoryId: item.categoryId,
      changed: true,
    });
    items.push({
      index,
      title: item.title,
      categoryId: item.categoryId,
      scheduledAt: new Date(start).toISOString(),
      endsAt: new Date(end).toISOString(),
      durationMinutes: planBlockMinutes,
    });
  });
  return { proposal, items, dropped };
}

/** Error code for one new task at `start`, or null when it fits the agenda and constraints. */
export function itemProblem(
  start: number,
  categoryId: string | null,
  accepted: readonly Interval[],
  context: Pick<PlanContext, 'horizon'>,
  conditions: PlanConditions,
): string | null {
  if (!Number.isFinite(start)) return 'RECOMMENDATION_INVALID_SCHEDULE';
  if (categoryId !== null && !conditions.categoryIds.has(categoryId))
    return 'INVALID_CATEGORY';
  const preferences = conditions.preferences.filter((item) => item.enabled);
  if (preferences.some((item) => item.type === 'ADDITIONAL_CONSTRAINT'))
    return 'RECOMMENDATION_UNVERIFIED_TEXT';
  const end = start + planBlockMinutes * 60000;
  if (
    start < conditions.now.getTime() ||
    start < Date.parse(context.horizon.from) ||
    end > Date.parse(context.horizon.to)
  )
    return 'RECOMMENDATION_OUTSIDE_HORIZON';
  const interval: Interval = {
    start,
    end,
    taskId: 'plan-candidate',
    categoryId,
    changed: true,
  };
  if (
    conditions.unavailable.some((block) =>
      overlaps(interval, {
        start: Date.parse(block.from),
        end: Date.parse(block.to),
      }),
    )
  )
    return 'RECOMMENDATION_UNAVAILABLE';
  try {
    checkAgenda(
      [...existingIntervals(conditions, context), ...accepted, interval],
      preferences,
      conditions.timezone,
    );
  } catch (error) {
    if (error instanceof ApplicationError) return error.code;
    throw error;
  }
  return null;
}

/** Active scheduled tasks near the period; MINIMUM_GAP reaches at most one day. */
function existingIntervals(
  conditions: ValidationConditions,
  context: Pick<PlanContext, 'horizon'>,
): Interval[] {
  const from = Date.parse(context.horizon.from) - 86400000;
  const to = Date.parse(context.horizon.to) + 86400000;
  return conditions.agenda.flatMap((task) =>
    occupiesAgenda(task.status) &&
    task.scheduledAt &&
    task.endsAt &&
    Date.parse(task.endsAt) > from &&
    Date.parse(task.scheduledAt) < to
      ? [
          {
            start: Date.parse(task.scheduledAt),
            end: Date.parse(task.endsAt),
            taskId: task.id,
            categoryId: task.categoryId,
            changed: false,
          },
        ]
      : [],
  );
}
