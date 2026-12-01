import type { Prisma } from '../../../generated/prisma/client.js';
import { ApplicationError } from '../../../shared/application-error.js';
import type { ContextTask } from '../domain/context.js';
import type { TaskRecord } from '../../tasks/domain/task.js';
import type { ValidationConditions } from '../domain/validate-recommendation.js';
import type { PlanConditions } from '../domain/validate-plan.js';

export async function loadValidationConditions(
  db: Prisma.TransactionClient,
  userId: string,
  unavailable: readonly { from: string; to: string }[],
  now = new Date(),
): Promise<ValidationConditions> {
  const [user, tasks, preferences] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { timezone: true } }),
    db.task.findMany({
      where: {
        userId,
        deletedAt: null,
        status: { in: ['PENDING', 'IN_PROGRESS'] },
      },
      orderBy: { id: 'asc' },
      take: 1001,
    }),
    db.userPreference.findMany({
      where: { userId },
      orderBy: { id: 'asc' },
      take: 101,
    }),
  ]);
  if (!user) throw new ApplicationError(401, 'UNAUTHORIZED');
  if (tasks.length > 1000)
    throw new ApplicationError(422, 'RECOMMENDATION_AGENDA_LIMIT');
  if (preferences.length > 100)
    throw new ApplicationError(422, 'RECOMMENDATION_PREFERENCE_LIMIT');
  return {
    now,
    timezone: user.timezone,
    agenda: tasks.map(snapshotTask),
    agendaComplete: true,
    preferences: preferences.map(
      ({
        type,
        categoryId,
        daysOfWeek,
        startMinute,
        endMinute,
        minimumGapMinutes,
        enabled,
        constraintText,
      }) => ({
        type,
        categoryId,
        daysOfWeek,
        startMinute,
        endMinute,
        minimumGapMinutes,
        enabled,
        constraintText,
      }),
    ),
    unavailable: unavailable.map((block) => ({ ...block })),
  };
}

/** Validation conditions plus the user's categories, read in the same agenda transaction. */
export async function loadPlanConditions(
  db: Prisma.TransactionClient,
  userId: string,
  unavailable: readonly { from: string; to: string }[],
  now = new Date(),
): Promise<PlanConditions & { categories: { id: string; name: string }[] }> {
  const [conditions, categories] = await Promise.all([
    loadValidationConditions(db, userId, unavailable, now),
    db.category.findMany({
      where: { userId },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 100,
    }),
  ]);
  return {
    ...conditions,
    categories,
    categoryIds: new Set(categories.map((category) => category.id)),
  };
}

export function snapshotTask(task: TaskRecord): ContextTask {
  return {
    id: task.id,
    title: task.title,
    categoryId: task.categoryId,
    status: task.status,
    priority: task.priority,
    scheduledAt: task.scheduledAt?.toISOString() ?? null,
    endsAt: task.endsAt?.toISOString() ?? null,
    durationMinutes: task.durationMinutes,
    deadline: task.deadline?.toISOString() ?? null,
    flexibility: task.flexibility,
    canReschedule: task.canReschedule,
    version: task.version,
  };
}
