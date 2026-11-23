-- Schema selected by the migration datasource.
-- DEC-063: planning requests reuse the recommendation pipeline (outbox, queue, worker, interactions,
-- decision). A PLAN request has no affected task; a REORGANIZE request keeps requiring one.
-- Existing rows become REORGANIZE and keep their task.
BEGIN;
-- CreateEnum
CREATE TYPE "RecommendationKind" AS ENUM ('REORGANIZE', 'PLAN');

-- AlterTable
ALTER TABLE "RecommendationRequest" ADD COLUMN "kind" "RecommendationKind" NOT NULL DEFAULT 'REORGANIZE',
ALTER COLUMN "affectedTaskId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "RecommendationRequest_userId_kind_createdAt_idx" ON "RecommendationRequest"("userId", "kind", "createdAt");

ALTER TABLE "RecommendationRequest" ADD CONSTRAINT "RecommendationRequest_kind_task" CHECK (
  ("kind" = 'REORGANIZE') = ("affectedTaskId" IS NOT NULL) AND
  ("kind" = 'REORGANIZE' OR "horizonTo" <= "horizonFrom" + interval '168 hours')
);
-- Items of a PLAN the user confirmed; empty for reorganizations and rejections.
ALTER TABLE "RecommendationDecision" ADD COLUMN "selectedItems" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[];
ALTER TABLE "RecommendationDecision" ADD CONSTRAINT "RecommendationDecision_selected_items" CHECK (
  cardinality("selectedItems") <= 10 AND ("decision" = 'ACCEPTED' OR cardinality("selectedItems") = 0)
);
COMMIT;
