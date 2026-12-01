import { z } from 'zod';

const date = z.iso.datetime({ offset: true });
export const unavailableSchema = z
  .strictObject({ from: date, to: date })
  .refine((value) => Date.parse(value.to) > Date.parse(value.from));
export const requestInputSchema = z
  .strictObject({
    taskId: z.uuid(),
    from: date,
    to: date,
    unavailable: z.array(unavailableSchema).max(30).default([]),
    additionalContext: z.string().trim().max(2000).default(''),
    idempotencyKey: z.string().trim().min(1).max(128),
  })
  .refine((value) => {
    const from = Date.parse(value.from);
    const to = Date.parse(value.to);
    return (
      to > from &&
      to - from <= 14 * 86400000 &&
      value.unavailable.every(
        (block) => Date.parse(block.from) >= from && Date.parse(block.to) <= to,
      )
    );
  });
export type RequestInput = z.infer<typeof requestInputSchema>;
export const decisionInputSchema = z.discriminatedUnion('decision', [
  z.strictObject({
    decision: z.literal('ACCEPTED'),
    confirmed: z.literal(true),
    /** Plans only: indices of the suggested items the user confirmed (DEC-063). */
    items: z.array(z.int().min(0).max(9)).min(1).max(10).optional(),
  }),
  z.strictObject({
    decision: z.literal('REJECTED'),
    confirmed: z.literal(false),
  }),
]);
