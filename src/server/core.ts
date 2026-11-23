import type { FastifyInstance } from 'fastify';
import type { Database } from '../infrastructure/database/client.js';
import {
  authenticatedUser,
  authenticationHook,
} from '../modules/auth/authenticate.js';
import { PreferenceService } from '../modules/preferences/application/preference-service.js';
import { PrismaPreferenceRepository } from '../modules/preferences/persistence/prisma-preference-repository.js';
import { preferenceRoutes } from '../modules/preferences/presentation/routes.js';
import { CategoryService } from '../modules/tasks/application/category-service.js';
import { TaskService } from '../modules/tasks/application/task-service.js';
import { PrismaCategoryRepository } from '../modules/tasks/persistence/prisma-category-repository.js';
import { PrismaTaskRepository } from '../modules/tasks/persistence/prisma-task-repository.js';
import { categoryRoutes } from '../modules/tasks/presentation/category-routes.js';
import { taskRoutes } from '../modules/tasks/presentation/routes.js';
import { UserRepository } from '../modules/users/persistence/user-repository.js';
import { recommendationRoutes } from '../modules/recommendations/presentation/routes.js';
import type { RecommendationRequestService } from '../modules/recommendations/application/request-service.js';
import type { AccountService } from '../modules/auth/account-service.js';
import { authRoutes } from '../modules/auth/routes.js';

export function registerCore(
  app: FastifyInstance,
  db: Database,
  schema: string,
  recommendations?: RecommendationRequestService,
  accounts?: AccountService,
) {
  const tasks = new TaskService(new PrismaTaskRepository(db, schema));
  const categories = new CategoryService(new PrismaCategoryRepository(db));
  const preferences = new PreferenceService(
    new PrismaPreferenceRepository(db, schema),
  );
  const users = new UserRepository(db);
  void app.register(
    (api, _options, done) => {
      api.decorateRequest('identity', null);
      api.decorateRequest('bearerToken', null);
      api.addHook('onRequest', authenticationHook(users));
      api.addHook('onSend', async (_request, reply, payload) => {
        reply.header('Cache-Control', 'no-store');
        return payload;
      });
      api.get('/me', (request) => Promise.resolve(authenticatedUser(request)));
      if (accounts) authRoutes(api, accounts, users);
      taskRoutes(api, tasks);
      categoryRoutes(api, categories);
      preferenceRoutes(api, preferences);
      if (recommendations) recommendationRoutes(api, recommendations);
      done();
    },
    { prefix: '/api' },
  );
}
