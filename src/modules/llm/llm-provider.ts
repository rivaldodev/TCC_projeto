import type { z } from 'zod';

export type LlmErrorCode =
  | 'LLM_NOT_CONFIGURED'
  | 'LLM_UNAVAILABLE'
  | 'LLM_TIMEOUT'
  | 'LLM_CANCELLED'
  | 'LLM_HTTP_ERROR'
  | 'LLM_INVALID_RESPONSE'
  | 'LLM_INVALID_INPUT'
  | 'LLM_MODEL_MISMATCH'
  | 'LLM_TRUNCATED';
export class LlmError extends Error {
  constructor(
    readonly code: LlmErrorCode,
    readonly httpStatus?: number,
  ) {
    super(code);
    this.name = 'LlmError';
  }
}
export interface GenerationInput<T> {
  promptVersion: string;
  decodingSchema?: { version: string; schema: Record<string, unknown> };
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
  outputSchema: z.ZodType<T>;
}
export interface LlmMetric {
  interactionId: string;
  operation: 'health' | 'models' | 'generation';
  model: string;
  createdAt: string;
  latencyMs: number;
  success: boolean;
  promptVersion?: string;
  decodingSchemaVersion?: string;
  temperature?: number;
  maxTokens?: number;
  promptTokens?: number;
  completionTokens?: number;
  error?: LlmErrorCode;
  httpStatus?: number;
}
export interface GenerationResult<T> {
  data: T;
  metric: LlmMetric;
}
export interface LlmProvider {
  healthCheck(signal?: AbortSignal): Promise<{ status: 'ready' }>;
  getModelInfo(signal?: AbortSignal): Promise<{ model: string }>;
  generateRecommendation<T>(
    input: GenerationInput<T>,
    signal?: AbortSignal,
  ): Promise<GenerationResult<T>>;
}
