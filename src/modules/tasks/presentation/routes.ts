import type { FastifyInstance } from 'fastify';
import { idParams, parseInput } from '../../../shared/validation.js';
import { authenticatedUser } from '../../auth/authenticate.js';
import type { TaskService } from '../application/task-service.js';
import {
  createTaskSchema,
  deleteTaskQuery,
  taskListQuery,
  updateTaskSchema,
} from './schemas.js';

export function taskRoutes(app: FastifyInstance, tasks: TaskService) {
  app.get('/tasks', async (request) => ({
    items: await tasks.list(
      authenticatedUser(request).id,
      parseInput(taskListQuery, request.query),
    ),
  }));
  app.get('/tasks/:id', async (request) =>
    tasks.get(
      authenticatedUser(request).id,
      parseInput(idParams, request.params).id,
    ),
  );
  app.post('/tasks', async (request, reply) => {
    const task = await tasks.create(
      authenticatedUser(request).id,
      parseInput(createTaskSchema, request.body),
    );
    return reply.code(201).send(task);
  });
  app.patch('/tasks/:id', async (request) =>
    tasks.update(
      authenticatedUser(request).id,
      parseInput(idParams, request.params).id,
      parseInput(updateTaskSchema, request.body),
    ),
  );
  app.delete('/tasks/:id', async (request, reply) => {
    await tasks.remove(
      authenticatedUser(request).id,
      parseInput(idParams, request.params).id,
      parseInput(deleteTaskQuery, request.query).version,
    );
    return reply.code(204).send();
  });
}
