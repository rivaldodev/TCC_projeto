import { createHash } from 'node:crypto';
import type { SamplingParameters } from '../../llm/llm-provider.js';

/** docs/experiments/protocol.v1.md, approved before any run (dev.md, passo 8.3). */
export const experimentProtocolV1 = {
  version: 'experiment-protocol-v1',
  repetitions: 5,
  sampling: {
    version: 'experiment-sampling-v1',
    temperature: 0.2,
    topK: 64,
    topP: 0.95,
    minP: 0.05,
    maxTokens: 512,
  },
} as const;

/** First four bytes of SHA-256("<code>:v<version>:r<repetition>") with the top bit cleared. */
export function experimentSeed(
  code: string,
  version: number,
  repetition: number,
): number {
  const digest = createHash('sha256')
    .update(`${code}:v${version}:r${repetition}`)
    .digest();
  return digest.readUInt32BE(0) & 0x7fffffff;
}

export function protocolSampling(seed: number): SamplingParameters {
  const { temperature, topK, topP, minP, maxTokens } =
    experimentProtocolV1.sampling;
  return { temperature, topK, topP, minP, maxTokens, seed };
}
