import type { Config } from '../../shared/config.js';

export function migrationDatabaseUrl(config: Config): string {
  const url = new URL(config.DATABASE_URL);
  url.searchParams.set('schema', config.DATABASE_SCHEMA);
  return url.toString();
}
