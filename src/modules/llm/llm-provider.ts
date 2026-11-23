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
    /** Message content received before the failure, kept for the scientific history. */
    readonly rawContent?: string,
  ) {
    super(code);
    this.name = 'LlmError';
  }
}
/** Explicit sampling for reproducible experiments (DEC-054); production omits it. */
export interface SamplingParameters {
  temperature: number;
  topK: number;
  topP: number;
  minP: number;
  maxTokens: number;
  seed: number;
}
export interface GenerationInput<T> {
  promptVersion: string;
  sampling?: SamplingParameters;
  /** Output budget of this prompt; wins over sampling and configuration (plans need more). */
  maxTokens?: number;
  /** Request timeout for this prompt; wins over LLM_TIMEOUT (plans use PLAN_LLM_TIMEOUT). */
  timeoutMs?: number;
  decodingSchema?: { version: string; schema: Record<string, unknown> };
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
  outputSchema: z.ZodType<T>;
}
export interface LlmMetric {
  interactionId: string;
  operation: 'health' | 'models' | 'props' | 'generation';
  model: string;
  createdAt: string;
  latencyMs: number;
  success: boolean;
  promptVersion?: string;
  decodingSchemaVersion?: string;
  temperature?: number;
  maxTokens?: number;
  seed?: number;
  promptTokens?: number;
  completionTokens?: number;
  error?: LlmErrorCode;
  httpStatus?: number;
}
export interface GenerationResult<T> {
  data: T;
  metric: LlmMetric;
  rawContent?: string;
}
export interface LlmServerInfo {
  buildInfo: string | null;
  modelPath: string | null;
  modelFile: string | null;
  snapshotRevision: string | null;
  contextSize: number | null;
  defaultSampling: Record<string, string | number | boolean>;
}
export interface LlmProvider {
  healthCheck(signal?: AbortSignal): Promise<{ status: 'ready' }>;
  getModelInfo(signal?: AbortSignal): Promise<{ model: string }>;
  getServerInfo(signal?: AbortSignal): Promise<LlmServerInfo>;
  generateRecommendation<T>(
    input: GenerationInput<T>,
    signal?: AbortSignal,
  ): Promise<GenerationResult<T>>;
}
