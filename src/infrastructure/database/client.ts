import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import type { Config } from '../../shared/config.js';

export function createDatabase(config: Config, onError: () => void) {
  const adapter = new PrismaPg(
    {
      connectionString: config.DATABASE_URL,
      max: 10,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 10000,
      statement_timeout: 10000,
      application_name: 'adaptive-task-manager',
    },
    {
      schema: config.DATABASE_SCHEMA,
      onPoolError: onError,
      onConnectionError: onError,
    },
  );
  return new PrismaClient({
    adapter,
    log: [],
    transactionOptions: { maxWait: 5000, timeout: 10000 },
  });
}

export type Database = ReturnType<typeof createDatabase>;
