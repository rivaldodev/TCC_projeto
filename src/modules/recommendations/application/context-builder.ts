import { z } from 'zod';
import type { TaskRepository } from '../../tasks/application/task-repository.js';
import { occupiesAgenda, type TaskRecord } from '../../tasks/domain/task.js';
import type { PreferenceRepository } from '../../preferences/application/preference-service.js';
import type { PreferenceFields } from '../../preferences/domain/preference.js';
import { ApplicationError } from '../../../shared/application-error.js';

const inputSchema = z
  .strictObject({
    userId: z.uuid(),
    taskId: z.uuid(),
    timezone: z.string().min(1),
    from: z.date(),
    to: z.date(),
    additionalContext: z.string().trim().max(2000),
  })
  .refine(
    (value) =>
      value.to > value.from &&
      value.to.getTime() - value.from.getTime() <= 14 * 86400000,
  );
export interface ContextTask {
  id: string;
  title: string;
  categoryId: string | null;
  status: TaskRecord['status'];
  priority: TaskRecord['priority'];
  scheduledAt: string | null;
  endsAt: string | null;
  durationMinutes: number;
  deadline: string | null;
  flexibility: TaskRecord['flexibility'];
  canReschedule: boolean;
  version: number;
}
export interface RecommendationContext {
  version: 1;
  timezone: string;
  horizon: { from: string; to: string };
  affectedTaskId: string;
  tasks: ContextTask[];
  preferences: PreferenceFields[];
  additionalContext: string;
}

export class RecommendationContextBuilder {
  constructor(
    private readonly tasks: Pick<TaskRepository, 'find' | 'list'>,
    private readonly preferences: Pick<PreferenceRepository, 'list'>,
  ) {}

  async build(
    input: z.infer<typeof inputSchema>,
  ): Promise<RecommendationContext> {
    const parsed = inputSchema.safeParse(input);
    if (!parsed.success)
      throw new ApplicationError(422, 'INVALID_RECOMMENDATION_CONTEXT');
    const request = parsed.data;
    try {
      new Intl.DateTimeFormat('pt-BR', { timeZone: request.timezone });
    } catch {
      throw new ApplicationError(422, 'INVALID_TIMEZONE');
    }
    const affected = await this.tasks.find(request.userId, request.taskId);
    if (!affected || affected.userId !== request.userId || affected.deletedAt)
      throw new ApplicationError(404, 'TASK_NOT_FOUND');
    if (!occupiesAgenda(affected.status))
      throw new ApplicationError(409, 'TASK_NOT_ACTIVE');
    const [related, preferences] = await Promise.all([
      this.tasks.list(request.userId, {
        from: request.from,
        to: request.to,
        limit: 101,
        offset: 0,
      }),
      this.preferences.list(request.userId, 101, 0),
    ]);
    if (related.length > 100 || preferences.length > 100)
      throw new ApplicationError(422, 'RECOMMENDATION_CONTEXT_LIMIT');
    if (
      related.some((task) => task.userId !== request.userId) ||
      preferences.some((preference) => preference.userId !== request.userId)
    )
      throw new ApplicationError(500, 'CONTEXT_OWNER_MISMATCH');
    const selected = new Map<string, TaskRecord>([[affected.id, affected]]);
    for (const task of related) {
      if (
        task.id === affected.id ||
        task.deletedAt ||
        !occupiesAgenda(task.status) ||
        !task.scheduledAt ||
        !task.endsAt
      )
        continue;
      if (task.scheduledAt < request.to && task.endsAt > request.from)
        selected.set(task.id, task);
    }
    if (selected.size > 100)
      throw new ApplicationError(422, 'RECOMMENDATION_CONTEXT_LIMIT');
    const categories = new Set(
      [...selected.values()].map((task) => task.categoryId),
    );
    return {
      version: 1,
      timezone: request.timezone,
      horizon: {
        from: request.from.toISOString(),
        to: request.to.toISOString(),
      },
      affectedTaskId: affected.id,
      tasks: [...selected.values()]
        .map(snapshot)
        .sort((left, right) => left.id.localeCompare(right.id)),
      preferences: preferences
        .filter(
          (preference) =>
            preference.enabled &&
            (!preference.categoryId || categories.has(preference.categoryId)),
        )
        .map((preference) => ({
          type: preference.type,
          categoryId: preference.categoryId,
          daysOfWeek: [...preference.daysOfWeek],
          startMinute: preference.startMinute,
          endMinute: preference.endMinute,
          minimumGapMinutes: preference.minimumGapMinutes,
          enabled: preference.enabled,
          constraintText: preference.constraintText,
        })),
      additionalContext: request.additionalContext,
    };
  }
}

function snapshot(task: TaskRecord): ContextTask {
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
