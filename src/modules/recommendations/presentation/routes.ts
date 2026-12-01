import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticatedUser } from '../../auth/authenticate.js';
import { idParams, parseInput } from '../../../shared/validation.js';
import { ApplicationError } from '../../../shared/application-error.js';
import { requestInputSchema, decisionInputSchema } from '../domain/request.js';
import { planInputSchema } from '../domain/plan.js';
import type { RecommendationRequestService } from '../application/request-service.js';

export function recommendationRoutes(
  app: FastifyInstance,
  service: RecommendationRequestService,
) {
  app.post('/recommendation-requests', async (request, reply) => {
    try {
      return reply
        .code(202)
        .send(
          await service.create(
            authenticatedUser(request).id,
            parseInput(requestInputSchema, request.body),
          ),
        );
    } catch (error) {
      if (error instanceof ApplicationError && error.statusCode === 429)
        reply.header('Retry-After', error.details?.retryAfter ?? 1);
      throw error;
    }
  });
  app.post('/plan-requests', async (request, reply) => {
    try {
      return reply
        .code(202)
        .send(
          await service.createPlan(
            authenticatedUser(request).id,
            parseInput(planInputSchema, request.body),
          ),
        );
    } catch (error) {
      if (error instanceof ApplicationError && error.statusCode === 429)
        reply.header('Retry-After', error.details?.retryAfter ?? 1);
      throw error;
    }
  });
  app.get('/plan-requests', async (request) => ({
    items: await service.listPlans(authenticatedUser(request).id),
  }));
  app.get('/recommendation-requests', async (request) => ({
    items: await service.list(
      authenticatedUser(request).id,
      parseInput(z.strictObject({ taskId: z.uuid() }), request.query).taskId,
    ),
  }));
  app.get('/recommendation-requests/:id', async (request) =>
    service.get(
      authenticatedUser(request).id,
      parseInput(idParams, request.params).id,
    ),
  );
  app.post('/recommendations/:id/decision', async (request) => {
    const input = parseInput(decisionInputSchema, request.body);
    return service.decide(
      authenticatedUser(request).id,
      parseInput(idParams, request.params).id,
      input.decision,
      input.confirmed,
      input.decision === 'ACCEPTED' ? input.items : undefined,
    );
  });
}
