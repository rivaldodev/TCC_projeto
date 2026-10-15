import { defineConfig } from 'prisma/config';
import { readConfig } from './src/shared/config.js';
import { migrationDatabaseUrl } from './src/infrastructure/database/settings.js';

const config = readConfig(process.env);
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: migrationDatabaseUrl(config) },
});
