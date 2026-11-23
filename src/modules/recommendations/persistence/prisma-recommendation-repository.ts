import { createHash } from 'node:crypto';
import { Prisma } from '../../../generated/prisma/client.js';
import type { Database } from '../../../infrastructure/database/client.js';
import { agendaTransaction } from '../../../infrastructure/database/agenda-transaction.js';
import { ApplicationError } from '../../../shared/application-error.js';
import { occupiesAgenda } from '../../tasks/domain/task.js';
import type { RequestInput } from '../domain/request.js';
import type { PlanInput } from '../domain/plan.js';
import { itemProblem } from '../domain/validate-plan.js';
import type { Interval } from '../domain/schedule-validation.js';
import { validateRecommendation } from '../domain/validate-recommendation.js';
import {
  loadPlanConditions,
  loadValidationConditions,
} from './agenda-loader.js';
import { planRecommendationDto, readStoredPlan } from './stored-plan.js';
import {
  readStoredRecommendation,
  unavailableSchema,
} from './stored-recommendation.js';

const includeRecommendation = {
  recommendation: { include: { decision: true } },
} as const;
type RequestWithRecommendation = Prisma.RecommendationRequestGetPayload<{
  include: typeof includeRecommendation;
}>;
type Decision = 'ACCEPTED' | 'REJECTED';

function sortedBlocks(blocks: RequestInput['unavailable']) {
  return blocks
    .map((block) => ({
      from: new Date(block.from).toISOString(),
      to: new Date(block.to).toISOString(),
    }))
    .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}

function planInputHash(input: PlanInput): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        kind: 'PLAN',
        from: new Date(input.from).toISOString(),
        to: new Date(input.to).toISOString(),
        additionalContext: input.additionalContext,
        unavailable: sortedBlocks(input.unavailable),
      }),
    )
    .digest('hex');
}

function inputHash(input: RequestInput): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        taskId: input.taskId,
        from: new Date(input.from).toISOString(),
        to: new Date(input.to).toISOString(),
        additionalContext: input.additionalContext,
        unavailable: input.unavailable
          .map((block) => ({
            from: new Date(block.from).toISOString(),
            to: new Date(block.to).toISOString(),
          }))
          .sort(
            (a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to),
          ),
      }),
    )
    .digest('hex');
}

export class PrismaRecommendationRepository {
  constructor(
    private readonly db: Database,
    private readonly schema: string,
  ) {}

  findExisting(userId: string, input: RequestInput) {
    return this.findByKey(userId, input.idempotencyKey, inputHash(input));
  }

  findExistingPlan(userId: string, input: PlanInput) {
    return this.findByKey(userId, input.idempotencyKey, planInputHash(input));
  }

  private async findByKey(
    userId: string,
    idempotencyKey: string,
    hash: string,
  ) {
    const existing = await this.db.recommendationRequest.findUnique({
      where: { userId_idempotencyKey: { userId, idempotencyKey } },
      include: includeRecommendation,
    });
    if (!existing) return null;
    if (existing.inputHash !== hash)
      throw new ApplicationError(409, 'IDEMPOTENCY_CONFLICT');
    return requestDto(existing);
  }

  /** A PLAN has no affected task; the rest of the pipeline is shared (DEC-063). */
  createPlan(userId: string, input: PlanInput) {
    const hash = planInputHash(input);
    return agendaTransaction(
      this.db,
      this.schema,
      userId,
      async (transaction) => {
        const existing = await transaction.recommendationRequest.findUnique({
          where: {
            userId_idempotencyKey: {
              userId,
              idempotencyKey: input.idempotencyKey,
            },
          },
          include: includeRecommendation,
        });
        if (existing) {
          if (existing.inputHash !== hash)
            throw new ApplicationError(409, 'IDEMPOTENCY_CONFLICT');
          return requestDto(existing);
        }
        const request = await transaction.recommendationRequest.create({
          data: {
            userId,
            kind: 'PLAN',
            horizonFrom: new Date(input.from),
            horizonTo: new Date(input.to),
            unavailable: input.unavailable,
            additionalContext: input.additionalContext,
            idempotencyKey: input.idempotencyKey,
            inputHash: hash,
            outbox: { create: {} },
          },
          include: includeRecommendation,
        });
        return requestDto(request);
      },
    );
  }

  async listPlans(userId: string) {
    const requests = await this.db.recommendationRequest.findMany({
      where: { userId, kind: 'PLAN' },
      include: includeRecommendation,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 10,
    });
    return requests.map(requestDto);
  }

