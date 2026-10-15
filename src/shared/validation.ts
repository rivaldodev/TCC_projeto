import { z } from 'zod';
import { ApplicationError } from './application-error.js';

export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ApplicationError(400, 'INVALID_INPUT');
  return result.data;
}

export const idParams = z.strictObject({ id: z.uuid() });
export const pagination = {
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
};
export const pageQuery = z.strictObject(pagination);
