import { z } from 'zod';
import type { PreferenceFields } from '../domain/preference.js';

const common = {
  categoryId: z.uuid().nullable().default(null),
  enabled: z.boolean().default(true),
};
const windowFields = {
  ...common,
  daysOfWeek: z
    .array(z.number().int().min(0).max(6))
    .min(1)
    .max(7)
    .refine((days) => new Set(days).size === days.length),
  startMinute: z.number().int().min(0).max(1439),
  endMinute: z.number().int().min(1).max(1440),
};

export const preferenceSchema = z
  .discriminatedUnion('type', [
    z.strictObject({ ...windowFields, type: z.literal('PREFERRED_WINDOW') }),
    z.strictObject({ ...windowFields, type: z.literal('AVOID_WINDOW') }),
    z.strictObject({
      ...common,
      type: z.literal('MINIMUM_GAP'),
      minimumGapMinutes: z.number().int().min(0).max(1440),
    }),
    z.strictObject({
      ...common,
      categoryId: z.uuid(),
      type: z.literal('PRIORITY_CATEGORY'),
    }),
    z.strictObject({ ...common, type: z.literal('KEEP_ORIGINAL_TIME') }),
    z.strictObject({
      ...common,
      type: z.literal('ADDITIONAL_CONSTRAINT'),
      constraintText: z.string().trim().min(1).max(2000),
    }),
  ])
  .refine(
    (input) => !('startMinute' in input) || input.startMinute < input.endMinute,
  )
  .transform((input): PreferenceFields => ({
    type: input.type,
    categoryId: input.categoryId,
    enabled: input.enabled,
    daysOfWeek:
      'daysOfWeek' in input ? [...input.daysOfWeek].sort((a, b) => a - b) : [],
    startMinute: 'startMinute' in input ? input.startMinute : null,
    endMinute: 'endMinute' in input ? input.endMinute : null,
    minimumGapMinutes:
      'minimumGapMinutes' in input ? input.minimumGapMinutes : null,
    constraintText: 'constraintText' in input ? input.constraintText : null,
  }));
