import { Temporal } from '@js-temporal/polyfill';
import { ApplicationError } from '../../../shared/application-error.js';
import type { PreferenceFields } from '../../preferences/domain/preference.js';

export interface Interval {
  start: number;
  end: number;
  taskId: string;
  categoryId: string | null;
  changed: boolean;
}

export function overlaps(
  left: Pick<Interval, 'start' | 'end'>,
  right: Pick<Interval, 'start' | 'end'>,
): boolean {
  return left.start < right.end && right.start < left.end;
}

export function preferenceApplies(
  preference: PreferenceFields,
  categoryId: string | null,
): boolean {
  return preference.categoryId === null || preference.categoryId === categoryId;
}

export function checkAgenda(
  intervals: Interval[],
  preferences: readonly PreferenceFields[],
  timezone: string,
): void {
  for (let index = 0; index < intervals.length; index++) {
    const left = intervals[index];
    if (!left) continue;
    for (const right of intervals.slice(index + 1)) {
      if (!left.changed && !right.changed) continue;
      if (overlaps(left, right))
        throw new ApplicationError(422, 'RECOMMENDATION_CONFLICT');
      for (const preference of preferences) {
        if (
          !preference.enabled ||
          preference.type !== 'MINIMUM_GAP' ||
          (!preferenceApplies(preference, left.categoryId) &&
            !preferenceApplies(preference, right.categoryId))
        )
          continue;
        const gap = preference.minimumGapMinutes;
        if (gap === null || !Number.isInteger(gap) || gap < 0 || gap > 1440)
          throw new ApplicationError(422, 'RECOMMENDATION_INVALID_CONSTRAINT');
        if (
          Math.max(right.start - left.end, left.start - right.end) <
          gap * 60000
        )
          throw new ApplicationError(422, 'RECOMMENDATION_MINIMUM_GAP');
      }
    }
    if (left.changed) checkAvoidedWindows(left, preferences, timezone);
  }
}

function checkAvoidedWindows(
  interval: Interval,
  preferences: readonly PreferenceFields[],
  timezone: string,
): void {
  let first: Temporal.PlainDate;
  let last: Temporal.PlainDate;
  try {
    first = Temporal.Instant.fromEpochMilliseconds(interval.start)
      .toZonedDateTimeISO(timezone)
      .toPlainDate();
    last = Temporal.Instant.fromEpochMilliseconds(interval.end - 1)
      .toZonedDateTimeISO(timezone)
      .toPlainDate();
  } catch {
    throw new ApplicationError(422, 'RECOMMENDATION_INVALID_TIMEZONE');
  }
  for (const preference of preferences) {
    if (
      !preference.enabled ||
      preference.type !== 'AVOID_WINDOW' ||
      !preferenceApplies(preference, interval.categoryId)
    )
      continue;
    const { startMinute, endMinute, daysOfWeek } = preference;
    if (
      startMinute === null ||
      endMinute === null ||
      !Number.isInteger(startMinute) ||
      !Number.isInteger(endMinute) ||
      startMinute < 0 ||
      startMinute >= endMinute ||
      endMinute > 1440 ||
      !daysOfWeek.length ||
      daysOfWeek.some((day) => !Number.isInteger(day) || day < 0 || day > 6)
    )
      throw new ApplicationError(422, 'RECOMMENDATION_INVALID_CONSTRAINT');
    for (
      let day = first;
      Temporal.PlainDate.compare(day, last) <= 0;
      day = day.add({ days: 1 })
    ) {
      if (!daysOfWeek.includes(day.dayOfWeek % 7)) continue;
      const start = boundary(day, startMinute, timezone, 'earlier');
      const end = boundary(day, endMinute, timezone, 'later');
      if (overlaps(interval, { start, end }))
        throw new ApplicationError(422, 'RECOMMENDATION_AVOID_WINDOW');
    }
  }
}

function boundary(
  day: Temporal.PlainDate,
  minute: number,
  timezone: string,
  disambiguation: 'earlier' | 'later',
): number {
  const date = minute === 1440 ? day.add({ days: 1 }) : day;
  const minutes = minute % 1440;
  return date
    .toPlainDateTime({ hour: Math.floor(minutes / 60), minute: minutes % 60 })
    .toZonedDateTime(timezone, { disambiguation }).epochMilliseconds;
}
