-- Schema selected by the migration datasource.
BEGIN;
-- CreateEnum
CREATE TYPE "RecommendationRequestStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "RecommendationDecisionType" AS ENUM ('ACCEPTED', 'REJECTED');

-- CreateTable
CREATE TABLE "RecommendationRequest" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "affectedTaskId" UUID NOT NULL,
    "status" "RecommendationRequestStatus" NOT NULL DEFAULT 'PENDING',
    "horizonFrom" TIMESTAMPTZ(3) NOT NULL,
    "horizonTo" TIMESTAMPTZ(3) NOT NULL,
    "unavailable" JSONB NOT NULL DEFAULT '[]',
    "additionalContext" VARCHAR(2000) NOT NULL DEFAULT '',
    "idempotencyKey" VARCHAR(128) NOT NULL,
    "inputHash" CHAR(64) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "processingToken" UUID,
    "processingLeaseUntil" TIMESTAMPTZ(3),
    "errorCode" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "RecommendationRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecommendationOutbox" (
    "requestId" UUID NOT NULL,
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimToken" UUID,
    "leaseUntil" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "publishedAt" TIMESTAMPTZ(3),
    "errorCode" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecommendationOutbox_pkey" PRIMARY KEY ("requestId")
);

-- CreateTable
CREATE TABLE "Recommendation" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "contextSnapshot" JSONB NOT NULL,
    "proposal" JSONB NOT NULL,
    "validatedActions" JSONB NOT NULL,
    "validationVersion" VARCHAR(100) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Recommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecommendationDecision" (
    "recommendationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "decision" "RecommendationDecisionType" NOT NULL,
    "confirmed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecommendationDecision_pkey" PRIMARY KEY ("recommendationId")
);

