import { LlamaProvider } from '../infrastructure/llm/llama-provider.js';
import type { LlmMetric, LlmProvider } from '../modules/llm/llm-provider.js';
import type { Config } from '../shared/config.js';

export function createLlmProvider(
  config: Config,
  recordMetric: (metric: LlmMetric) => void,
): LlmProvider {
  return new LlamaProvider(
    {
      baseUrl: config.LLM_BASE_URL,
      model: config.LLM_MODEL,
      apiKey: config.LLM_API_KEY,
      timeoutMs: config.LLM_TIMEOUT,
      temperature: config.LLM_TEMPERATURE,
      maxTokens: config.LLM_MAX_TOKENS,
      maxResponseBytes: config.LLM_MAX_RESPONSE_BYTES,
    },
    recordMetric,
  );
}
