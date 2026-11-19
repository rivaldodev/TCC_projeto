import { z } from 'zod';
import type { LlmServerInfo } from '../../modules/llm/llm-provider.js';

const scalar = z.union([z.string(), z.number(), z.boolean()]);

/** Subset of llama-server `/props`; unknown fields are ignored. */
export const propsSchema = z.object({
  build_info: z.string().max(200).optional(),
  model_path: z.string().max(2000).optional(),
  default_generation_settings: z
    .object({
      n_ctx: z.number().int().nonnegative().optional(),
      params: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
});

/** Sampling settings that change generated text; other keys are not recorded. */
const samplingKeys = [
  'temperature',
  'top_k',
  'top_p',
  'min_p',
  'typical_p',
  'repeat_penalty',
  'repeat_last_n',
  'presence_penalty',
  'frequency_penalty',
  'dry_multiplier',
  'mirostat',
  'seed',
  'n_predict',
] as const;

export function serverInfo(props: z.infer<typeof propsSchema>): LlmServerInfo {
  const path = props.model_path ?? null;
  const params = props.default_generation_settings?.params ?? {};
  const defaultSampling: LlmServerInfo['defaultSampling'] = {};
  for (const key of samplingKeys) {
    const value = scalar.safeParse(params[key]);
    if (value.success) defaultSampling[key] = value.data;
  }
  return {
    buildInfo: props.build_info ?? null,
    modelPath: path,
    modelFile: path ? (path.split(/[\\/]/).pop() ?? null) : null,
    snapshotRevision: path?.match(/\/snapshots\/([0-9a-f]{40})\//)?.[1] ?? null,
    contextSize: props.default_generation_settings?.n_ctx ?? null,
    defaultSampling,
  };
}
