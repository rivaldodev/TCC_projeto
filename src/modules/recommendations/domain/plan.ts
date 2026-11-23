import { z } from 'zod';
import type { PreferenceFields } from '../../preferences/domain/preference.js';
import { unavailableSchema } from './request.js';

/** Planning requests (DEC-063): the model proposes new tasks; nothing exists until confirmed. */
export const planBlockMinutes = 60;
/** v1 allowed 10 per week; 7 keeps a week inside LLM_TIMEOUT at ~4 tokens/s (EXP-005). */
export const planMaxItems = { DAY: 6, WEEK: 7 } as const;
const date = z.iso.datetime({ offset: true });

export const planInputSchema = z
  .strictObject({
    from: date,
    to: date,
    unavailable: z.array(unavailableSchema).max(30).default([]),
    /** Content guidance only ("quero estudar mais"); never a scheduling rule (DEC-063). */
    additionalContext: z.string().trim().max(500).default(''),
    idempotencyKey: z.string().trim().min(1).max(128),
  })
  .refine((value) => {
    const from = Date.parse(value.from);
    const to = Date.parse(value.to);
    return (
      to > from &&
      to - from <= 7 * 86400000 &&
      value.unavailable.every(
        (block) => Date.parse(block.from) >= from && Date.parse(block.to) <= to,
      )
    );
  });
export type PlanInput = z.infer<typeof planInputSchema>;

/** A period of up to one day is planned as a day; longer ones, up to seven days, as a week. */
export function planPeriod(horizon: { from: string; to: string }) {
  return Date.parse(horizon.to) - Date.parse(horizon.from) <= 86400000
    ? 'DAY'
    : 'WEEK';
}

export interface PlanBlock {
  scheduledAt: string;
  /** Global PREFERRED_WINDOW contains the block. */
  inPreferredWindow: boolean;
  /** Categories whose PREFERRED_WINDOW contains the block. */
  preferredCategoryIds: string[];
}

export interface PlanContext {
  version: 1;
  kind: 'PLAN';
  period: 'DAY' | 'WEEK';
  timezone: string;
  horizon: { from: string; to: string };
  maxItems: number;
  blockMinutes: number;
  categories: { id: string; name: string }[];
  preferences: PreferenceFields[];
  /** Scheduled, active tasks inside the period; they only occupy time. */
  tasks: {
    title: string;
    categoryId: string | null;
    scheduledAt: string;
    endsAt: string;
  }[];
  unavailable: { from: string; to: string }[];
  hobbies: string[];
  additionalContext: string;
  blocks: PlanBlock[];
}

export const planProposalSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        title: z.string().trim().min(1).max(200),
        categoryId: z.uuid().nullable(),
        scheduledAt: date,
        /** Present in task-plan-v1 only; v2 drops it to save generation time. */
        reason: z.string().trim().min(1).max(1000).optional(),
      }),
    )
    .max(10),
  summary: z.string().trim().min(1).max(1000),
  justification: z.string().trim().min(1).max(3000),
});
export type PlanProposal = z.infer<typeof planProposalSchema>;

export interface PlannedTask {
  index: number;
  title: string;
  categoryId: string | null;
  scheduledAt: string;
  endsAt: string;
  durationMinutes: number;
}
