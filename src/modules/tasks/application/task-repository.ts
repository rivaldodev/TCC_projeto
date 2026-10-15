import type { TaskFields, TaskRecord } from '../domain/task.js';

export interface TaskFilter {
  status?: TaskFields['status'] | undefined;
  priority?: TaskFields['priority'] | undefined;
  categoryId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  limit: number;
  offset: number;
}

export type TaskUpdate = { version: number } & {
  [Key in keyof TaskFields]?: TaskFields[Key] | undefined;
};

export interface TaskUnitOfWork {
  find(id: string): Promise<TaskRecord | null>;
  categoryExists(id: string): Promise<boolean>;
  conflicts(start: Date, end: Date, excludeId?: string): Promise<string[]>;
  create(fields: TaskFields, endsAt: Date | null): Promise<TaskRecord>;
  update(
    id: string,
    fields: TaskFields,
    endsAt: Date | null,
  ): Promise<TaskRecord>;
  remove(id: string): Promise<void>;
}

export interface TaskRepository {
  find(userId: string, id: string): Promise<TaskRecord | null>;
  list(userId: string, filter: TaskFilter): Promise<TaskRecord[]>;
  inAgenda<T>(
    userId: string,
    action: (unit: TaskUnitOfWork) => Promise<T>,
  ): Promise<T>;
}
