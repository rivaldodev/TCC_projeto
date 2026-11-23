import { Temporal } from '@js-temporal/polyfill';
import { preferenceApplies } from './schedule-validation.js';
import { spread } from './spread.js';
import { planBlockMinutes, type PlanBlock, type PlanContext } from './plan.js';
import { itemProblem, type PlanConditions } from './validate-plan.js';

/**
 * Free one-hour blocks for a plan (DEC-063).
 * v3: blocks are at least 2 h apart (one free hour between any two) and preferred-window blocks
 * come first. In EXP-006 (v2) the model took the first N consecutive blocks in 24 of 25 day plans,
 * piling the morning and breaking MINIMUM_GAP; the spacing now comes from the system. Each block passes the same item check the
 * validator applies, without a category; category-scoped constraints are checked per item.
 * Blocks start on whole local hours inside the waking window below.
 */
export const planBlocksVersion = 'plan-blocks-v3';
const minSpacingMs = 2 * 3600000;
const firstHour = 7;
const lastStartHour = 21;
/** v1 sent 40 (20 preferred); fewer blocks shorten the prompt (EXP-005 timeout). */
const maxBlocks = 24;
const maxPreferred = 12;

export function planBlocks(
  context: Pick<PlanContext, 'horizon' | 'timezone'>,
  conditions: PlanConditions,
): PlanBlock[] {
  const from = Date.parse(context.horizon.from);
  const to = Date.parse(context.horizon.to);
  let day = Temporal.Instant.fromEpochMilliseconds(from)
    .toZonedDateTimeISO(context.timezone)
    .toPlainDate();
  const valid: PlanBlock[] = [];
  for (let guard = 0; guard < 9; guard++, day = day.add({ days: 1 })) {
    for (let hour = firstHour; hour <= lastStartHour; hour++) {
      const start = day
        .toPlainDateTime({ hour })
        .toZonedDateTime(context.timezone, {
          disambiguation: 'later',
        }).epochMilliseconds;
      if (start + planBlockMinutes * 60000 > to) break;
      if (start < from) continue;
      if (itemProblem(start, null, [], context, conditions)) continue;
      valid.push(describe(start, context.timezone, conditions));
    }
  }
  const isPreferred = (block: PlanBlock) =>
    block.inPreferredWindow || block.preferredCategoryIds.length > 0;
  const taken: number[] = [];
  const spaced = (block: PlanBlock) => {
    const start = Date.parse(block.scheduledAt);
    if (taken.some((other) => Math.abs(other - start) < minSpacingMs))
      return false;
    taken.push(start);
    return true;
  };
  const preferred = valid
    .filter(isPreferred)
    .filter(spaced)
    .slice(0, maxPreferred);
  const others = spread(
    valid.filter((block) => !isPreferred(block)).filter(spaced),
    maxBlocks - preferred.length,
  );
  return [...preferred, ...others];
}

function describe(
  start: number,
  timezone: string,
  conditions: PlanConditions,
): PlanBlock {
  const local =
    Temporal.Instant.fromEpochMilliseconds(start).toZonedDateTimeISO(timezone);
  const begin = local.hour * 60 + local.minute;
  const finish = begin + planBlockMinutes;
  const windows = conditions.preferences.filter(
    (preference) =>
      preference.enabled &&
      preference.type === 'PREFERRED_WINDOW' &&
      preference.startMinute !== null &&
      preference.endMinute !== null &&
      preference.daysOfWeek.includes(local.dayOfWeek % 7) &&
      begin >= preference.startMinute &&
      finish <= preference.endMinute,
  );
  return {
    scheduledAt: local.toString({ timeZoneName: 'never' }),
    inPreferredWindow: windows.some((window) =>
      preferenceApplies(window, null),
    ),
    preferredCategoryIds: [
      ...new Set(
        windows.flatMap((window) =>
          window.categoryId === null ? [] : [window.categoryId],
        ),
      ),
    ],
  };
}