  create(userId: string, input: RequestInput) {
    const hash = inputHash(input);
    return agendaTransaction(
      this.db,
      this.schema,
      userId,
      async (transaction) => {
        const existing = await transaction.recommendationRequest.findUnique({
          where: {
            userId_idempotencyKey: {
              userId,
              idempotencyKey: input.idempotencyKey,
            },
          },
          include: includeRecommendation,
        });
        if (existing) {
          if (existing.inputHash !== hash)
            throw new ApplicationError(409, 'IDEMPOTENCY_CONFLICT');
          return requestDto(existing);
        }
        const task = await transaction.task.findFirst({
          where: { id: input.taskId, userId, deletedAt: null },
        });
        if (!task) throw new ApplicationError(404, 'TASK_NOT_FOUND');
        if (!occupiesAgenda(task.status))
          throw new ApplicationError(409, 'TASK_NOT_ACTIVE');
        const request = await transaction.recommendationRequest.create({
          data: {
            userId,
            affectedTaskId: input.taskId,
            horizonFrom: new Date(input.from),
            horizonTo: new Date(input.to),
            unavailable: input.unavailable,
            additionalContext: input.additionalContext,
            idempotencyKey: input.idempotencyKey,
            inputHash: hash,
            outbox: { create: {} },
          },
          include: includeRecommendation,
        });
        return requestDto(request);
      },
    );
  }

  async get(userId: string, id: string) {
    const request = await this.db.recommendationRequest.findFirst({
      where: { id, userId },
      include: includeRecommendation,
    });
    if (!request)
      throw new ApplicationError(404, 'RECOMMENDATION_REQUEST_NOT_FOUND');
    return requestDto(request);
  }

  async list(userId: string, taskId: string) {
    const requests = await this.db.recommendationRequest.findMany({
      where: { userId, affectedTaskId: taskId },
      include: includeRecommendation,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 20,
    });
    return requests.map(requestDto);
  }

  async decide(
    userId: string,
    id: string,
    decision: Decision,
    confirmed: boolean,
    selectedItems?: number[],
  ) {
    if (confirmed !== (decision === 'ACCEPTED'))
      throw new ApplicationError(422, 'EXPLICIT_CONFIRMATION_REQUIRED');
    const items = [...new Set(selectedItems ?? [])].sort((a, b) => a - b);
    return agendaTransaction(
      this.db,
      this.schema,
      userId,
      async (transaction) => {
        const record = await transaction.recommendation.findFirst({
          where: { id, userId },
          include: { decision: true, request: true },
        });
        if (!record)
          throw new ApplicationError(404, 'RECOMMENDATION_NOT_FOUND');
        const plan = record.request.kind === 'PLAN';
        if (plan !== (selectedItems !== undefined) && decision === 'ACCEPTED')
          throw new ApplicationError(422, 'PLAN_ITEMS_REQUIRED');
        if (record.decision) {
          if (
            record.decision.decision !== decision ||
            record.decision.selectedItems.join() !== items.join()
          )
            throw new ApplicationError(409, 'DECISION_CONFLICT');
          return { decision };
        }
        if (record.request.status !== 'COMPLETED')
          throw new ApplicationError(409, 'RECOMMENDATION_NOT_COMPLETED');
        if (plan && decision === 'ACCEPTED')
          await acceptPlan(transaction, userId, record, items);
        if (!plan && decision === 'ACCEPTED') {
          const stored = readStoredRecommendation(record);
          const unavailable = unavailableSchema.safeParse(
            record.request.unavailable,
          );
          if (
            !unavailable.success ||
            stored.context.affectedTaskId !== record.request.affectedTaskId ||
            new Date(stored.context.horizon.from).getTime() !==
              record.request.horizonFrom.getTime() ||
            new Date(stored.context.horizon.to).getTime() !==
              record.request.horizonTo.getTime() ||
            stored.context.additionalContext !==
              record.request.additionalContext
          )
            throw new ApplicationError(
              409,
              'RECOMMENDATION_INVALID_STORED_DATA',
            );
          const conditions = await loadValidationConditions(
            transaction,
            userId,
            unavailable.data,
          );
          const validated = validateRecommendation(
            stored.proposal,
            stored.context,
            conditions,
          );
          for (const action of validated.actions) {
            const updated = await transaction.task.updateMany({
              where: {
                id: action.taskId,
                userId,
                deletedAt: null,
                version: action.expectedVersion,
              },
              data: {
                scheduledAt: action.scheduledAt,
                endsAt: action.endsAt,
                version: { increment: 1 },
              },
            });
            if (updated.count !== 1)
              throw new ApplicationError(409, 'RECOMMENDATION_STALE_TASK');
          }
        }
        await transaction.recommendationDecision.create({
          data: {
            recommendationId: id,
            userId,
            decision,
            confirmed,
            selectedItems: decision === 'ACCEPTED' ? items : [],
          },
        });
        return { decision };
      },
    );
  }
}

