import { createHash } from 'node:crypto';
import { cpus, totalmem } from 'node:os';
import { z } from 'zod';
import { ApplicationError } from '../../../shared/application-error.js';
import {
  LlmError,
  type GenerationInput,
  type LlmMetric,
  type LlmProvider,
  type LlmServerInfo,
} from '../../llm/llm-provider.js';

/** What one generation attempt sent and received, for the scientific history (Fase 7). */
export interface GenerationTrace {
  metric?: LlmMetric;
  output?: unknown;
  rawOutput?: string | undefined;
  messagesSha256?: string;
  structurallyValid: boolean | null;
}

/** Wraps a provider so the attempt's messages hash, raw output and metric are captured. */
export function tracedProvider(
  provider: LlmProvider,
  trace: GenerationTrace,
): LlmProvider {
  return {
    healthCheck: (abort) => provider.healthCheck(abort),
    getModelInfo: (abort) => provider.getModelInfo(abort),
    getServerInfo: (abort) => provider.getServerInfo(abort),
    async generateRecommendation<T>(
      input: GenerationInput<T>,
      abort?: AbortSignal,
    ) {
      trace.messagesSha256 = createHash('sha256')
        .update(JSON.stringify(input.messages))
        .digest('hex');
      let result;
      try {
        result = await provider.generateRecommendation(input, abort);
      } catch (error) {
        if (error instanceof LlmError) trace.rawOutput = error.rawContent;
        throw error;
      }
      trace.rawOutput = result.rawContent;
      trace.output = result.data;
      trace.metric = result.metric;
      trace.structurallyValid = input.outputSchema.safeParse(
        result.data,
      ).success;
      return result;
    },
  };
}

export async function serverSnapshot(
  provider: LlmProvider,
  signal: AbortSignal,
): Promise<LlmServerInfo | { available: false; error: string }> {
  try {
    return await provider.getServerInfo(signal);
  } catch (error) {
    if (signal.aborted) throw error;
    return { available: false, error: safeCode(error) };
  }
}

export function safeCode(error: unknown): string {
  if (error instanceof LlmError || error instanceof ApplicationError)
    return error.code;
  if (error instanceof z.ZodError) return 'RECOMMENDATION_INVALID_STORED_INPUT';
  return 'RECOMMENDATION_PROCESSING_FAILED';
}

/** A response that could not be parsed or was cut off is structurally invalid. */
export function isStructuralFailure(code: string): boolean {
  return code === 'LLM_INVALID_RESPONSE' || code === 'LLM_TRUNCATED';
}

export function runtimeDescription(): string {
  return `Bun ${process.versions.bun ?? 'unavailable'}`;
}

export function hardwareDescription() {
  return {
    platform: process.platform,
    arch: process.arch,
    cpu: cpus()[0]?.model ?? 'unavailable',
    memoryBytes: totalmem(),
  };
}
