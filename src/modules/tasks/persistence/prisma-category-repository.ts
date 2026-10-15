import { Prisma } from '../../../generated/prisma/client.js';
import type { Database } from '../../../infrastructure/database/client.js';
import { ApplicationError } from '../../../shared/application-error.js';
import type { CategoryRepository } from '../application/category-service.js';

const publicFields = {
  id: true,
  name: true,
  createdAt: true,
  updatedAt: true,
} as const;

export class PrismaCategoryRepository implements CategoryRepository {
  constructor(private readonly db: Database) {}
  list(userId: string, limit: number, offset: number) {
    return this.db.category.findMany({
      where: { userId },
      select: publicFields,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: limit,
      skip: offset,
    });
  }
  find(userId: string, id: string) {
    return this.db.category.findFirst({
      where: { id, userId },
      select: publicFields,
    });
  }
  create(userId: string, name: string, nameKey: string) {
    return categoryMutation(() =>
      this.db.category.create({
        data: { userId, name, nameKey },
        select: publicFields,
      }),
    );
  }
  update(userId: string, id: string, name: string, nameKey: string) {
    return categoryMutation(() =>
      this.db.category.update({
        where: { id, userId },
        data: { name, nameKey },
        select: publicFields,
      }),
    );
  }
  async remove(userId: string, id: string) {
    await categoryMutation(() =>
      this.db.category.delete({ where: { id, userId } }),
    );
  }
}

async function categoryMutation<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002')
        throw new ApplicationError(409, 'CATEGORY_NAME_TAKEN');
      if (error.code === 'P2003')
        throw new ApplicationError(409, 'CATEGORY_IN_USE');
      if (error.code === 'P2025')
        throw new ApplicationError(404, 'CATEGORY_NOT_FOUND');
    }
    throw error;
  }
}
