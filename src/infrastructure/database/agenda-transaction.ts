import { Prisma } from '../../generated/prisma/client.js';
import { ApplicationError } from '../../shared/application-error.js';
import type { Database } from './client.js';

export function agendaTransaction<T>(
  db: Database,
  schema: string,
  userId: string,
  action: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(schema))
    throw new Error('Invalid database schema');
  const table = Prisma.raw(`"${schema}"."User"`);
  return db.$transaction(async (transaction) => {
    const users = await transaction.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT "id" FROM ${table} WHERE "id" = ${userId}::uuid FOR UPDATE`,
    );
    if (users.length === 0) throw new ApplicationError(401, 'UNAUTHORIZED');
    return action(transaction);
  });
}
