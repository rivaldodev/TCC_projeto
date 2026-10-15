import { z } from 'zod';

export interface UserIdentity {
  id: string;
  name: string;
  timezone: string;
}

export const newUserSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  timezone: z
    .string()
    .min(1)
    .max(100)
    .refine((timezone) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: timezone });
        return true;
      } catch {
        return false;
      }
    }),
});
