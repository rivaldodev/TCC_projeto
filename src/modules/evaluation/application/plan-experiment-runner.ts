import type { LlmProvider } from '../../llm/llm-provider.js';
import {
  planDecodingSchemaV2Version,
  planMaxTokensV2,
} from '../../llm/prompts/task-plan.v2.js';
import { taskPlanPromptVersionV3 } from '../../llm/prompts/task-plan.v3.js';
import {
  buildPlanContext,
  generatePlan,
} from '../../recommendations/application/plan-generation.js';
import {
  hardwareDescription,
  isStructuralFailure,
  runtimeDescription,
  safeCode,
  serverSnapshot,
  tracedProvider,
  type GenerationTrace,
} from '../../recommendations/application/generation-trace.js';
import { planBlocksVersion } from '../../recommendations/domain/plan-blocks.js';
import {
  planValidationVersion,
  type PlanConditions,
} from '../../recommendations/domain/validate-plan.js';
import {
  experimentProtocolV1,
  experimentSeed,
  protocolSampling,
} from '../domain/protocol.js';
import type { ExperimentResultInput } from '../domain/result.js';
import type { PlanScenarioDefinition } from '../scenarios/plan-scenario-set.v1.js';

export interface PlanExperimentStore {
  savePlanScenario(definition: PlanScenarioDefinition): Promise<{ id: string }>;
  recordedKeys(experimentCode: string): Promise<Set<string>>;
  recordResult(input: ExperimentResultInput): Promise<unknown>;
}

export interface PlanExecutionSummary {
  scenario: string;
  repetition: number;
  seed: number;
  recorded: boolean;
  errorCode: string | null;
  items: number | null;
  dropped: number | null;
  latencyMs: number | null;
}

/**
 * EXP-005: runs the production planning generation and validation over artificial scenarios.
 * Like the reorganization runner, it never touches users, tasks or requests (DEC-055, DEC-063).
 */
export class PlanExperimentRunner {
  constructor(
    private readonly store: PlanExperimentStore,
    private readonly provider: LlmProvider,
    private readonly settings: { model: string; timeoutMs: number },
  ) {}

  async run(
    plan: {
      experimentCode: string;
      scenarioSetVersion: string;
      scenarios: PlanScenarioDefinition[];
      repetitions: number;
    },
    onExecution: (summary: PlanExecutionSummary) => void = () => undefined,
  ): Promise<PlanExecutionSummary[]> {
    const scenarios = [];
    for (const definition of plan.scenarios)
      scenarios.push({
        definition,
        id: (await this.store.savePlanScenario(definition)).id,
      });
    const recorded = await this.store.recordedKeys(plan.experimentCode);
    const summaries: PlanExecutionSummary[] = [];
    for (let repetition = 1; repetition <= plan.repetitions; repetition++)
      for (const scenario of scenarios) {
        const { code, version } = scenario.definition;
        const seed = experimentSeed(code, version, repetition);
        const summary = recorded.has(`${scenario.id}:${repetition}`)
          ? {
              scenario: code,
              repetition,
              seed,
              recorded: false,
              errorCode: null,
              items: null,
              dropped: null,
              latencyMs: null,
            }
          : await this.execute(plan, scenario, repetition, seed);
        summaries.push(summary);
        onExecution(summary);
      }
    return summaries;
  }

  private async execute(
    plan: { experimentCode: string; scenarioSetVersion: string },
    scenario: { id: string; definition: PlanScenarioDefinition },
    repetition: number,
    seed: number,
  ): Promise<PlanExecutionSummary> {
    const startedAt = new Date();
    const started = performance.now();
    const fixture = scenario.definition.fixture;
    const conditions: PlanConditions = {
      now: new Date(fixture.now),
      timezone: fixture.timezone,
      agenda: fixture.agenda,
      agendaComplete: true,
      preferences: fixture.preferences,
      unavailable: [],
      categoryIds: new Set(fixture.categories.map((category) => category.id)),
    };
    const context = buildPlanContext(
      {
        horizon: fixture.horizon,
        unavailable: [],
        additionalContext: fixture.additionalContext,
        hobbies: fixture.hobbies,
        categories: fixture.categories,
      },
      conditions,
    );
    const sampling = {
      ...protocolSampling(seed),
      maxTokens: planMaxTokensV2,
    };
    const trace: GenerationTrace = { structurallyValid: null };
    const deadline = AbortSignal.timeout(this.settings.timeoutMs);
    let modelVersion: unknown = null;
    let items: unknown[] | null = null;
    let dropped: { index: number; code: string }[] = [];
    let errorCode: string | null = null;
    try {
      modelVersion = await serverSnapshot(this.provider, deadline);
      const generated = await generatePlan(
        tracedProvider(this.provider, trace),
        context,
        () => Promise.resolve(conditions),
        deadline,
        sampling,
        this.settings.timeoutMs,
      );
      dropped = generated.dropped;
      if (dropped.length) errorCode = `PLAN_DROPPED_${dropped[0]?.code ?? ''}`;
      else items = generated.items;
    } catch (error) {
      errorCode = deadline.aborted ? 'LLM_TIMEOUT' : safeCode(error);
      if (isStructuralFailure(errorCode)) trace.structurallyValid = false;
    }
    const latencyMs =
      trace.metric?.latencyMs ?? Math.round(performance.now() - started);
    await this.store.recordResult({
      experimentCode: plan.experimentCode,
      scenarioId: scenario.id,
      repetition,
      seed,
      model: this.settings.model || 'unconfigured',
      modelVersion,
      promptVersion: taskPlanPromptVersionV3,
      validationVersion: planValidationVersion,
      parameters: {
        protocolVersion: experimentProtocolV1.version,
        samplingVersion: experimentProtocolV1.sampling.version,
        scenarioSetVersion: plan.scenarioSetVersion,
        scenarioVersion: scenario.definition.version,
        decodingSchemaVersion: planDecodingSchemaV2Version,
        planBlocksVersion,
        ...sampling,
        timeoutMs: this.settings.timeoutMs,
        droppedItems: dropped,
        ...(trace.messagesSha256 === undefined
          ? {}
          : { messagesSha256: trace.messagesSha256 }),
      },
      runtime: runtimeDescription(),
      hardware: hardwareDescription(),
      input: { ...context },
      rawOutput: trace.rawOutput ?? null,
      output: trace.output ?? null,
      validatedActions: items,
      structurallyValid: trace.structurallyValid,
      semanticallyValid:
        items !== null ? true : trace.structurallyValid === true ? false : null,
      errorCode,
      latencyMs,
      promptTokens: trace.metric?.promptTokens ?? null,
      completionTokens: trace.metric?.completionTokens ?? null,
      startedAt,
      finishedAt: new Date(),
    });
    return {
      scenario: scenario.definition.code,
      repetition,
      seed,
      recorded: true,
      errorCode,
      items: items?.length ?? null,
      dropped: dropped.length,
      latencyMs,
    };
  }
}
