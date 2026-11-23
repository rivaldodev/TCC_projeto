import { Temporal } from '@js-temporal/polyfill';
import { preferenceApplies } from './schedule-validation.js';
import { spread } from './spread.js';
import { planBlockMinutes, type PlanBlock, type PlanContext } from './plan.js';
import { itemProblem, type PlanConditions } from './validate-plan.js';

/**
 * Free one-hour blocks for a plan (DEC-063). Each block passes the same item check the
 * validator applies, without a category; category-scoped constraints are checked per item.
 * Blocks start on whole local hours inside the waking window below.
 */
export const planBlocksVersion = 'plan-blocks-v2';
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
  const preferred = valid
    .filter(
      (block) => block.inPreferredWindow || block.preferredCategoryIds.length,
    )
    .slice(0, maxPreferred);
  const chosen = new Set(preferred);
  const others = spread(
    valid.filter((block) => !chosen.has(block)),
    maxBlocks - preferred.length,
  );
  return [...preferred, ...others].sort(
    (left, right) =>
      Date.parse(left.scheduledAt) - Date.parse(right.scheduledAt),
  );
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
