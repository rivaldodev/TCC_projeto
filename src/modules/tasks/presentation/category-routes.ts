import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { idParams, pageQuery, parseInput } from '../../../shared/validation.js';
import { authenticatedUser } from '../../auth/authenticate.js';
import type { CategoryService } from '../application/category-service.js';

const categorySchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
});

export function categoryRoutes(
  app: FastifyInstance,
  categories: CategoryService,
) {
  app.get('/categories', async (request) => {
    const query = parseInput(pageQuery, request.query);
    return {
      items: await categories.list(
        authenticatedUser(request).id,
        query.limit,
        query.offset,
      ),
    };
  });
  app.get('/categories/:id', async (request) =>
    categories.get(
      authenticatedUser(request).id,
      parseInput(idParams, request.params).id,
    ),
  );
  app.post('/categories', async (request, reply) => {
    const category = await categories.create(
      authenticatedUser(request).id,
      parseInput(categorySchema, request.body).name,
    );
    return reply.code(201).send(category);
  });
  app.patch('/categories/:id', async (request) =>
    categories.update(
      authenticatedUser(request).id,
      parseInput(idParams, request.params).id,
      parseInput(categorySchema, request.body).name,
    ),
  );
  app.delete('/categories/:id', async (request, reply) => {
    await categories.remove(
      authenticatedUser(request).id,
      parseInput(idParams, request.params).id,
    );
    return reply.code(204).send();
  });
}
