import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  LlmError,
  type GenerationInput,
  type GenerationResult,
  type LlmErrorCode,
  type LlmMetric,
  type LlmProvider,
  type LlmServerInfo,
} from '../../modules/llm/llm-provider.js';
import { requestJson, type LlamaSettings } from './http.js';
import { propsSchema, serverInfo } from './server-info.js';

const inputSchema = z.object({
  promptVersion: z.string().trim().min(1).max(100),
  sampling: z
    .strictObject({
      temperature: z.number().min(0).max(2),
      topK: z.int().min(0).max(1000),
      topP: z.number().gt(0).max(1),
      minP: z.number().min(0).max(1),
      maxTokens: z.int().min(1).max(8192),
      seed: z.int().min(0).max(2147483647),
    })
    .optional(),
  maxTokens: z.int().min(1).max(8192).optional(),
  timeoutMs: z.int().min(100).max(600000).optional(),
  decodingSchema: z
    .strictObject({
      version: z.string().trim().min(1).max(100),
      schema: z
        .record(z.string(), z.unknown())
        .refine((value) => value.type === 'object'),
    })
    .optional(),
  messages: z
    .array(
      z.strictObject({
        role: z.enum(['system', 'user', 'assistant']),
        content: z.string().min(1).max(100000),
      }),
    )
    .min(1)
    .max(100),
});
const completionSchema = z.object({
  model: z.string().min(1),
  choices: z
    .array(
      z.object({
        finish_reason: z.string(),
        message: z.object({
          role: z.literal('assistant'),
          content: z.string(),
          tool_calls: z.array(z.unknown()).optional(),
        }),
      }),
    )
    .length(1),
  usage: z
    .object({
      prompt_tokens: z.number().int().nonnegative(),
      completion_tokens: z.number().int().nonnegative(),
    })
    .optional(),
});

export class LlamaProvider implements LlmProvider {
  constructor(
    private readonly settings: LlamaSettings,
    private readonly recordMetric: (metric: LlmMetric) => void,
  ) {}

  async healthCheck(signal?: AbortSignal): Promise<{ status: 'ready' }> {
    const result = await this.measure('health', async () => {
      const value = await requestJson(
        this.settings,
        '/health',
        undefined,
        signal,
      );
      if (!z.object({ status: z.literal('ok') }).safeParse(value).success)
        throw new LlmError('LLM_INVALID_RESPONSE');
      return { status: 'ready' as const };
    });
    return result.data;
  }

  async getModelInfo(signal?: AbortSignal): Promise<{ model: string }> {
    const result = await this.measure('models', async () => {
      const raw = await requestJson(
        this.settings,
        '/v1/models',
        undefined,
        signal,
      );
      const parsed = z
        .object({
          data: z.array(z.object({ id: z.string().min(1) })).max(1000),
        })
        .safeParse(raw);
      if (!parsed.success) throw new LlmError('LLM_INVALID_RESPONSE');
      if (!parsed.data.data.some((item) => item.id === this.settings.model))
        throw new LlmError('LLM_MODEL_MISMATCH');
      return { model: this.settings.model };
    });
    return result.data;
  }

  async generateRecommendation<T>(
    input: GenerationInput<T>,
    signal?: AbortSignal,
  ): Promise<GenerationResult<T>> {
    let rawContent: string | undefined;
    const result = await this.measure('generation', async (metric) => {
      const parsed = inputSchema.safeParse(input);
      if (!parsed.success) throw new LlmError('LLM_INVALID_INPUT');
      metric.promptVersion = parsed.data.promptVersion;
      const sampling = parsed.data.sampling;
      metric.temperature = sampling?.temperature ?? this.settings.temperature;
      metric.maxTokens =
        parsed.data.maxTokens ?? sampling?.maxTokens ?? this.settings.maxTokens;
      if (sampling) metric.seed = sampling.seed;
      let schema: unknown;
      try {
        schema =
          parsed.data.decodingSchema?.schema ??
          z.toJSONSchema(input.outputSchema);
        if (JSON.stringify(schema).length > 100000)
          throw new Error('Schema too large');
        if (parsed.data.decodingSchema)
          metric.decodingSchemaVersion = parsed.data.decodingSchema.version;
      } catch {
        throw new LlmError('LLM_INVALID_INPUT');
      }
      const raw = await requestJson(
        {
          ...this.settings,
          timeoutMs: parsed.data.timeoutMs ?? this.settings.timeoutMs,
        },
        '/v1/chat/completions',
        {
          model: this.settings.model,
          messages: parsed.data.messages,
          temperature: metric.temperature,
          max_tokens: metric.maxTokens,
          ...(sampling
            ? {
                top_k: sampling.topK,
                top_p: sampling.topP,
                min_p: sampling.minP,
                seed: sampling.seed,
              }
            : {}),
          stream: false,
          n: 1,
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'structured_response', strict: true, schema },
          },
        },
        signal,
      );
      const completion = completionSchema.safeParse(raw);
      if (!completion.success) throw new LlmError('LLM_INVALID_RESPONSE');
      if (completion.data.usage) {
        metric.promptTokens = completion.data.usage.prompt_tokens;
        metric.completionTokens = completion.data.usage.completion_tokens;
      }
      const choice = completion.data.choices[0];
      rawContent = choice?.message.content;
      const fail = (code: LlmErrorCode) =>
        new LlmError(code, undefined, rawContent);
      if (completion.data.model !== this.settings.model)
        throw fail('LLM_MODEL_MISMATCH');
      if (!choice || choice.finish_reason !== 'stop')
        throw fail('LLM_TRUNCATED');
      if (choice.message.tool_calls?.length) throw fail('LLM_INVALID_RESPONSE');
      let value: unknown;
      try {
        value = JSON.parse(choice.message.content);
      } catch {
        throw fail('LLM_INVALID_RESPONSE');
      }
      const output = input.outputSchema.safeParse(value);
      if (!output.success) throw fail('LLM_INVALID_RESPONSE');
      return output.data;
    });
    return rawContent === undefined ? result : { ...result, rawContent };
  }

  async getServerInfo(signal?: AbortSignal): Promise<LlmServerInfo> {
    const result = await this.measure('props', async () => {
      const parsed = propsSchema.safeParse(
        await requestJson(this.settings, '/props', undefined, signal),
      );
      if (!parsed.success) throw new LlmError('LLM_INVALID_RESPONSE');
      return serverInfo(parsed.data);
    });
    return result.data;
  }

  private async measure<T>(
    operation: LlmMetric['operation'],
    run: (metric: LlmMetric) => Promise<T>,
  ): Promise<GenerationResult<T>> {
    const start = performance.now();
    const metric: LlmMetric = {
      interactionId: randomUUID(),
      operation,
      model: this.settings.model,
      createdAt: new Date().toISOString(),
      latencyMs: 0,
      success: false,
    };
    try {
      if (!this.settings.baseUrl || !this.settings.model)
        throw new LlmError('LLM_NOT_CONFIGURED');
      const data = await run(metric);
      metric.success = true;
      return { data, metric };
    } catch (error) {
      const failure =
        error instanceof LlmError
          ? error
          : new LlmError('LLM_INVALID_RESPONSE');
      metric.error = failure.code;
      if (failure.httpStatus !== undefined)
        metric.httpStatus = failure.httpStatus;
      throw failure;
    } finally {
      metric.latencyMs = Math.round(performance.now() - start);
      this.recordMetric({ ...metric });
    }
  }
}
