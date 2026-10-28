import {
  LlmError,
  type LlmMetric,
  type LlmProvider,
  type GenerationInput,
} from '../../llm/llm-provider.js';
import { taskRecommendationInput } from '../../llm/prompts/task-recommendation.v1.js';
import type { RecommendationContext } from '../domain/context.js';
import type { RecommendationProposal } from '../domain/recommendation.js';
import {
  validateRecommendation,
  type ValidationConditions,
  type ValidatedRecommendation,
} from '../domain/validate-recommendation.js';

export const recommendationValidationVersion = 'recommendation-validation-v1';

export interface GeneratedRecommendation extends ValidatedRecommendation {
  context: RecommendationContext;
  metric: LlmMetric;
  validationVersion: string;
}

export class RecommendationGenerationService {
  constructor(
    private readonly provider: LlmProvider,
    private readonly inputFactory: (
      context: RecommendationContext,
    ) => GenerationInput<RecommendationProposal> = taskRecommendationInput,
  ) {}

  async generate(
    context: RecommendationContext,
    readCurrentConditions: () => Promise<ValidationConditions>,
    signal?: AbortSignal,
  ): Promise<GeneratedRecommendation> {
    checkCancellation(signal);
    const snapshot = structuredClone(context);
    const result = await this.provider.generateRecommendation(
      this.inputFactory(snapshot),
      signal,
    );
    checkCancellation(signal);
    const conditions = await readCurrentConditions();
    checkCancellation(signal);
    const validated = validateRecommendation(result.data, snapshot, conditions);
    return {
      ...validated,
      context: snapshot,
      metric: result.metric,
      validationVersion: recommendationValidationVersion,
    };
  }
}

function checkCancellation(signal?: AbortSignal): void {
  if (signal?.aborted) throw new LlmError('LLM_CANCELLED');
}
