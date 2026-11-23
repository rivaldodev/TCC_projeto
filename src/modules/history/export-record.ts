import { createHash } from 'node:crypto';
import type { Prisma } from '../../generated/prisma/client.js';

export const historyExportVersion = 'history-export-v1';

export const historyInclude = {
  interactions: { orderBy: { attempt: 'asc' } },
  recommendation: { include: { decision: true } },
} as const satisfies Prisma.RecommendationRequestInclude;

export type HistoryRow = Prisma.RecommendationRequestGetPayload<{
  include: typeof historyInclude;
}>;

export interface ExportOptions {
  includeContent: boolean;
}

export interface OmittedContent {
  omitted: true;
  bytes: number;
  sha256: string;
}

/** Text that may hold user data is replaced by size and digest unless content was requested. */
function content(value: unknown, options: ExportOptions): unknown {
  if (value === null || value === undefined) return null;
  if (options.includeContent) return value;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return {
    omitted: true,
    bytes: Buffer.byteLength(text, 'utf8'),
    sha256: sha256(text),
  } satisfies OmittedContent;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** Pseudonym, not anonymization: the same user always maps to the same value. */
export function subjectOf(userId: string): string {
  return sha256(`history-subject:${userId}`).slice(0, 16);
}

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function arrayLength(value: Prisma.JsonValue): number | null {
  return Array.isArray(value) ? value.length : null;
}

export function integrityIssues(row: HistoryRow): string[] {
  const issues: string[] = [];
  const attempts = row.interactions.map((item) => item.attempt);
  attempts.forEach((attempt, index) => {
    if (attempt !== index + 1) issues.push('INTERACTION_ATTEMPT_GAP');
  });
  if (attempts.length > row.attempts)
    issues.push('MORE_INTERACTIONS_THAN_ATTEMPTS');
  if (row.interactions.some((item) => item.userId !== row.userId))
    issues.push('INTERACTION_OWNER_MISMATCH');
  if (row.status === 'COMPLETED' && !row.recommendation)
    issues.push('COMPLETED_WITHOUT_RECOMMENDATION');
  if (row.status !== 'COMPLETED' && row.recommendation)
    issues.push('RECOMMENDATION_WITHOUT_COMPLETION');
  if (row.recommendation && row.recommendation.userId !== row.userId)
    issues.push('RECOMMENDATION_OWNER_MISMATCH');
  const decision = row.recommendation?.decision;
  if (decision && decision.userId !== row.userId)
    issues.push('DECISION_OWNER_MISMATCH');
  if (decision?.decision === 'ACCEPTED' && !decision.confirmed)
    issues.push('ACCEPTED_WITHOUT_CONFIRMATION');
  if (
    row.recommendation &&
    !row.interactions.some(
      (item) => item.structurallyValid === true && item.semanticallyValid,
    )
  )
    issues.push('RECOMMENDATION_WITHOUT_VALID_INTERACTION');
  return [...new Set(issues)];
}

export function toHistoryRecord(row: HistoryRow, options: ExportOptions) {
  const recommendation = row.recommendation;
  return {
    requestId: row.id,
    subject: subjectOf(row.userId),
    kind: row.kind,
    affectedTaskId: row.affectedTaskId,
    status: row.status,
    errorCode: row.errorCode,
    attempts: row.attempts,
    createdAt: iso(row.createdAt),
    completedAt: iso(row.completedAt),
    horizon: { from: iso(row.horizonFrom), to: iso(row.horizonTo) },
    unavailable: row.unavailable,
    additionalContext: content(row.additionalContext || null, options),
    interactions: row.interactions.map((item) => ({
      id: item.id,
      attempt: item.attempt,
      model: item.model,
      modelVersion: item.modelVersion,
      promptVersion: item.promptVersion,
      validationVersion: item.validationVersion,
      parameters: item.parameters,
      runtime: item.runtime,
      hardware: item.hardware,
      input: content(item.input, options),
      output: content(item.output, options),
      rawOutput: content(item.rawOutput, options),
      structurallyValid: item.structurallyValid,
      semanticallyValid: item.semanticallyValid,
      latencyMs: item.latencyMs,
      promptTokens: item.promptTokens,
      completionTokens: item.completionTokens,
      errorCode: item.errorCode,
      startedAt: iso(item.startedAt),
      finishedAt: iso(item.finishedAt),
    })),
    recommendation: recommendation && {
      id: recommendation.id,
      validationVersion: recommendation.validationVersion,
      createdAt: iso(recommendation.createdAt),
      actionCount: arrayLength(recommendation.validatedActions),
      contextSnapshot: content(recommendation.contextSnapshot, options),
      proposal: content(recommendation.proposal, options),
      validatedActions: content(recommendation.validatedActions, options),
    },
    decision: recommendation?.decision
      ? {
          decision: recommendation.decision.decision,
          confirmed: recommendation.decision.confirmed,
          createdAt: iso(recommendation.decision.createdAt),
        }
      : null,
    integrityIssues: integrityIssues(row),
  };
}

export type HistoryRecord = ReturnType<typeof toHistoryRecord>;

export function summarize(records: HistoryRecord[]) {
  return {
    requests: records.length,
    interactions: records.reduce(
      (sum, item) => sum + item.interactions.length,
      0,
    ),
    recommendations: records.filter((item) => item.recommendation).length,
    decisions: records.filter((item) => item.decision).length,
    recordsWithIntegrityIssues: records.filter(
      (item) => item.integrityIssues.length,
    ).length,
  };
}
