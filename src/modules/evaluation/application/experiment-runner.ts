import type { LlmProvider } from '../../llm/llm-provider.js';
import {
  taskRecommendationInputV3,
  taskRecommendationPromptVersionV3,
} from '../../llm/prompts/task-recommendation.v3.js';
import {
  taskRecommendationInputV4,
  taskRecommendationPromptVersionV4,
} from '../../llm/prompts/task-recommendation.v4.js';
import {
  taskRecommendationInputV5,
  taskRecommendationPromptVersionV5,
} from '../../llm/prompts/task-recommendation.v5.js';
import {
  candidateSlots,
  candidateSlotsVersion,
} from '../../recommendations/domain/candidate-slots.js';
import {
  taskRecommendationInputV6,
  taskRecommendationPromptVersionV6,
} from '../../llm/prompts/task-recommendation.v6.js';
import { recommendationDecodingSchemaV2Version } from '../../llm/prompts/recommendation-decoding.v2.js';
import { experimentProfileV1 } from '../scenarios/experiment-profile.v1.js';
import { recommendationDecodingSchemaV1 } from '../../llm/prompts/recommendation-decoding.v1.js';
import { RecommendationGenerationService } from '../../recommendations/application/generation-service.js';
import {
  hardwareDescription,
  isStructuralFailure,
  runtimeDescription,
  safeCode,
  serverSnapshot,
  tracedProvider,
  type GenerationTrace,
} from '../../recommendations/application/generation-trace.js';
import { recommendationValidationVersion } from '../../recommendations/application/generation-service.js';
import {
  experimentProtocolV1,
  experimentSeed,
  protocolSampling,
} from '../domain/protocol.js';
import {
  experimentCodeSchema,
  type ExperimentResultInput,
} from '../domain/result.js';
import { scenarioInputs, type ScenarioDefinition } from '../domain/scenario.js';

export interface ExperimentStore {
  saveScenario(definition: ScenarioDefinition): Promise<{ id: string }>;
  recordedKeys(experimentCode: string): Promise<Set<string>>;
  recordResult(input: ExperimentResultInput): Promise<unknown>;
}

export interface ExperimentPlan {
  experimentCode: string;
  scenarioSetVersion: string;
  scenarios: ScenarioDefinition[];
  repetitions: number;
  /** Use this repetition's seed for every repetition (determinism check, EXP-000). */
  seedRepetition?: number;
  /** v3 reproduces EXP-001; v4 adds the fixed experiment profile's hobbies (EXP-002, DEC-060). */
  prompt?: 'v3' | 'v4' | 'v5' | 'v6';
}

const prompts = {
  v3: {
    version: taskRecommendationPromptVersionV3,
    input: taskRecommendationInputV3,
    profile: null,
    candidates: false,
    decoding: recommendationDecodingSchemaV1.version,
  },
  v4: {
    version: taskRecommendationPromptVersionV4,
    input: taskRecommendationInputV4,
    profile: experimentProfileV1,
    candidates: false,
    decoding: recommendationDecodingSchemaV1.version,
  },
  v5: {
    version: taskRecommendationPromptVersionV5,
    input: taskRecommendationInputV5,
    profile: experimentProfileV1,
    candidates: true,
    decoding: recommendationDecodingSchemaV1.version,
  },
  v6: {
    version: taskRecommendationPromptVersionV6,
    input: taskRecommendationInputV6,
    profile: experimentProfileV1,
    candidates: true,
    decoding: recommendationDecodingSchemaV2Version,
  },
} as const;

export interface ExecutionSummary {
  scenario: string;
  repetition: number;
  seed: number;
  recorded: boolean;
  errorCode: string | null;
  actions: number | null;
  latencyMs: number | null;
}

/**
 * Runs the production generation and validation over artificial scenarios. It never reads or
 * writes users, tasks or recommendation requests, so no action can be applied (DEC-055).
 */
export class ExperimentRunner {
  constructor(
    private readonly store: ExperimentStore,
    private readonly provider: LlmProvider,
    private readonly settings: { model: string; timeoutMs: number },
  ) {}

