import type { RecommendationContext } from '../../recommendations/domain/context.js';
import { recommendationDecodingSchemaV2 } from './recommendation-decoding.v2.js';
import { taskRecommendationInputV5 } from './task-recommendation.v5.js';

/**
 * Same messages as v5; only the generation grammar changes (DEC-062). In EXP-003 the model
 * answered "no valid slot" in 27 of 40 solvable runs despite verified candidates, so the
 * grammar now requires choosing one of them when any exists.
 */
export const taskRecommendationPromptVersionV6 = 'task-recommendation-v6';

export function taskRecommendationInputV6(context: RecommendationContext) {
  return {
    ...taskRecommendationInputV5(context),
    promptVersion: taskRecommendationPromptVersionV6,
    decodingSchema: recommendationDecodingSchemaV2(context),
  };
}
