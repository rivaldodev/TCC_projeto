import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Prisma } from '../../../generated/prisma/client.js';
import { agendaTransaction } from '../../../infrastructure/database/agenda-transaction.js';
import type { Database } from '../../../infrastructure/database/client.js';
import type { LlmProvider } from '../../llm/llm-provider.js';
import {
  taskRecommendationInputV6,
  taskRecommendationPromptVersionV6,
} from '../../llm/prompts/task-recommendation.v6.js';
import { recommendationDecodingSchemaV2Version } from '../../llm/prompts/recommendation-decoding.v2.js';
import { PrismaPreferenceRepository } from '../../preferences/persistence/prisma-preference-repository.js';
import { PrismaTaskRepository } from '../../tasks/persistence/prisma-task-repository.js';
import { loadValidationConditions } from '../persistence/agenda-loader.js';
import {
  RecommendationProcessingStore,
  jsonValue,
} from '../persistence/processing-store.js';
import { RecommendationContextBuilder } from './context-builder.js';
import {
  candidateSlots,
  candidateSlotsVersion,
} from '../domain/candidate-slots.js';
import {
  RecommendationGenerationService,
  recommendationValidationVersion,
} from './generation-service.js';
import {
  hardwareDescription,
  isStructuralFailure,
  runtimeDescription,
  safeCode,
  serverSnapshot,
  tracedProvider,
  type GenerationTrace,
} from './generation-trace.js';

export interface RecommendationWorkerSettings {
  timeoutMs: number;
  leaseMs: number;
  maxAttempts: number;
  model: string;
  temperature: number;
  maxTokens: number;
}

const unavailableSchema = z
  .array(
    z
      .strictObject({
        from: z.iso.datetime({ offset: true }),
        to: z.iso.datetime({ offset: true }),
      })
      .refine((value) => Date.parse(value.from) < Date.parse(value.to)),
  )
  .max(100);

export class RecommendationWorker {
  private readonly store: RecommendationProcessingStore;
  private readonly builder: RecommendationContextBuilder;
  constructor(
    private readonly db: Database,
    private readonly schema: string,
    private readonly settings: RecommendationWorkerSettings,
    private readonly provider: LlmProvider,
  ) {
    if (settings.leaseMs <= settings.timeoutMs || settings.maxAttempts < 1)
      throw new Error('INVALID_RECOMMENDATION_WORKER_SETTINGS');
    this.store = new RecommendationProcessingStore(db);
    this.builder = new RecommendationContextBuilder(
      new PrismaTaskRepository(db, schema),
      new PrismaPreferenceRepository(db, schema),
    );
  }

  async handle(requestId: string, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return;
    const claim = await this.store.claim(
      requestId,
      this.settings.leaseMs,
      this.settings.maxAttempts,
    );
    if (!claim) return;
    const started = performance.now();
    const trace: GenerationTrace = { structurallyValid: null };
    const parameters = {
      decodingSchemaVersion: recommendationDecodingSchemaV2Version,
      candidateSlotsVersion,
      temperature: this.settings.temperature,
      maxTokens: this.settings.maxTokens,
      timeoutMs: this.settings.timeoutMs,
    };
    const began = await this.store.beginInteraction(claim, {
      id: randomUUID(),
      requestId: claim.id,
      userId: claim.userId,
      attempt: claim.attempts,
      model: this.settings.model || 'unconfigured',
      promptVersion: taskRecommendationPromptVersionV6,
      validationVersion: recommendationValidationVersion,
      parameters,
      runtime: runtimeDescription(),
      hardware: hardwareDescription(),
      input: {},
    });
    if (!began) return;
    const deadline = AbortSignal.timeout(this.settings.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
    try {
      const unavailable = unavailableSchema.parse(claim.unavailable);
      const owner = await this.db.user.findUniqueOrThrow({
        where: { id: claim.userId },
        select: { timezone: true, hobbies: true },
      });
      const context = await this.builder.build({
        userId: claim.userId,
        taskId: claim.affectedTaskId,
        timezone: owner.timezone,
        from: claim.horizonFrom,
        to: claim.horizonTo,
        additionalContext: claim.additionalContext,
      });
      context.unavailable = unavailable;
      context.hobbies = owner.hobbies;
      const readConditions = () =>
        agendaTransaction(this.db, this.schema, claim.userId, (transaction) =>
          loadValidationConditions(transaction, claim.userId, unavailable),
        );
      // Candidates come from the agenda now; the answer is validated again against a fresh read.
      context.candidateSlots = candidateSlots(context, await readConditions());
      await this.db.llmInteraction.updateMany({
        where: {
          requestId: claim.id,
          attempt: claim.attempts,
          finishedAt: null,
        },
        data: {
          input: jsonValue(context),
          modelVersion: jsonValue(
            await serverSnapshot(this.provider, combined),
          ),
        },
      });
      const service = new RecommendationGenerationService(
        tracedProvider(this.provider, trace),
        taskRecommendationInputV6,
      );
      const generated = await service.generate(
        context,
        readConditions,
        combined,
      );
      await this.store.complete(claim, generated, {
        ...interactionResult(),
        semanticallyValid: true,
      });
    } catch (error) {
      const code =
        deadline.aborted && !signal?.aborted ? 'LLM_TIMEOUT' : safeCode(error);
      const retry =
        claim.attempts < this.settings.maxAttempts &&
        [
          'LLM_UNAVAILABLE',
          'LLM_TIMEOUT',
          'LLM_CANCELLED',
          'LLM_HTTP_ERROR',
        ].includes(code);
      if (isStructuralFailure(code)) trace.structurallyValid = false;
      await this.store.fail(claim, code, retry, {
        ...interactionResult(),
        semanticallyValid: trace.structurallyValid === true ? false : null,
      });
    }

    function interactionResult(): Prisma.LlmInteractionUpdateManyMutationInput {
      return {
        finishedAt: new Date(),
        latencyMs:
          trace.metric?.latencyMs ?? Math.round(performance.now() - started),
        structurallyValid: trace.structurallyValid,
        ...(trace.messagesSha256 === undefined
          ? {}
          : {
              parameters: {
                ...parameters,
                messagesSha256: trace.messagesSha256,
              },
            }),
        ...(trace.rawOutput === undefined
          ? {}
          : { rawOutput: trace.rawOutput }),
        ...(trace.output === undefined
          ? {}
          : { output: jsonValue(trace.output) }),
        ...(trace.metric?.promptTokens === undefined
          ? {}
          : { promptTokens: trace.metric.promptTokens }),
        ...(trace.metric?.completionTokens === undefined
          ? {}
          : { completionTokens: trace.metric.completionTokens }),
      };
    }
  }
}
