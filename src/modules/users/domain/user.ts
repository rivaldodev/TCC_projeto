import { z } from 'zod';

export interface UserIdentity {
  id: string;
  name: string;
  timezone: string;
  username: string | null;
  hobbies: string[];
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

const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,40}$/);
const passwordSchema = z.string().min(8).max(200);

/** Free-text interests the user chose to share; sent to the model as data, never as rules (DEC-060). */
export const hobbiesSchema = z
  .array(z.string().trim().min(1).max(60))
  .max(10)
  .transform((items) => [...new Set(items)]);

export const registrationSchema = newUserSchema.extend({
  username: usernameSchema,
  password: passwordSchema,
  hobbies: hobbiesSchema.default([]),
});
export type Registration = z.infer<typeof registrationSchema>;

export const loginSchema = z.strictObject({
  username: usernameSchema,
  password: z.string().min(1).max(200),
});

export const profileSchema = z.strictObject({ hobbies: hobbiesSchema });
