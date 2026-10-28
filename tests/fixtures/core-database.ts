import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { Client } from 'pg';
import { createDatabase } from '../../src/infrastructure/database/client.js';
import { readConfig } from '../../src/shared/config.js';

const run = promisify(execFile);

export async function createCoreDatabase() {
  const original = readConfig(process.env);
  const schema = `task_core_test_${randomUUID().replaceAll('-', '')}`;
  if (
    !/^task_core_test_[a-f0-9]{32}$/.test(schema) ||
    schema === original.DATABASE_SCHEMA
  )
    throw new Error('Unsafe integration schema');
  const config = { ...original, DATABASE_SCHEMA: schema };
  const adminSettings = {
    connectionString: config.DATABASE_URL,
    connectionTimeoutMillis: 5000,
  };
  const admin = new Client(adminSettings);
  await admin.connect();
  let adminClosed = false;
  let created = false;
  const db = createDatabase(config, () =>
    process.stderr.write('TEST_DATABASE_CONNECTION_ERROR\n'),
  );
  const environment = { ...process.env, DATABASE_SCHEMA: schema };
  const migrate = () =>
    run(
      process.execPath,
      ['node_modules/prisma/build/index.js', 'migrate', 'deploy'],
      { env: environment, windowsHide: true },
    );
  async function close() {
    await db.$disconnect();
    try {
      if (created) {
        const cleanup = new Client(adminSettings);
        await cleanup.connect();
        try {
          await cleanup.query(`DROP SCHEMA "${schema}" CASCADE`);
          created = false;
        } finally {
          await cleanup.end();
        }
      }
    } finally {
      if (!adminClosed) await admin.end();
    }
  }
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    created = true;
    await admin.end();
    adminClosed = true;
    await migrate();
    return { db, config, migrate, close };
  } catch {
    await close();
    throw new Error('Isolated migration failed');
  }
}
