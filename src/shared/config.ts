import { z } from 'zod';

function serviceUrl(protocols: string[]) {
  return z
    .string()
    .url()
    .refine((value) => {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return (
        protocols.includes(url.protocol) && Boolean(url.hostname) && !url.hash
      );
    });
}

const configSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  HOST: z.string().trim().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  DATABASE_URL: serviceUrl(['postgres:', 'postgresql:']),
  DATABASE_SCHEMA: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,62}$/)
    .default('task_manager'),
  REDIS_URL: serviceUrl(['redis:', 'rediss:']).pipe(
    z
      .string()
      .refine(
        (value) =>
          /^\/(\d+)?$/.test(new URL(value).pathname) ||
          new URL(value).pathname === '',
      ),
  ),
  RABBITMQ_URL: serviceUrl(['amqp:', 'amqps:']),
  RABBITMQ_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  RABBITMQ_PREFIX: z
    .string()
    .regex(/^[a-z][a-z0-9_.-]{0,79}$/)
    .default('task-manager'),
  RABBITMQ_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(100)
    .max(30000)
    .default(5000),
  RABBITMQ_RETRY_DELAY_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(60000)
    .default(1000),
  RABBITMQ_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  RABBITMQ_RECONNECT_MS: z.coerce
    .number()
    .int()
    .min(100)
    .max(30000)
    .default(1000),
  RABBITMQ_SHUTDOWN_MS: z.coerce
    .number()
    .int()
    .min(100)
    .max(30000)
    .default(5000),
  RECOMMENDATION_RATE_LIMIT: z.coerce.number().int().min(1).max(100).default(3),
  RECOMMENDATION_RATE_WINDOW_SECONDS: z.coerce
    .number()
    .int()
    .min(1)
    .max(86400)
    .default(300),
  RECOMMENDATION_RATE_PREFIX: z
    .string()
    .regex(/^[a-z][a-z0-9_.-]{0,79}$/)
    .default('recommendation-rate'),
  RECOMMENDATION_POLL_MS: z.coerce
    .number()
    .int()
    .min(100)
    .max(30000)
    .default(1000),
  RECOMMENDATION_MAX_ATTEMPTS: z.coerce
    .number()
    .int()
    .min(1)
    .max(10)
    .default(3),
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  AUTH_RATE_LIMIT: z.coerce.number().int().min(1).max(100).default(10),
  AUTH_RATE_WINDOW_SECONDS: z.coerce
    .number()
    .int()
    .min(1)
    .max(86400)
    .default(900),
  AUTH_RATE_PREFIX: z
    .string()
    .regex(/^[a-z][a-z0-9_.-]{0,79}$/)
    .default('auth-rate'),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(12),
  HEALTH_TIMEOUT_MS: z.coerce.number().int().min(100).max(30000).default(5000),
  HEALTH_CACHE_TTL_MS: z.coerce.number().int().min(0).max(30000).default(1000),
  LLM_BASE_URL: z
    .union([
      z.literal(''),
      serviceUrl(['http:', 'https:']).refine((value) => {
        if (!URL.canParse(value)) return false;
        const url = new URL(value);
        return !url.username && !url.password && !url.search;
      }),
    ])
    .default(''),
  LLM_MODEL: z.string().default(''),
  LLM_API_KEY: z.string().default(''),
  LLM_TIMEOUT: z.coerce.number().int().min(100).max(600000).default(60000),
  /** Plans generate several items; EXP-006 showed weeks reaching 120 s (DEC-063). */
  PLAN_LLM_TIMEOUT: z.coerce
    .number()
    .int()
    .min(100)
    .max(600000)
    .default(180000),
  LLM_TEMPERATURE: z.coerce.number().min(0).max(2).default(0.2),
  LLM_MAX_TOKENS: z.coerce.number().int().min(1).max(32768).default(512),
  LLM_MAX_RESPONSE_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .max(16777216)
    .default(1048576),
});

export type Config = z.infer<typeof configSchema>;

export class ConfigurationError extends Error {
  constructor(readonly fields: string[]) {
    super(`Configuração inválida: ${fields.join(', ')}`);
    this.name = 'ConfigurationError';
  }
}

export function readConfig(environment: NodeJS.ProcessEnv): Config {
  const result = configSchema.safeParse(environment);
  if (!result.success) {
    throw new ConfigurationError([
      ...new Set(result.error.issues.map((issue) => String(issue.path[0]))),
    ]);
  }
  return result.data;
}
