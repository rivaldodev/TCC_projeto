import { z } from 'zod';

export const experimentCodeSchema = z.string().regex(/^EXP-[0-9]{3}$/);

/** One execution of one scenario; recorded once and never rewritten (DEC-055). */
export interface ExperimentResultInput {
  experimentCode: string;
  scenarioId: string;
  repetition: number;
  seed: number | null;
  model: string;
  modelVersion: unknown;
  promptVersion: string;
  validationVersion: string;
  parameters: Record<string, unknown>;
  runtime: string;
  hardware: Record<string, unknown> | null;
  input: Record<string, unknown>;
  rawOutput: string | null;
  output: unknown;
  validatedActions: unknown[] | null;
  structurallyValid: boolean | null;
  semanticallyValid: boolean | null;
  errorCode: string | null;
  latencyMs: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  startedAt: Date;
  finishedAt: Date;
}
