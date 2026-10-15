import type { Config } from '../../shared/config.js';
import { postgresHealthProbe } from '../database/health.js';
import { rabbitmqHealthProbe } from '../rabbitmq/health.js';
import { redisHealthProbe } from '../redis/health.js';
import type { HealthProbes } from './types.js';

export function createInfrastructureProbes(config: Config): HealthProbes {
  return {
    postgres: postgresHealthProbe(
      config.DATABASE_URL,
      config.HEALTH_TIMEOUT_MS,
    ),
    redis: redisHealthProbe(config.REDIS_URL, config.HEALTH_TIMEOUT_MS),
    rabbitmq: rabbitmqHealthProbe(
      config.RABBITMQ_URL,
      config.HEALTH_TIMEOUT_MS,
    ),
  };
}
