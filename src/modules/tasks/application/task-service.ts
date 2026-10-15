import { ApplicationError } from '../../../shared/application-error.js';
import {
  occupiesAgenda,
  taskEnd,
  type TaskFields,
  type TaskRecord,
} from '../domain/task.js';
import type {
  TaskFilter,
  TaskRepository,
  TaskUnitOfWork,
  TaskUpdate,
} from './task-repository.js';

export class TaskService {
  constructor(private readonly repository: TaskRepository) {}

  async get(userId: string, id: string): Promise<TaskRecord> {
    const task = await this.repository.find(userId, id);
    if (!task) throw new ApplicationError(404, 'TASK_NOT_FOUND');
    return task;
  }

  list(userId: string, filter: TaskFilter) {
    return this.repository.list(userId, filter);
  }

  create(userId: string, fields: TaskFields): Promise<TaskRecord> {
    return this.repository.inAgenda(userId, async (unit) => {
      const endsAt = await validateAgenda(unit, fields);
      return unit.create(fields, endsAt);
    });
  }

  update(userId: string, id: string, input: TaskUpdate): Promise<TaskRecord> {
    return this.repository.inAgenda(userId, async (unit) => {
      const existing = await versionedTask(unit, id, input.version);
      const fields: TaskFields = {
        title: input.title ?? existing.title,
        description: input.description ?? existing.description,
        notes: input.notes ?? existing.notes,
        categoryId:
          input.categoryId === undefined
            ? existing.categoryId
            : input.categoryId,
        status: input.status ?? existing.status,
        priority: input.priority ?? existing.priority,
        scheduledAt:
          input.scheduledAt === undefined
            ? existing.scheduledAt
            : input.scheduledAt,
        durationMinutes: input.durationMinutes ?? existing.durationMinutes,
        deadline:
          input.deadline === undefined ? existing.deadline : input.deadline,
        flexibility: input.flexibility ?? existing.flexibility,
        canReschedule: input.canReschedule ?? existing.canReschedule,
      };
      const endsAt = await validateAgenda(unit, fields, id);
      return unit.update(id, fields, endsAt);
    });
  }

  remove(userId: string, id: string, version: number): Promise<void> {
    return this.repository.inAgenda(userId, async (unit) => {
      await versionedTask(unit, id, version);
      await unit.remove(id);
    });
  }
}

async function versionedTask(
  unit: TaskUnitOfWork,
  id: string,
  version: number,
) {
  const task = await unit.find(id);
  if (!task) throw new ApplicationError(404, 'TASK_NOT_FOUND');
  if (task.version !== version)
    throw new ApplicationError(409, 'STALE_VERSION');
  return task;
}

async function validateAgenda(
  unit: TaskUnitOfWork,
  fields: TaskFields,
  excludeId?: string,
): Promise<Date | null> {
  const endsAt = taskEnd(fields);
  if (fields.categoryId && !(await unit.categoryExists(fields.categoryId)))
    throw new ApplicationError(422, 'INVALID_CATEGORY');
  if (fields.scheduledAt && endsAt && occupiesAgenda(fields.status)) {
    const conflictIds = await unit.conflicts(
      fields.scheduledAt,
      endsAt,
      excludeId,
    );
    if (conflictIds.length > 0)
      throw new ApplicationError(409, 'TASK_CONFLICT', { conflictIds });
  }
  return endsAt;
}
