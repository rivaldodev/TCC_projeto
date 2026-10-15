import { Prisma } from '../../../generated/prisma/client.js';
import { agendaTransaction } from '../../../infrastructure/database/agenda-transaction.js';
import type { Database } from '../../../infrastructure/database/client.js';
import { ApplicationError } from '../../../shared/application-error.js';
import type {
  TaskFilter,
  TaskRepository,
  TaskUnitOfWork,
} from '../application/task-repository.js';

export class PrismaTaskRepository implements TaskRepository {
  constructor(
    private readonly db: Database,
    private readonly schema: string,
  ) {}

  find(userId: string, id: string) {
    return this.db.task.findFirst({ where: { id, userId, deletedAt: null } });
  }

  list(userId: string, filter: TaskFilter) {
    const where: Prisma.TaskWhereInput = { userId, deletedAt: null };
    if (filter.status) where.status = filter.status;
    if (filter.priority) where.priority = filter.priority;
    if (filter.categoryId) where.categoryId = filter.categoryId;
    if (filter.from) where.endsAt = { gt: filter.from };
    if (filter.to) where.scheduledAt = { lt: filter.to };
    return this.db.task.findMany({
      where,
      orderBy: [{ scheduledAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      take: filter.limit,
      skip: filter.offset,
    });
  }

  async inAgenda<T>(
    userId: string,
    action: (unit: TaskUnitOfWork) => Promise<T>,
  ): Promise<T> {
    try {
      return await agendaTransaction(
        this.db,
        this.schema,
        userId,
        (transaction) => action(taskUnit(transaction, userId)),
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2003')
          throw new ApplicationError(409, 'CATEGORY_CHANGED');
        if (error.code === 'P2034')
          throw new ApplicationError(409, 'CONCURRENT_CHANGE');
      }
      throw error;
    }
  }
}

function taskUnit(
  db: Prisma.TransactionClient,
  userId: string,
): TaskUnitOfWork {
  return {
    find: (id) => db.task.findFirst({ where: { id, userId, deletedAt: null } }),
    categoryExists: async (id) =>
      Boolean(
        await db.category.findFirst({
          where: { id, userId },
          select: { id: true },
        }),
      ),
    conflicts: async (start, end, excludeId) => {
      const where: Prisma.TaskWhereInput = {
        userId,
        deletedAt: null,
        status: { in: ['PENDING', 'IN_PROGRESS'] },
        scheduledAt: { lt: end },
        endsAt: { gt: start },
      };
      if (excludeId) where.id = { not: excludeId };
      const tasks = await db.task.findMany({
        where,
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      return tasks.map((task) => task.id);
    },
    create: (fields, endsAt) =>
      db.task.create({ data: { ...fields, userId, endsAt } }),
    update: (id, fields, endsAt) =>
      db.task.update({
        where: { id, userId, deletedAt: null },
        data: { ...fields, endsAt, version: { increment: 1 } },
      }),
    remove: async (id) => {
      await db.task.update({
        where: { id, userId, deletedAt: null },
        data: { deletedAt: new Date(), version: { increment: 1 } },
      });
    },
  };
}