-- CreateTable
CREATE TABLE "LlmInteraction" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "attempt" INTEGER NOT NULL,
    "model" VARCHAR(200) NOT NULL,
    "modelVersion" JSONB,
    "promptVersion" VARCHAR(100) NOT NULL,
    "validationVersion" VARCHAR(100) NOT NULL,
    "parameters" JSONB NOT NULL,
    "runtime" VARCHAR(100) NOT NULL,
    "hardware" JSONB,
    "input" JSONB NOT NULL,
    "output" JSONB,
    "structurallyValid" BOOLEAN,
    "semanticallyValid" BOOLEAN,
    "latencyMs" INTEGER,
    "promptTokens" INTEGER,
    "completionTokens" INTEGER,
    "errorCode" VARCHAR(100),
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "LlmInteraction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RecommendationRequest_userId_createdAt_id_idx" ON "RecommendationRequest"("userId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "RecommendationRequest_affectedTaskId_userId_idx" ON "RecommendationRequest"("affectedTaskId", "userId");

-- CreateIndex
CREATE INDEX "RecommendationRequest_status_processingLeaseUntil_idx" ON "RecommendationRequest"("status", "processingLeaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "RecommendationRequest_id_userId_key" ON "RecommendationRequest"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "RecommendationRequest_userId_idempotencyKey_key" ON "RecommendationRequest"("userId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "RecommendationOutbox_publishedAt_availableAt_leaseUntil_idx" ON "RecommendationOutbox"("publishedAt", "availableAt", "leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "Recommendation_requestId_key" ON "Recommendation"("requestId");

-- CreateIndex
CREATE INDEX "Recommendation_userId_createdAt_id_idx" ON "Recommendation"("userId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Recommendation_id_userId_key" ON "Recommendation"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "Recommendation_requestId_userId_key" ON "Recommendation"("requestId", "userId");

-- CreateIndex
CREATE INDEX "RecommendationDecision_userId_createdAt_idx" ON "RecommendationDecision"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "RecommendationDecision_recommendationId_userId_key" ON "RecommendationDecision"("recommendationId", "userId");

-- CreateIndex
CREATE INDEX "LlmInteraction_requestId_userId_idx" ON "LlmInteraction"("requestId", "userId");

-- CreateIndex
CREATE INDEX "LlmInteraction_userId_startedAt_id_idx" ON "LlmInteraction"("userId", "startedAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "LlmInteraction_requestId_attempt_key" ON "LlmInteraction"("requestId", "attempt");

-- CreateIndex
CREATE UNIQUE INDEX "Task_id_userId_key" ON "Task"("id", "userId");

-- AddForeignKey
ALTER TABLE "RecommendationRequest" ADD CONSTRAINT "RecommendationRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RecommendationRequest" ADD CONSTRAINT "RecommendationRequest_affectedTaskId_userId_fkey" FOREIGN KEY ("affectedTaskId", "userId") REFERENCES "Task"("id", "userId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RecommendationOutbox" ADD CONSTRAINT "RecommendationOutbox_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "RecommendationRequest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_requestId_userId_fkey" FOREIGN KEY ("requestId", "userId") REFERENCES "RecommendationRequest"("id", "userId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RecommendationDecision" ADD CONSTRAINT "RecommendationDecision_recommendationId_userId_fkey" FOREIGN KEY ("recommendationId", "userId") REFERENCES "Recommendation"("id", "userId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LlmInteraction" ADD CONSTRAINT "LlmInteraction_requestId_userId_fkey" FOREIGN KEY ("requestId", "userId") REFERENCES "RecommendationRequest"("id", "userId") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "RecommendationRequest" ADD CONSTRAINT "RecommendationRequest_valid_input" CHECK (
  "horizonTo" > "horizonFrom" AND "horizonTo" <= "horizonFrom" + interval '336 hours' AND
  length(btrim("idempotencyKey")) > 0 AND "inputHash" ~ '^[a-f0-9]{64}$' AND
  jsonb_typeof("unavailable") = 'array' AND "attempts" >= 0
);
ALTER TABLE "RecommendationRequest" ADD CONSTRAINT "RecommendationRequest_valid_processing" CHECK (
  ("processingToken" IS NULL) = ("processingLeaseUntil" IS NULL) AND
  ("status" = 'PROCESSING') = ("processingToken" IS NOT NULL) AND
  ("status" IN ('COMPLETED', 'FAILED')) = ("completedAt" IS NOT NULL)
);
ALTER TABLE "RecommendationOutbox" ADD CONSTRAINT "RecommendationOutbox_valid_claim" CHECK (
  "attempts" >= 0 AND ("claimToken" IS NULL) = ("leaseUntil" IS NULL) AND
  ("publishedAt" IS NULL OR "claimToken" IS NULL)
);
ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_valid_shape" CHECK (
  jsonb_typeof("contextSnapshot") = 'object' AND jsonb_typeof("proposal") = 'object' AND
  CASE WHEN jsonb_typeof("validatedActions") = 'array' THEN jsonb_array_length("validatedActions") <= 10 ELSE false END AND
  length(btrim("validationVersion")) > 0
);
ALTER TABLE "RecommendationDecision" ADD CONSTRAINT "RecommendationDecision_confirmation" CHECK (
  ("decision" = 'ACCEPTED' AND "confirmed") OR ("decision" = 'REJECTED' AND NOT "confirmed")
);
ALTER TABLE "LlmInteraction" ADD CONSTRAINT "LlmInteraction_valid_fields" CHECK (
  "attempt" > 0 AND length(btrim("model")) > 0 AND length(btrim("promptVersion")) > 0 AND
  length(btrim("validationVersion")) > 0 AND length(btrim("runtime")) > 0 AND
  jsonb_typeof("parameters") = 'object' AND jsonb_typeof("input") = 'object' AND
  ("modelVersion" IS NULL OR jsonb_typeof("modelVersion") = 'object') AND
  ("hardware" IS NULL OR jsonb_typeof("hardware") = 'object') AND
  ("latencyMs" IS NULL OR "latencyMs" >= 0) AND
  ("promptTokens" IS NULL OR "promptTokens" >= 0) AND
  ("completionTokens" IS NULL OR "completionTokens" >= 0) AND
  ("finishedAt" IS NULL OR "finishedAt" >= "startedAt") AND
  ("semanticallyValid" IS DISTINCT FROM true OR "structurallyValid" IS true)
);
COMMIT;
