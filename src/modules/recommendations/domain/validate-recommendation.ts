import { z } from 'zod';
import { ApplicationError } from '../../../shared/application-error.js';
import { occupiesAgenda } from '../../tasks/domain/task.js';
import type { PreferenceFields } from '../../preferences/domain/preference.js';
import type { ContextTask, RecommendationContext } from './context.js';
import {
  recommendationSchema,
  type RecommendationProposal,
} from './recommendation.js';
import {
  checkAgenda,
  overlaps,
  preferenceApplies,
  type Interval,
} from './schedule-validation.js';

export interface ValidationConditions {
  now: Date;
  timezone: string;
  agenda: readonly ContextTask[];
  agendaComplete: boolean;
  preferences: readonly PreferenceFields[];
  unavailable: readonly { from: string; to: string }[];
}
export interface ValidatedAction {
  taskId: string;
  expectedVersion: number;
  scheduledAt: Date;
  endsAt: Date;
}
export interface ValidatedRecommendation {
  proposal: RecommendationProposal;
  actions: ValidatedAction[];
}

const instant = z.iso.datetime({ offset: true });
function epoch(value: string): number {
  if (!instant.safeParse(value).success)
    throw new ApplicationError(422, 'RECOMMENDATION_INVALID_SCHEDULE');
  return new Date(value).getTime();
}

export function validateRecommendation(
  value: unknown,
  context: RecommendationContext,
  conditions: ValidationConditions,
): ValidatedRecommendation {
  const parsed = recommendationSchema.safeParse(value);
  if (!parsed.success)
    throw new ApplicationError(422, 'RECOMMENDATION_INVALID_RESPONSE');
  const proposal = parsed.data;
  if (!Number.isFinite(conditions.now.getTime()))
    throw new ApplicationError(422, 'RECOMMENDATION_INVALID_SCHEDULE');
  if (conditions.timezone !== context.timezone)
    throw new ApplicationError(409, 'RECOMMENDATION_STALE_TIMEZONE');
  try {
    new Intl.DateTimeFormat('pt-BR', { timeZone: conditions.timezone });
  } catch {
    throw new ApplicationError(422, 'RECOMMENDATION_INVALID_TIMEZONE');
  }
  const from = epoch(context.horizon.from);
  const to = epoch(context.horizon.to);
  if (to <= from || to - from > 14 * 86400000)
    throw new ApplicationError(422, 'RECOMMENDATION_INVALID_HORIZON');
  if (!proposal.actions.length) return { proposal, actions: [] };
  if (
    !conditions.agendaComplete ||
    conditions.agenda.length > 1000 ||
    conditions.preferences.length > 100
  )
    throw new ApplicationError(422, 'RECOMMENDATION_INCOMPLETE_AGENDA');
  const preferences = conditions.preferences.filter(
    (preference) => preference.enabled,
  );
  if (
    context.additionalContext.trim() ||
    preferences.some(
      (preference) => preference.type === 'ADDITIONAL_CONSTRAINT',
    )
  )
    throw new ApplicationError(422, 'RECOMMENDATION_UNVERIFIED_TEXT');
  const snapshots = uniqueTasks(context.tasks);
  const current = uniqueTasks(conditions.agenda);
  const changed = new Set<string>();
  const actions: ValidatedAction[] = [];
  for (const action of proposal.actions) {
    if (changed.has(action.taskId))
      throw new ApplicationError(422, 'RECOMMENDATION_DUPLICATE_TASK');
    const before = snapshots.get(action.taskId);
    const task = current.get(action.taskId);
    if (!before) throw new ApplicationError(422, 'RECOMMENDATION_UNKNOWN_TASK');
    if (
      !task ||
      task.version !== before.version ||
      !occupiesAgenda(task.status)
    )
      throw new ApplicationError(409, 'RECOMMENDATION_STALE_TASK');
    if (task.flexibility === 'FIXED' || !task.canReschedule)
      throw new ApplicationError(422, 'RECOMMENDATION_FIXED_TASK');
    const start = epoch(action.scheduledAt);
    if (
      !Number.isInteger(task.durationMinutes) ||
      task.durationMinutes < 1 ||
      task.durationMinutes > 1440
    )
      throw new ApplicationError(422, 'RECOMMENDATION_INVALID_SCHEDULE');
    const end = start + task.durationMinutes * 60000;
    if (start < conditions.now.getTime() || start < from || end > to)
      throw new ApplicationError(422, 'RECOMMENDATION_OUTSIDE_HORIZON');
    if (task.deadline && end > epoch(task.deadline))
      throw new ApplicationError(422, 'RECOMMENDATION_DEADLINE');
    if (task.scheduledAt && start === epoch(task.scheduledAt))
      throw new ApplicationError(422, 'RECOMMENDATION_NO_CHANGE');
    if (
      task.scheduledAt &&
      preferences.some(
        (preference) =>
          preference.type === 'KEEP_ORIGINAL_TIME' &&
          preferenceApplies(preference, task.categoryId),
      )
    )
      throw new ApplicationError(422, 'RECOMMENDATION_KEEP_ORIGINAL');
    changed.add(task.id);
    actions.push({
      taskId: task.id,
      expectedVersion: task.version,
      scheduledAt: new Date(start),
      endsAt: new Date(end),
    });
  }
  if (!changed.has(context.affectedTaskId))
    throw new ApplicationError(422, 'RECOMMENDATION_AFFECTED_TASK_REQUIRED');
  const intervals = finalAgenda(current, actions);
  const blocks = conditions.unavailable.map((block) => {
    const start = epoch(block.from);
    const end = epoch(block.to);
    if (end <= start)
      throw new ApplicationError(422, 'RECOMMENDATION_INVALID_UNAVAILABILITY');
    return { start, end };
  });
  for (const interval of intervals)
    if (interval.changed && blocks.some((block) => overlaps(interval, block)))
      throw new ApplicationError(422, 'RECOMMENDATION_UNAVAILABLE');
  checkAgenda(intervals, preferences, conditions.timezone);
  return { proposal, actions };
}

function uniqueTasks(tasks: readonly ContextTask[]): Map<string, ContextTask> {
  const result = new Map<string, ContextTask>();
  for (const task of tasks) {
    if (result.has(task.id))
      throw new ApplicationError(422, 'RECOMMENDATION_INVALID_AGENDA');
    result.set(task.id, task);
  }
  return result;
}

function finalAgenda(
  tasks: Map<string, ContextTask>,
  changes: ValidatedAction[],
): Interval[] {
  const changed = new Map(changes.map((action) => [action.taskId, action]));
  const result: Interval[] = [];
  for (const task of tasks.values()) {
    if (!occupiesAgenda(task.status)) continue;
    const action = changed.get(task.id);
    const start =
      action?.scheduledAt.getTime() ??
      (task.scheduledAt ? epoch(task.scheduledAt) : null);
    const end =
      action?.endsAt.getTime() ?? (task.endsAt ? epoch(task.endsAt) : null);
    if (
      (start === null) !== (end === null) ||
      (start !== null && end !== null && end <= start)
    )
      throw new ApplicationError(422, 'RECOMMENDATION_INVALID_AGENDA');
    if (start !== null && end !== null)
      result.push({
        start,
        end,
        taskId: task.id,
        categoryId: task.categoryId,
        changed: Boolean(action),
      });
  }
  return result;
}