/**
 * Creates the confirmed items after checking them again against the current agenda, in the same
 * transaction; any item that no longer fits aborts the whole confirmation (nothing half-created).
 */
async function acceptPlan(
  transaction: Prisma.TransactionClient,
  userId: string,
  record: {
    contextSnapshot: Prisma.JsonValue;
    proposal: Prisma.JsonValue;
    validatedActions: Prisma.JsonValue;
    validationVersion: string;
    request: {
      unavailable: Prisma.JsonValue;
      horizonFrom: Date;
      horizonTo: Date;
    };
  },
  selected: number[],
) {
  const stored = readStoredPlan(record);
  const unavailable = unavailableSchema.safeParse(record.request.unavailable);
  if (
    !unavailable.success ||
    new Date(stored.context.horizon.from).getTime() !==
      record.request.horizonFrom.getTime() ||
    new Date(stored.context.horizon.to).getTime() !==
      record.request.horizonTo.getTime()
  )
    throw new ApplicationError(409, 'RECOMMENDATION_INVALID_STORED_DATA');
  const byIndex = new Map(stored.items.map((item) => [item.index, item]));
  const chosen = selected.map((index) => byIndex.get(index));
  if (!chosen.length || chosen.some((item) => !item))
    throw new ApplicationError(422, 'PLAN_INVALID_SELECTION');
  const conditions = await loadPlanConditions(
    transaction,
    userId,
    unavailable.data,
  );
  if (conditions.timezone !== stored.context.timezone)
    throw new ApplicationError(409, 'RECOMMENDATION_STALE_TIMEZONE');
  const accepted: Interval[] = [];
  for (const item of chosen) {
    if (!item) continue;
    const start = Date.parse(item.scheduledAt);
    const problem = itemProblem(
      start,
      item.categoryId,
      accepted,
      stored.context,
      conditions,
    );
    if (problem) throw new ApplicationError(409, 'PLAN_ITEM_STALE');
    accepted.push({
      start,
      end: Date.parse(item.endsAt),
      taskId: `plan-${item.index}`,
      categoryId: item.categoryId,
      changed: true,
    });
    await transaction.task.create({
      data: {
        userId,
        title: item.title,
        categoryId: item.categoryId,
        scheduledAt: new Date(item.scheduledAt),
        endsAt: new Date(item.endsAt),
        durationMinutes: item.durationMinutes,
      },
    });
  }
}

function requestDto(request: RequestWithRecommendation) {
  const record = request.recommendation;
  if (!record)
    return {
      id: request.id,
      kind: request.kind,
      status: request.status,
      errorCode: request.errorCode,
      recommendation: null,
    };
  if (request.kind === 'PLAN')
    return {
      id: request.id,
      kind: request.kind,
      status: request.status,
      errorCode: request.errorCode,
      recommendation: planRecommendationDto(record),
    };
  const stored = readStoredRecommendation(record);
  const tasks = new Map(stored.context.tasks.map((task) => [task.id, task]));
  const actions = stored.proposal.actions.map((action) => {
    const task = tasks.get(action.taskId);
    if (!task)
      throw new ApplicationError(409, 'RECOMMENDATION_INVALID_STORED_DATA');
    return {
      taskId: task.id,
      title: task.title,
      from: task.scheduledAt,
      to: action.scheduledAt,
      reason: action.reason,
      expectedVersion: task.version,
      durationMinutes: task.durationMinutes,
      priority: task.priority,
      deadline: task.deadline,
    };
  });
  return {
    id: request.id,
    kind: request.kind,
    status: request.status,
    errorCode: request.errorCode,
    recommendation: {
      id: record.id,
      kind: 'REORGANIZE' as const,
      summary: stored.proposal.summary,
      justification: stored.proposal.justification,
      actions,
      decision: record.decision?.decision ?? null,
    },
  };
}
