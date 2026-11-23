import type { RequestInput } from '../domain/request.js';
import type { PlanInput } from '../domain/plan.js';
import type { PrismaRecommendationRepository } from '../persistence/prisma-recommendation-repository.js';
import { ApplicationError } from '../../../shared/application-error.js';

type Repository = Pick<
  PrismaRecommendationRepository,
  | 'findExisting'
  | 'create'
  | 'get'
  | 'list'
  | 'decide'
  | 'findExistingPlan'
  | 'createPlan'
  | 'listPlans'
>;
export class RecommendationRequestService {
  constructor(
    private readonly repository: Repository,
    private readonly limiter: { consume(userId: string): Promise<void> },
    private readonly enabled: boolean,
  ) {}
  async create(userId: string, input: RequestInput) {
    const existing = await this.repository.findExisting(userId, input);
    if (existing) return existing;
    if (!this.enabled)
      throw new ApplicationError(503, 'RECOMMENDATION_UNAVAILABLE');
    if (Date.parse(input.to) <= Date.now())
      throw new ApplicationError(422, 'RECOMMENDATION_OUTSIDE_HORIZON');
    await this.limiter.consume(userId);
    return this.repository.create(userId, input);
  }
  async createPlan(userId: string, input: PlanInput) {
    const existing = await this.repository.findExistingPlan(userId, input);
    if (existing) return existing;
    if (!this.enabled)
      throw new ApplicationError(503, 'RECOMMENDATION_UNAVAILABLE');
    if (Date.parse(input.to) <= Date.now())
      throw new ApplicationError(422, 'RECOMMENDATION_OUTSIDE_HORIZON');
    await this.limiter.consume(userId);
    return this.repository.createPlan(userId, input);
  }
  listPlans(userId: string) {
    return this.repository.listPlans(userId);
  }
  get(userId: string, id: string) {
    return this.repository.get(userId, id);
  }
  list(userId: string, taskId: string) {
    return this.repository.list(userId, taskId);
  }
  decide(
    userId: string,
    id: string,
    decision: 'ACCEPTED' | 'REJECTED',
    confirmed: boolean,
    items?: number[],
  ) {
    return this.repository.decide(userId, id, decision, confirmed, items);
  }
}
