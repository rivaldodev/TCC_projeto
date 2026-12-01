import {
  LlmError,
  type LlmMetric,
  type LlmProvider,
  type SamplingParameters,
} from '../../llm/llm-provider.js';
import { planProposalFromOutput } from '../../llm/prompts/task-plan.v2.js';
import { taskPlanInputV3 } from '../../llm/prompts/task-plan.v3.js';
import { occupiesAgenda } from '../../tasks/domain/task.js';
import { planBlocks } from '../domain/plan-blocks.js';
import {
  planBlockMinutes,
  planMaxItems,
  planPeriod,
  type PlanContext,
} from '../domain/plan.js';
import {
  validatePlan,
  type PlanConditions,
  type ValidatedPlan,
} from '../domain/validate-plan.js';

export interface PlanRequestData {
  horizon: { from: string; to: string };
  unavailable: { from: string; to: string }[];
  additionalContext: string;
  hobbies: string[];
  categories: { id: string; name: string }[];
}

/** Selects only what planning needs: the period's tasks, categories, preferences and profile. */
export function buildPlanContext(
  request: PlanRequestData,
  conditions: PlanConditions,
): PlanContext {
  const period: PlanContext['period'] = planPeriod(request.horizon);
  const from = Date.parse(request.horizon.from);
  const to = Date.parse(request.horizon.to);
  const base = {
    version: 1 as const,
    kind: 'PLAN' as const,
    period,
    timezone: conditions.timezone,
    horizon: request.horizon,
    maxItems: planMaxItems[period],
    blockMinutes: planBlockMinutes,
    categories: request.categories,
    preferences: [...conditions.preferences],
    tasks: conditions.agenda
      .filter(
        (task) =>
          occupiesAgenda(task.status) &&
          task.scheduledAt !== null &&
          task.endsAt !== null &&
          Date.parse(task.endsAt) > from &&
          Date.parse(task.scheduledAt) < to,
      )
      .slice(0, 100)
      .map((task) => ({
        title: task.title,
        categoryId: task.categoryId,
        scheduledAt: task.scheduledAt ?? '',
        endsAt: task.endsAt ?? '',
      })),
    unavailable: request.unavailable,
    hobbies: request.hobbies,
    additionalContext: request.additionalContext,
    blocks: [],
  };
  return { ...base, blocks: planBlocks(base, conditions) };
}

export interface GeneratedPlan extends ValidatedPlan {
  context: PlanContext;
  metric: LlmMetric;
}

export async function generatePlan(
  provider: LlmProvider,
  context: PlanContext,
  readCurrentConditions: () => Promise<PlanConditions>,
  signal?: AbortSignal,
  sampling?: SamplingParameters,
  timeoutMs?: number,
): Promise<GeneratedPlan> {
  if (signal?.aborted) throw new LlmError('LLM_CANCELLED');
  const snapshot = structuredClone(context);
  const result = await provider.generateRecommendation(
    {
      ...taskPlanInputV3(snapshot),
      ...(sampling ? { sampling } : {}),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    },
    signal,
  );
  if (signal?.aborted) throw new LlmError('LLM_CANCELLED');
  const validated = validatePlan(
    planProposalFromOutput(result.data, snapshot),
    snapshot,
    await readCurrentConditions(),
  );
  return { ...validated, context: snapshot, metric: result.metric };
}
