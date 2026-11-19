-- Schema selected by the migration datasource.
-- DEC-055: experimental tables, independent of real users and tasks; rows are append-only.
BEGIN;
-- CreateTable
CREATE TABLE "ExperimentScenario" (
    "id" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "version" INTEGER NOT NULL,
    "category" VARCHAR(50) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "schemaVersion" VARCHAR(100) NOT NULL,
    "fixture" JSONB NOT NULL,
    "expected" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExperimentScenario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExperimentResult" (
    "id" UUID NOT NULL,
    "experimentCode" VARCHAR(20) NOT NULL,
    "scenarioId" UUID NOT NULL,
    "repetition" INTEGER NOT NULL,
    "seed" INTEGER,
    "model" VARCHAR(200) NOT NULL,
    "modelVersion" JSONB,
    "promptVersion" VARCHAR(100) NOT NULL,
    "validationVersion" VARCHAR(100) NOT NULL,
    "parameters" JSONB NOT NULL,
    "runtime" VARCHAR(100) NOT NULL,
    "hardware" JSONB,
    "input" JSONB NOT NULL,
    "rawOutput" TEXT,
    "output" JSONB,
    "validatedActions" JSONB,
    "structurallyValid" BOOLEAN,
    "semanticallyValid" BOOLEAN,
    "errorCode" VARCHAR(100),
    "latencyMs" INTEGER,
    "promptTokens" INTEGER,
    "completionTokens" INTEGER,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "finishedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExperimentResult_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ExperimentScenario_code_version_key" ON "ExperimentScenario"("code", "version");

-- CreateIndex
CREATE INDEX "ExperimentResult_scenarioId_idx" ON "ExperimentResult"("scenarioId");

-- CreateIndex
CREATE INDEX "ExperimentResult_experimentCode_startedAt_id_idx" ON "ExperimentResult"("experimentCode", "startedAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ExperimentResult_experimentCode_scenarioId_repetition_key" ON "ExperimentResult"("experimentCode", "scenarioId", "repetition");

-- AddForeignKey
ALTER TABLE "ExperimentResult" ADD CONSTRAINT "ExperimentResult_scenarioId_fkey" FOREIGN KEY ("scenarioId") REFERENCES "ExperimentScenario"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


ALTER TABLE "ExperimentScenario" ADD CONSTRAINT "ExperimentScenario_valid_fields" CHECK (
  "code" ~ '^[A-Z0-9][A-Z0-9-]{0,49}$' AND "version" > 0 AND
  length(btrim("category")) > 0 AND length(btrim("title")) > 0 AND
  length(btrim("schemaVersion")) > 0 AND
  jsonb_typeof("fixture") = 'object' AND jsonb_typeof("expected") = 'object'
);
ALTER TABLE "ExperimentResult" ADD CONSTRAINT "ExperimentResult_valid_fields" CHECK (
  "experimentCode" ~ '^EXP-[0-9]{3}$' AND "repetition" > 0 AND
  ("seed" IS NULL OR "seed" >= 0) AND
  length(btrim("model")) > 0 AND length(btrim("promptVersion")) > 0 AND
  length(btrim("validationVersion")) > 0 AND length(btrim("runtime")) > 0 AND
  jsonb_typeof("parameters") = 'object' AND jsonb_typeof("input") = 'object' AND
  ("modelVersion" IS NULL OR jsonb_typeof("modelVersion") = 'object') AND
  ("hardware" IS NULL OR jsonb_typeof("hardware") = 'object') AND
  ("validatedActions" IS NULL OR jsonb_typeof("validatedActions") = 'array') AND
  ("latencyMs" IS NULL OR "latencyMs" >= 0) AND
  ("promptTokens" IS NULL OR "promptTokens" >= 0) AND
  ("completionTokens" IS NULL OR "completionTokens" >= 0) AND
  "finishedAt" >= "startedAt" AND
  ("semanticallyValid" IS DISTINCT FROM true OR "structurallyValid" IS true) AND
  (("semanticallyValid" IS true) = ("validatedActions" IS NOT NULL)) AND
  ("semanticallyValid" IS true OR "errorCode" IS NOT NULL)
);

-- Scenarios and results are never rewritten: a changed scenario is a new version and a
-- new run is a new experiment code (PLAN.md, passo 8.5).
CREATE FUNCTION "experiment_rows_are_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
CREATE TRIGGER "ExperimentScenario_append_only" BEFORE UPDATE OR DELETE ON "ExperimentScenario"
  FOR EACH ROW EXECUTE FUNCTION "experiment_rows_are_immutable"();
CREATE TRIGGER "ExperimentResult_append_only" BEFORE UPDATE OR DELETE ON "ExperimentResult"
  FOR EACH ROW EXECUTE FUNCTION "experiment_rows_are_immutable"();
COMMIT;
