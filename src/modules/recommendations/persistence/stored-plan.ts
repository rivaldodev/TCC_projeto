import { z } from 'zod';
import { ApplicationError } from '../../../shared/application-error.js';
import { planProposalSchema } from '../domain/plan.js';
import { planValidationVersion } from '../domain/validate-plan.js';

const date = z.iso.datetime({ offset: true });
const storedPlanContextSchema = z.looseObject({
  version: z.literal(1),
  kind: z.literal('PLAN'),
  timezone: z.string().min(1),
  horizon: z.strictObject({ from: date, to: date }),
  maxItems: z.int().min(1).max(10),
  categories: z
    .array(z.strictObject({ id: z.uuid(), name: z.string() }))
    .max(100),
  additionalContext: z.string().max(500),
});
const storedItemsSchema = z
  .array(
    z.strictObject({
      index: z.int().min(0).max(9),
      title: z.string().min(1).max(200),
      categoryId: z.uuid().nullable(),
      scheduledAt: date,
      endsAt: date,
      durationMinutes: z.int().min(1).max(1440),
    }),
  )
  .max(10);

export function readStoredPlan(record: {
  contextSnapshot: unknown;
  proposal: unknown;
  validatedActions: unknown;
  validationVersion: string;
}) {
  const context = storedPlanContextSchema.safeParse(record.contextSnapshot);
  const proposal = planProposalSchema.safeParse(record.proposal);
  const items = storedItemsSchema.safeParse(record.validatedActions);
  if (
    !context.success ||
    !proposal.success ||
    !items.success ||
    record.validationVersion !== planValidationVersion ||
    items.data.some((item) => !proposal.data.items[item.index])
  )
    throw new ApplicationError(409, 'RECOMMENDATION_INVALID_STORED_DATA');
  return { context: context.data, proposal: proposal.data, items: items.data };
}

export function planRecommendationDto(record: {
  id: string;
  contextSnapshot: unknown;
  proposal: unknown;
  validatedActions: unknown;
  validationVersion: string;
  decision: { decision: string; selectedItems: number[] } | null;
}) {
  const stored = readStoredPlan(record);
  const names = new Map(
    stored.context.categories.map((category) => [category.id, category.name]),
  );
  return {
    id: record.id,
    kind: 'PLAN' as const,
    summary: stored.proposal.summary,
    justification: stored.proposal.justification,
    actions: [],
    items: stored.items.map((item) => ({
      index: item.index,
      title: item.title,
      categoryId: item.categoryId,
      categoryName: item.categoryId
        ? (names.get(item.categoryId) ?? null)
        : null,
      scheduledAt: item.scheduledAt,
      endsAt: item.endsAt,
      durationMinutes: item.durationMinutes,
      reason: stored.proposal.items[item.index]?.reason ?? null,
    })),
    discardedItems: stored.proposal.items.length - stored.items.length,
    decision: record.decision?.decision ?? null,
    selectedItems: record.decision?.selectedItems ?? [],
  };
}
