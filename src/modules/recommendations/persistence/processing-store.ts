import { randomUUID } from 'node:crypto';
import type {
  Prisma,
  RecommendationRequest,
} from '../../../generated/prisma/client.js';
import type { Database } from '../../../infrastructure/database/client.js';

/** What a completed request stores: reorganization actions or validated plan items. */
export interface StoredGeneration {
  context: unknown;
  proposal: unknown;
  actions: unknown;
  validationVersion: string;
}

export type ProcessingClaim = RecommendationRequest & {
  processingToken: string;
};

export function jsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

export class RecommendationProcessingStore {
  constructor(private readonly db: Database) {}

  claim(
    id: string,
    leaseMs: number,
    maxAttempts: number,
    now = new Date(),
  ): Promise<ProcessingClaim | null> {
    return this.db.$transaction(async (transaction) => {
      const row = await transaction.recommendationRequest.findUnique({
        where: { id },
      });
      if (
        !row ||
        (row.status !== 'PENDING' &&
          !(
            row.status === 'PROCESSING' &&
            row.processingLeaseUntil &&
            row.processingLeaseUntil <= now
          ))
      )
        return null;
      const where = {
        id,
        status: row.status,
        attempts: row.attempts,
        processingToken: row.processingToken,
        processingLeaseUntil: row.processingLeaseUntil,
      };
      if (row.attempts >= maxAttempts) {
        const changed = await transaction.recommendationRequest.updateMany({
          where,
          data: {
            status: 'FAILED',
            processingToken: null,
            processingLeaseUntil: null,
            completedAt: now,
            errorCode: 'RECOMMENDATION_ATTEMPTS_EXHAUSTED',
          },
        });
        if (changed.count)
          await transaction.llmInteraction.updateMany({
            where: { requestId: id, finishedAt: null },
            data: { finishedAt: now, errorCode: 'PROCESSING_INTERRUPTED' },
          });
        return null;
      }
      const token = randomUUID();
      const changed = await transaction.recommendationRequest.updateMany({
        where,
        data: {
          status: 'PROCESSING',
          processingToken: token,
          processingLeaseUntil: new Date(now.getTime() + leaseMs),
          attempts: { increment: 1 },
          errorCode: null,
        },
      });
      if (!changed.count) return null;
      await transaction.llmInteraction.updateMany({
        where: { requestId: id, finishedAt: null },
        data: { finishedAt: now, errorCode: 'PROCESSING_INTERRUPTED' },
      });
      const claimed = await transaction.recommendationRequest.findUniqueOrThrow(
        { where: { id } },
      );
      return { ...claimed, processingToken: token };
    });
  }

  beginInteraction(
    claim: ProcessingClaim,
    data: Prisma.LlmInteractionUncheckedCreateInput,
  ) {
    return this.db.$transaction(async (transaction) => {
      const owned = await transaction.recommendationRequest.updateMany({
        where: this.owned(claim),
        data: { errorCode: null },
      });
      if (!owned.count) return false;
      await transaction.llmInteraction.create({ data });
      return true;
    });
  }

  complete(
    claim: ProcessingClaim,
    generated: StoredGeneration,
    interaction: Prisma.LlmInteractionUpdateManyMutationInput,
  ): Promise<boolean> {
    return this.db.$transaction(async (transaction) => {
      const changed = await transaction.recommendationRequest.updateMany({
        where: this.owned(claim),
        data: {
          status: 'COMPLETED',
          processingToken: null,
          processingLeaseUntil: null,
          completedAt: new Date(),
          errorCode: null,
        },
      });
      if (!changed.count) return false;
      await transaction.recommendation.create({
        data: {
          requestId: claim.id,
          userId: claim.userId,
          contextSnapshot: jsonValue(generated.context),
          proposal: jsonValue(generated.proposal),
          validatedActions: jsonValue(generated.actions),
          validationVersion: generated.validationVersion,
        },
      });
      await transaction.llmInteraction.updateMany({
        where: { requestId: claim.id, attempt: claim.attempts },
        data: interaction,
      });
      return true;
    });
  }

  fail(
    claim: ProcessingClaim,
    code: string,
    retry: boolean,
    interaction: Prisma.LlmInteractionUpdateManyMutationInput = {},
  ): Promise<boolean> {
    return this.db.$transaction(async (transaction) => {
      const now = new Date();
      const changed = await transaction.recommendationRequest.updateMany({
        where: this.owned(claim),
        data: {
          status: retry ? 'PENDING' : 'FAILED',
          processingToken: null,
          processingLeaseUntil: null,
          completedAt: retry ? null : now,
          errorCode: code,
        },
      });
      if (!changed.count) return false;
      await transaction.llmInteraction.updateMany({
        where: { requestId: claim.id, attempt: claim.attempts },
        data: { ...interaction, finishedAt: now, errorCode: code },
      });
      if (retry)
        await transaction.recommendationOutbox.update({
          where: { requestId: claim.id },
          data: {
            publishedAt: null,
            claimToken: null,
            leaseUntil: null,
            availableAt: new Date(now.getTime() + 1000),
          },
        });
      return true;
    });
  }

  private owned(claim: ProcessingClaim) {
    return {
      id: claim.id,
      status: 'PROCESSING' as const,
      processingToken: claim.processingToken,
      processingLeaseUntil: { gt: new Date() },
    };
  }
}
