import type { LlamaSettings } from '../../src/infrastructure/llm/http.js';

export const llamaSettings: LlamaSettings = {
  baseUrl: 'http://127.0.0.1:1234/v1',
  model: 'fixture-model',
  apiKey: 'fixture-secret',
  timeoutMs: 100,
  temperature: 0.2,
  maxTokens: 128,
  maxResponseBytes: 4096,
};
export function completion(content = '{"status":"ok"}') {
  return {
    model: llamaSettings.model,
    choices: [
      { finish_reason: 'stop', message: { role: 'assistant', content } },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  };
}