  async run(
    plan: ExperimentPlan,
    onExecution: (summary: ExecutionSummary) => void = () => undefined,
  ): Promise<ExecutionSummary[]> {
    checkPlan(plan);
    const scenarios = [];
    for (const definition of plan.scenarios)
      scenarios.push({
        definition,
        id: (await this.store.saveScenario(definition)).id,
      });
    const recorded = await this.store.recordedKeys(plan.experimentCode);
    const summaries: ExecutionSummary[] = [];
    for (let repetition = 1; repetition <= plan.repetitions; repetition++)
      for (const scenario of scenarios) {
        const { code, version } = scenario.definition;
        const seed = experimentSeed(
          code,
          version,
          plan.seedRepetition ?? repetition,
        );
        const summary = recorded.has(`${scenario.id}:${repetition}`)
          ? {
              scenario: code,
              repetition,
              seed,
              recorded: false,
              errorCode: null,
              actions: null,
              latencyMs: null,
            }
          : await this.execute(plan, scenario, repetition, seed);
        summaries.push(summary);
        onExecution(summary);
      }
    return summaries;
  }

  private async execute(
    plan: ExperimentPlan,
    scenario: { id: string; definition: ScenarioDefinition },
    repetition: number,
    seed: number,
  ): Promise<ExecutionSummary> {
    const startedAt = new Date();
    const started = performance.now();
    const sampling = protocolSampling(seed);
    const trace: GenerationTrace = { structurallyValid: null };
    const prompt = prompts[plan.prompt ?? 'v3'];
    const { context, conditions } = scenarioInputs(scenario.definition.fixture);
    if (prompt.profile) context.hobbies = [...prompt.profile.hobbies];
    if (prompt.candidates)
      context.candidateSlots = candidateSlots(context, conditions);
    const deadline = AbortSignal.timeout(this.settings.timeoutMs);
    let modelVersion: unknown = null;
    let validatedActions: ExperimentResultInput['validatedActions'] = null;
    let errorCode: string | null = null;
    try {
      modelVersion = await serverSnapshot(this.provider, deadline);
      const service = new RecommendationGenerationService(
        tracedProvider(this.provider, trace),
        (snapshot) => ({ ...prompt.input(snapshot), sampling }),
      );
      const generated = await service.generate(
        context,
        () => Promise.resolve(conditions),
        deadline,
      );
      validatedActions = generated.actions.map((action) => ({
        taskId: action.taskId,
        scheduledAt: action.scheduledAt.toISOString(),
        endsAt: action.endsAt.toISOString(),
      }));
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
      promptVersion: prompt.version,
      validationVersion: recommendationValidationVersion,
      parameters: {
        protocolVersion: experimentProtocolV1.version,
        samplingVersion: experimentProtocolV1.sampling.version,
        scenarioSetVersion: plan.scenarioSetVersion,
        scenarioVersion: scenario.definition.version,
        decodingSchemaVersion: prompt.decoding,
        ...sampling,
        timeoutMs: this.settings.timeoutMs,
        ...(plan.seedRepetition === undefined
          ? {}
          : { seedRepetition: plan.seedRepetition }),
        ...(prompt.profile ? { profileVersion: prompt.profile.version } : {}),
        ...(prompt.candidates ? { candidateSlotsVersion } : {}),
        ...(trace.messagesSha256 === undefined
          ? {}
          : { messagesSha256: trace.messagesSha256 }),
      },
      runtime: runtimeDescription(),
      hardware: hardwareDescription(),
      input: { ...context },
      rawOutput: trace.rawOutput ?? null,
      output: trace.output ?? null,
      validatedActions,
      structurallyValid: trace.structurallyValid,
      semanticallyValid:
        validatedActions !== null
          ? true
          : trace.structurallyValid === true
            ? false
            : null,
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
      actions: validatedActions?.length ?? null,
      latencyMs,
    };
  }
}

function checkPlan(plan: ExperimentPlan): void {
  const codes = plan.scenarios.map((scenario) => scenario.code);
  if (
    !experimentCodeSchema.safeParse(plan.experimentCode).success ||
    !Number.isInteger(plan.repetitions) ||
    plan.repetitions < 1 ||
    plan.repetitions > 20 ||
    !codes.length ||
    new Set(codes).size !== codes.length ||
    (plan.seedRepetition !== undefined &&
      (!Number.isInteger(plan.seedRepetition) || plan.seedRepetition < 1)) ||
    (plan.prompt !== undefined && !(plan.prompt in prompts))
  )
    throw new Error('INVALID_EXPERIMENT_PLAN');
}
