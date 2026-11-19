-- Schema selected by the migration datasource.
-- DEC-056: human rubric scores, one row per result, evaluator and rubric version; append-only.
BEGIN;
-- CreateTable
CREATE TABLE "ExperimentEvaluation" (
    "id" UUID NOT NULL,
    "resultId" UUID NOT NULL,
    "evaluator" VARCHAR(100) NOT NULL,
    "rubricVersion" VARCHAR(50) NOT NULL,
    "adequacy" INTEGER NOT NULL,
    "coherence" INTEGER NOT NULL,
    "utility" INTEGER NOT NULL,
    "note" VARCHAR(1000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExperimentEvaluation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ExperimentEvaluation_resultId_evaluator_rubricVersion_key" ON "ExperimentEvaluation"("resultId", "evaluator", "rubricVersion");

-- AddForeignKey
ALTER TABLE "ExperimentEvaluation" ADD CONSTRAINT "ExperimentEvaluation_resultId_fkey" FOREIGN KEY ("resultId") REFERENCES "ExperimentResult"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


ALTER TABLE "ExperimentEvaluation" ADD CONSTRAINT "ExperimentEvaluation_valid_fields" CHECK (
  length(btrim("evaluator")) > 0 AND length(btrim("rubricVersion")) > 0 AND
  "adequacy" BETWEEN 0 AND 2 AND "coherence" BETWEEN 0 AND 2 AND "utility" BETWEEN 0 AND 2
);
CREATE TRIGGER "ExperimentEvaluation_append_only" BEFORE UPDATE OR DELETE ON "ExperimentEvaluation"
  FOR EACH ROW EXECUTE FUNCTION "experiment_rows_are_immutable"();
COMMIT;
