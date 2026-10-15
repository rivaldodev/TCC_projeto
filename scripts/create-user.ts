import { parseArgs } from 'node:util';
import { createDatabase } from '../src/infrastructure/database/client.js';
import { createApiToken, hashApiToken } from '../src/modules/auth/token.js';
import { newUserSchema } from '../src/modules/users/domain/user.js';
import { UserRepository } from '../src/modules/users/persistence/user-repository.js';
import { readConfig } from '../src/shared/config.js';

try {
  const { values } = parseArgs({
    options: {
      name: { type: 'string' },
      timezone: { type: 'string', default: 'UTC' },
    },
  });
  const input = newUserSchema.parse(values);
  const db = createDatabase(readConfig(process.env), () =>
    process.stderr.write('DATABASE_CONNECTION_ERROR\n'),
  );
  try {
    const token = createApiToken();
    const user = await new UserRepository(db).create(
      input.name,
      input.timezone,
      hashApiToken(token),
    );
    process.stdout.write(`${JSON.stringify({ ...user, token }, null, 2)}\n`);
  } finally {
    await db.$disconnect();
  }
} catch {
  process.stderr.write(
    'USER_CREATION_FAILED: verifique os argumentos, a conexão e as migrations.\n',
  );
  process.exitCode = 1;
}
