import { LlmError } from '../../modules/llm/llm-provider.js';

export interface LlamaSettings {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
  temperature: number;
  maxTokens: number;
  maxResponseBytes: number;
}

export async function requestJson(
  settings: LlamaSettings,
  path: string,
  body: unknown,
  parent?: AbortSignal,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(settings.timeoutMs);
  const signal = parent ? AbortSignal.any([parent, timeout]) : timeout;
  const root = settings.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
  try {
    signal.throwIfAborted();
    const response = await fetch(`${root}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Accept: 'application/json',
        ...(settings.apiKey
          ? { Authorization: `Bearer ${settings.apiKey}` }
          : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal,
      redirect: 'error',
      cache: 'no-store',
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new LlmError('LLM_HTTP_ERROR', response.status);
    }
    if (
      !/^application\/json(?:\s*;|$)/i.test(
        response.headers.get('content-type') ?? '',
      )
    ) {
      await response.body?.cancel();
      throw new LlmError('LLM_INVALID_RESPONSE');
    }
    if (!response.body) throw new LlmError('LLM_INVALID_RESPONSE');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > settings.maxResponseBytes)
          throw new LlmError('LLM_INVALID_RESPONSE');
        chunks.push(chunk.value);
      }
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
    try {
      const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      return value;
    } catch {
      throw new LlmError('LLM_INVALID_RESPONSE');
    }
  } catch (error) {
    if (parent?.aborted) throw new LlmError('LLM_CANCELLED');
    if (timeout.aborted) throw new LlmError('LLM_TIMEOUT');
    if (error instanceof LlmError) throw error;
    throw new LlmError('LLM_UNAVAILABLE');
  }
}
