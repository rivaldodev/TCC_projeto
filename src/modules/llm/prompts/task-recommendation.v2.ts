import type { RecommendationContext } from '../../recommendations/domain/context.js';
import { taskRecommendationInput } from './task-recommendation.v1.js';
import { recommendationDecodingSchemaV1 } from './recommendation-decoding.v1.js';

export const taskRecommendationPromptVersionV2 = 'task-recommendation-v2';

export function taskRecommendationInputV2(context: RecommendationContext) {
  const previous = taskRecommendationInput(context);
  return {
    ...previous,
    promptVersion: taskRecommendationPromptVersionV2,
    decodingSchema: recommendationDecodingSchemaV1,
    messages: [
      {
        role: 'system' as const,
        content: `${previous.messages[0]?.content ?? ''}\nO campo unavailable contém intervalos de indisponibilidade estruturados, com início from e fim to. Nenhuma ação proposta pode intersectar esses intervalos; use limites semiabertos. A tarefa afetada deve ser reagendada se houver ações.\nSe additionalContext não estiver vazio ou houver preferência ADDITIONAL_CONSTRAINT habilitada, retorne actions vazio: o sistema não consegue validar restrições textuais. Não ignore esse limite.`,
      },
      { role: 'user' as const, content: JSON.stringify(context) },
    ],
  };
}
