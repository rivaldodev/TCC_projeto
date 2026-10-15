import { ApplicationError } from '../../../shared/application-error.js';

export type TaskStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH';
export type ScheduleFlexibility = 'FLEXIBLE' | 'FIXED';

export interface TaskFields {
  title: string;
  description: string;
  notes: string;
  categoryId: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  scheduledAt: Date | null;
  durationMinutes: number;
  deadline: Date | null;
  flexibility: ScheduleFlexibility;
  canReschedule: boolean;
}

export interface TaskRecord extends TaskFields {
  id: string;
  userId: string;
  endsAt: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export function taskEnd(
  fields: Pick<TaskFields, 'scheduledAt' | 'durationMinutes' | 'deadline'>,
): Date | null {
  if (
    !Number.isInteger(fields.durationMinutes) ||
    fields.durationMinutes < 1 ||
    fields.durationMinutes > 1440
  ) {
    throw new ApplicationError(422, 'INVALID_DURATION');
  }
  if (!fields.scheduledAt) return null;
  const end = new Date(
    fields.scheduledAt.getTime() + fields.durationMinutes * 60000,
  );
  if (!Number.isFinite(end.getTime()))
    throw new ApplicationError(422, 'INVALID_SCHEDULE');
  if (fields.deadline && end > fields.deadline)
    throw new ApplicationError(422, 'DEADLINE_EXCEEDED');
  return end;
}

export function occupiesAgenda(status: TaskStatus): boolean {
  return status === 'PENDING' || status === 'IN_PROGRESS';
}
