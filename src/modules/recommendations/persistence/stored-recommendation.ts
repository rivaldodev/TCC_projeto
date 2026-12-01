import { z } from 'zod';
import { ApplicationError } from '../../../shared/application-error.js';
import { recommendationSchema } from '../domain/recommendation.js';
import { recommendationValidationVersion } from '../application/generation-service.js';

const date = z.iso.datetime({ offset: true });
export const unavailableSchema = z
  .array(
    z
      .strictObject({ from: date, to: date })
      .refine((block) => Date.parse(block.from) < Date.parse(block.to)),
  )
  .max(100);
const taskSchema = z.strictObject({
  id: z.uuid(),
  title: z.string().min(1).max(200),
  categoryId: z.uuid().nullable(),
  status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  scheduledAt: date.nullable(),
  endsAt: date.nullable(),
  durationMinutes: z.number().int().min(1).max(1440),
  deadline: date.nullable(),
  flexibility: z.enum(['FLEXIBLE', 'FIXED']),
  canReschedule: z.boolean(),
  version: z.number().int().positive(),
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
  daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7),
  startMinute: z.number().int().min(0).max(1439).nullable(),
  endMinute: z.number().int().min(1).max(1440).nullable(),
  minimumGapMinutes: z.number().int().min(0).max(1440).nullable(),
  enabled: z.boolean(),
  constraintText: z.string().max(2000).nullable(),
});
export const storedContextSchema = z.strictObject({
  version: z.literal(1),
  timezone: z.string().min(1).max(100),
  horizon: z
    .strictObject({ from: date, to: date })
    .refine(
      (value) =>
        Date.parse(value.to) > Date.parse(value.from) &&
        Date.parse(value.to) - Date.parse(value.from) <= 14 * 86400000,
    ),
  affectedTaskId: z.uuid(),
  tasks: z.array(taskSchema).min(1).max(100),
  preferences: z.array(preferenceSchema).max(100),
  additionalContext: z.string().max(2000),
  unavailable: unavailableSchema.default([]),
  /** Present from prompt v4 on (DEC-060); older snapshots have no hobbies. */
  hobbies: z.array(z.string().min(1).max(60)).max(10).optional(),
  /** Present from prompt v5 on (DEC-061). */
  candidateSlots: z
    .array(
      z.strictObject({ scheduledAt: date, inPreferredWindow: z.boolean() }),
    )
    .max(24)
    .optional(),
});
const actionsSchema = z
  .array(
    z.strictObject({
      taskId: z.uuid(),
      expectedVersion: z.number().int().positive(),
      scheduledAt: date,
      endsAt: date,
    }),
  )
  .max(10);

export function readStoredRecommendation(record: {
  contextSnapshot: unknown;
  proposal: unknown;
  validatedActions: unknown;
  validationVersion: string;
}) {
  const context = storedContextSchema.safeParse(record.contextSnapshot);
  const proposal = recommendationSchema.safeParse(record.proposal);
  const actions = actionsSchema.safeParse(record.validatedActions);
  if (
    !context.success ||
    !proposal.success ||
    !actions.success ||
    record.validationVersion !== recommendationValidationVersion
  )
    throw new ApplicationError(409, 'RECOMMENDATION_INVALID_STORED_DATA');
  return {
    context: context.data,
    proposal: proposal.data,
    actions: actions.data,
  };
}
