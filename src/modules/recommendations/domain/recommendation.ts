import { z } from 'zod';

export const recommendationSchema = z.strictObject({
  summary: z.string().trim().min(1).max(1000),
  justification: z.string().trim().min(1).max(3000),
  actions: z
    .array(
      z.strictObject({
        type: z.literal('RESCHEDULE'),
        taskId: z.uuid(),
        scheduledAt: z.iso.datetime({ offset: true }),
        reason: z.string().trim().min(1).max(1000),
      }),
    )
    .max(10),
});
export type RecommendationProposal = z.infer<typeof recommendationSchema>;
