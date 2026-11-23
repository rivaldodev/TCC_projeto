import { Temporal } from '@js-temporal/polyfill';
import { ApplicationError } from '../../../shared/application-error.js';
import type { RecommendationContext } from './context.js';
import { preferenceApplies } from './schedule-validation.js';
import {
  validateRecommendation,
  type ValidationConditions,
} from './validate-recommendation.js';

/**
 * Deterministic candidate starts for the affected task (DEC-061). Each candidate is a one-action
 * proposal that already passed the production validator, so the model only chooses among
 * verified options. The validator still checks the model's final answer.
 */
export const candidateSlotsVersion = 'candidate-slots-v1';
const stepMs = 30 * 60000;
const maxSlots = 24;
const maxPreferred = 12;

export interface CandidateSlot {
  scheduledAt: string;
  inPreferredWindow: boolean;
}

export function candidateSlots(
  context: RecommendationContext,
  conditions: ValidationConditions,
): CandidateSlot[] {
  const task = context.tasks.find((item) => item.id === context.affectedTaskId);
  if (!task) return [];
  const from = Date.parse(context.horizon.from);
  const to = Date.parse(context.horizon.to);
  const duration = task.durationMinutes * 60000;
  const first =
    Math.ceil(Math.max(from, conditions.now.getTime()) / stepMs) * stepMs;
  const valid: { start: number; preferred: boolean }[] = [];
  for (let start = first; start + duration <= to; start += stepMs) {
    if (!passes(context, conditions, task.id, start)) continue;
    valid.push({
      start,
      preferred: inPreferredWindow(
        start,
        start + duration,
        task.categoryId,
        conditions,
      ),
    });
  }
  const preferred = valid
    .filter((slot) => slot.preferred)
    .slice(0, maxPreferred);
  const others = spread(
    valid.filter((slot) => !slot.preferred),
    maxSlots - preferred.length,
  );
  return [...preferred, ...others]
    .sort((left, right) => left.start - right.start)
    .map((slot) => ({
      scheduledAt: localIso(slot.start, conditions.timezone),
      inPreferredWindow: slot.preferred,
    }));
}

function passes(
  context: RecommendationContext,
  conditions: ValidationConditions,
  taskId: string,
  start: number,
): boolean {
  const probe = {
    summary: 'Candidato',
    justification: 'Candidato',
    actions: [
      {
        type: 'RESCHEDULE',
        taskId,
        scheduledAt: new Date(start).toISOString(),
        reason: 'Candidato',
      },
    ],
  };
  try {
    validateRecommendation(probe, context, conditions);
    return true;
  } catch (error) {
    // A rejected probe only means this start is not a valid option.
    if (error instanceof ApplicationError) return false;
    throw error;
  }
}

/** Evenly spaced subset, keeping the first and last options. */
function spread<T>(items: T[], count: number): T[] {
  if (count <= 0) return [];
  if (items.length <= count) return items;
  if (count === 1) return items.slice(0, 1);
  return Array.from(
    { length: count },
    (_, index) =>
      items[Math.round((index * (items.length - 1)) / (count - 1))] as T,
  );
}

function inPreferredWindow(
  start: number,
  end: number,
  categoryId: string | null,
  conditions: ValidationConditions,
): boolean {
  const local = Temporal.Instant.fromEpochMilliseconds(
    start,
  ).toZonedDateTimeISO(conditions.timezone);
  const finish = Temporal.Instant.fromEpochMilliseconds(end).toZonedDateTimeISO(
    conditions.timezone,
  );
  const startMinute = local.hour * 60 + local.minute;
  const sameDay =
    Temporal.PlainDate.compare(local.toPlainDate(), finish.toPlainDate()) === 0;
  const endMinute = sameDay ? finish.hour * 60 + finish.minute : 1440;
  return conditions.preferences.some(
    (preference) =>
      preference.enabled &&
      preference.type === 'PREFERRED_WINDOW' &&
      preferenceApplies(preference, categoryId) &&
      preference.startMinute !== null &&
      preference.endMinute !== null &&
      preference.daysOfWeek.includes(local.dayOfWeek % 7) &&
      startMinute >= preference.startMinute &&
      endMinute <= preference.endMinute &&
      (sameDay || (finish.hour === 0 && finish.minute === 0)),
  );
}

function localIso(epoch: number, timezone: string): string {
  return Temporal.Instant.fromEpochMilliseconds(epoch)
    .toZonedDateTimeISO(timezone)
    .toString({ timeZoneName: 'never' });
}
