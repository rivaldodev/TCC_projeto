import type { FastifyInstance } from 'fastify';
import { parseInput } from '../../shared/validation.js';
import {
  loginSchema,
  profileSchema,
  registrationSchema,
} from '../users/domain/user.js';
import type { UserRepository } from '../users/persistence/user-repository.js';
import type { AccountService } from './account-service.js';
import { authenticatedUser } from './authenticate.js';

export function authRoutes(
  app: FastifyInstance,
  accounts: AccountService,
  users: Pick<UserRepository, 'updateHobbies'>,
) {
  app.post('/auth/register', async (request, reply) => {
    const input = parseInput(registrationSchema, request.body);
    return reply.code(201).send(await accounts.register(input, request.ip));
  });
  app.post('/auth/login', async (request) => {
    const input = parseInput(loginSchema, request.body);
    return accounts.login(input.username, input.password, request.ip);
  });
  app.post('/auth/logout', async (request, reply) => {
    authenticatedUser(request);
    if (request.bearerToken) await accounts.logout(request.bearerToken);
    return reply.code(204).send();
  });
  app.put('/me/profile', async (request) => {
    const input = parseInput(profileSchema, request.body);
    return users.updateHobbies(authenticatedUser(request).id, input.hobbies);
  });
}
