import type { RecommendationContext } from '../../recommendations/domain/context.js';
import { recommendationDecodingSchemaV1 } from './recommendation-decoding.v1.js';

/**
 * v1 narrowed per request (DEC-062): with candidates, the grammar admits exactly one action on
 * affectedTaskId whose scheduledAt is one of the verified starts; without candidates, no action.
 * Actions come before the texts so these describe the choice. The model still chooses which
 * candidate and writes the texts; recommendationSchema and the
 * validator keep checking the answer.
 */
export const recommendationDecodingSchemaV2Version =
  'recommendation-decoding-v2';

export function recommendationDecodingSchemaV2(context: RecommendationContext) {
  const base = recommendationDecodingSchemaV1.schema;
  const item = base.properties.actions.items;
  const starts = (context.candidateSlots ?? []).map((slot) => slot.scheduledAt);
  const actions = starts.length
    ? {
        type: 'array',
        minItems: 1,
        maxItems: 1,
        items: {
          ...item,
          properties: {
            ...item.properties,
            taskId: { type: 'string', const: context.affectedTaskId },
            scheduledAt: { type: 'string', enum: starts },
          },
        },
      }
    : { type: 'array', maxItems: 0, items: item };
  return {
    version: recommendationDecodingSchemaV2Version,
    // Actions first: in EXP-003 the texts were written before the choice and contradicted it.
    schema: {
      ...base,
      required: ['actions', 'summary', 'justification'],
      properties: {
        actions,
        summary: base.properties.summary,
        justification: base.properties.justification,
      },
    },
  };
}
