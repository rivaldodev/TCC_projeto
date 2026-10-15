import { z } from 'zod';
import { pagination } from '../../../shared/validation.js';

const instant = z.iso
  .datetime({ offset: true, precision: 3 })
  .or(z.iso.datetime({ offset: true, precision: 0 }))
  .transform((value) => new Date(value));
const status = z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']);
const priority = z.enum(['LOW', 'MEDIUM', 'HIGH']);
const taskFields = {
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000),
  notes: z.string().max(2000),
  categoryId: z.uuid().nullable(),
  status,
  priority,
  scheduledAt: instant.nullable(),
  durationMinutes: z.number().int().min(1).max(1440),
  deadline: instant.nullable(),
  flexibility: z.enum(['FLEXIBLE', 'FIXED']),
  canReschedule: z.boolean(),
};

export const createTaskSchema = z.strictObject({
  ...taskFields,
  description: taskFields.description.default(''),
  notes: taskFields.notes.default(''),
  categoryId: taskFields.categoryId.default(null),
  status: status.default('PENDING'),
  priority: priority.default('MEDIUM'),
  scheduledAt: taskFields.scheduledAt.default(null),
  deadline: taskFields.deadline.default(null),
  flexibility: taskFields.flexibility.default('FLEXIBLE'),
  canReschedule: taskFields.canReschedule.default(true),
});
export const updateTaskSchema = z
  .strictObject(taskFields)
  .partial()
  .extend({ version: z.number().int().min(1) })
  .refine((value) => Object.keys(value).length > 1);
export const deleteTaskQuery = z.strictObject({
  version: z.coerce.number().int().min(1),
});
export const taskListQuery = z
  .strictObject({
    ...pagination,
    status: status.optional(),
    priority: priority.optional(),
    categoryId: z.uuid().optional(),
    from: instant.optional(),
    to: instant.optional(),
  })
  .refine((value) => !value.from || !value.to || value.from < value.to);
