import { Prisma } from '../../../generated/prisma/client.js';
import { agendaTransaction } from '../../../infrastructure/database/agenda-transaction.js';
import type { Database } from '../../../infrastructure/database/client.js';
import { ApplicationError } from '../../../shared/application-error.js';
import type { PreferenceRepository } from '../application/preference-service.js';
import type { PreferenceFields } from '../domain/preference.js';

export class PrismaPreferenceRepository implements PreferenceRepository {
  constructor(
    private readonly db: Database,
    private readonly schema: string,
  ) {}
  find(userId: string, id: string) {
    return this.db.userPreference.findFirst({ where: { id, userId } });
  }
  list(userId: string, limit: number, offset: number) {
    return this.db.userPreference.findMany({
      where: { userId },
      take: limit,
      skip: offset,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }
  async categoryExists(userId: string, id: string) {
    return Boolean(
      await this.db.category.findFirst({
        where: { id, userId },
        select: { id: true },
      }),
    );
  }
  create(userId: string, fields: PreferenceFields) {
    return preferenceMutation(() =>
      agendaTransaction(this.db, this.schema, userId, (transaction) =>
        transaction.userPreference.create({ data: { ...fields, userId } }),
      ),
    );
  }
  replace(userId: string, id: string, fields: PreferenceFields) {
    return preferenceMutation(() =>
      agendaTransaction(this.db, this.schema, userId, (transaction) =>
        transaction.userPreference.update({
          where: { id, userId },
          data: fields,
        }),
      ),
    );
  }
  async remove(userId: string, id: string) {
    await preferenceMutation(() =>
      agendaTransaction(this.db, this.schema, userId, (transaction) =>
        transaction.userPreference.delete({ where: { id, userId } }),
      ),
    );
  }
}

async function preferenceMutation<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2003')
        throw new ApplicationError(409, 'CATEGORY_CHANGED');
      if (error.code === 'P2025')
        throw new ApplicationError(404, 'PREFERENCE_NOT_FOUND');
    }
    throw error;
  }
}
