import type { FastifyInstance } from 'fastify';
import { idParams, pageQuery, parseInput } from '../../../shared/validation.js';
import { authenticatedUser } from '../../auth/authenticate.js';
import type { PreferenceService } from '../application/preference-service.js';
import { preferenceSchema } from './schemas.js';

export function preferenceRoutes(
  app: FastifyInstance,
  preferences: PreferenceService,
) {
  app.get('/preferences', async (request) => {
    const query = parseInput(pageQuery, request.query);
    return {
      items: await preferences.list(
        authenticatedUser(request).id,
        query.limit,
        query.offset,
      ),
    };
  });
  app.get('/preferences/:id', async (request) =>
    preferences.get(
      authenticatedUser(request).id,
      parseInput(idParams, request.params).id,
    ),
  );
  app.post('/preferences', async (request, reply) => {
    const preference = await preferences.create(
      authenticatedUser(request).id,
      parseInput(preferenceSchema, request.body),
    );
    return reply.code(201).send(preference);
  });
  app.put('/preferences/:id', async (request) =>
    preferences.replace(
      authenticatedUser(request).id,
      parseInput(idParams, request.params).id,
      parseInput(preferenceSchema, request.body),
    ),
  );
  app.delete('/preferences/:id', async (request, reply) => {
    await preferences.remove(
      authenticatedUser(request).id,
      parseInput(idParams, request.params).id,
    );
    return reply.code(204).send();
  });
}
