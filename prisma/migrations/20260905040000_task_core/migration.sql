-- Schema is selected by the migration datasource (DATABASE_SCHEMA).
BEGIN;

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TaskPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "ScheduleFlexibility" AS ENUM ('FLEXIBLE', 'FIXED');

-- CreateEnum
CREATE TYPE "PreferenceType" AS ENUM ('PREFERRED_WINDOW', 'AVOID_WINDOW', 'MINIMUM_GAP', 'PRIORITY_CATEGORY', 'KEEP_ORIGINAL_TIME', 'ADDITIONAL_CONSTRAINT');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "timezone" VARCHAR(100) NOT NULL,
    "apiTokenHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Category" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "nameKey" VARCHAR(160) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Task" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "categoryId" UUID,
    "title" VARCHAR(200) NOT NULL,
    "description" VARCHAR(5000) NOT NULL DEFAULT '',
    "notes" VARCHAR(2000) NOT NULL DEFAULT '',
    "status" "TaskStatus" NOT NULL DEFAULT 'PENDING',
    "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
    "scheduledAt" TIMESTAMPTZ(3),
    "endsAt" TIMESTAMPTZ(3),
    "durationMinutes" INTEGER NOT NULL,
    "deadline" TIMESTAMPTZ(3),
    "flexibility" "ScheduleFlexibility" NOT NULL DEFAULT 'FLEXIBLE',
    "canReschedule" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "deletedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserPreference" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "categoryId" UUID,
    "type" "PreferenceType" NOT NULL,
    "daysOfWeek" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
    "startMinute" INTEGER,
    "endMinute" INTEGER,
    "minimumGapMinutes" INTEGER,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "constraintText" VARCHAR(2000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "UserPreference_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_apiTokenHash_key" ON "User"("apiTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "Category_userId_nameKey_key" ON "Category"("userId", "nameKey");

-- CreateIndex
CREATE UNIQUE INDEX "Category_id_userId_key" ON "Category"("id", "userId");

-- CreateIndex
CREATE INDEX "Task_userId_deletedAt_status_scheduledAt_idx" ON "Task"("userId", "deletedAt", "status", "scheduledAt");

-- CreateIndex
CREATE INDEX "Task_categoryId_userId_idx" ON "Task"("categoryId", "userId");

-- CreateIndex
CREATE INDEX "UserPreference_userId_type_idx" ON "UserPreference"("userId", "type");

-- CreateIndex
CREATE INDEX "UserPreference_categoryId_userId_idx" ON "UserPreference"("categoryId", "userId");

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_categoryId_userId_fkey" FOREIGN KEY ("categoryId", "userId") REFERENCES "Category"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPreference" ADD CONSTRAINT "UserPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPreference" ADD CONSTRAINT "UserPreference_categoryId_userId_fkey" FOREIGN KEY ("categoryId", "userId") REFERENCES "Category"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "User" ADD CONSTRAINT "User_valid_identity" CHECK (
  length(btrim("name")) > 0 AND length(btrim("timezone")) > 0 AND "apiTokenHash" ~ '^[a-f0-9]{64}$'
);
ALTER TABLE "Category" ADD CONSTRAINT "Category_valid_name" CHECK (
  length(btrim("name")) > 0 AND length(btrim("nameKey")) > 0
);
ALTER TABLE "Task" ADD CONSTRAINT "Task_valid_fields" CHECK (
  length(btrim("title")) > 0 AND "durationMinutes" BETWEEN 1 AND 1440 AND "version" > 0
);
ALTER TABLE "Task" ADD CONSTRAINT "Task_valid_interval" CHECK (
  ("scheduledAt" IS NULL AND "endsAt" IS NULL) OR
  ("scheduledAt" IS NOT NULL AND "endsAt" IS NOT NULL AND
   "endsAt" = "scheduledAt" + make_interval(mins => "durationMinutes"))
);
ALTER TABLE "Task" ADD CONSTRAINT "Task_deadline" CHECK (
  "deadline" IS NULL OR "endsAt" IS NULL OR "endsAt" <= "deadline"
);
ALTER TABLE "UserPreference" ADD CONSTRAINT "UserPreference_valid_shape" CHECK (
  "daysOfWeek" <@ ARRAY[0,1,2,3,4,5,6] AND
  (array_ndims("daysOfWeek") IS NULL OR array_ndims("daysOfWeek") = 1) AND
  CASE "type"
    WHEN 'PREFERRED_WINDOW' THEN
      cardinality("daysOfWeek") BETWEEN 1 AND 7 AND
      "startMinute" IS NOT NULL AND "endMinute" IS NOT NULL AND
      "startMinute" >= 0 AND "endMinute" <= 1440 AND "startMinute" < "endMinute" AND
      "minimumGapMinutes" IS NULL AND "constraintText" IS NULL
    WHEN 'AVOID_WINDOW' THEN
      cardinality("daysOfWeek") BETWEEN 1 AND 7 AND
      "startMinute" IS NOT NULL AND "endMinute" IS NOT NULL AND
      "startMinute" >= 0 AND "endMinute" <= 1440 AND "startMinute" < "endMinute" AND
      "minimumGapMinutes" IS NULL AND "constraintText" IS NULL
    WHEN 'MINIMUM_GAP' THEN
      cardinality("daysOfWeek") = 0 AND "startMinute" IS NULL AND "endMinute" IS NULL AND
      "minimumGapMinutes" IS NOT NULL AND "minimumGapMinutes" BETWEEN 0 AND 1440 AND "constraintText" IS NULL
    WHEN 'PRIORITY_CATEGORY' THEN
      "categoryId" IS NOT NULL AND cardinality("daysOfWeek") = 0 AND
      "startMinute" IS NULL AND "endMinute" IS NULL AND "minimumGapMinutes" IS NULL AND "constraintText" IS NULL
    WHEN 'KEEP_ORIGINAL_TIME' THEN
      cardinality("daysOfWeek") = 0 AND "startMinute" IS NULL AND "endMinute" IS NULL AND
      "minimumGapMinutes" IS NULL AND "constraintText" IS NULL
    WHEN 'ADDITIONAL_CONSTRAINT' THEN
      cardinality("daysOfWeek") = 0 AND "startMinute" IS NULL AND "endMinute" IS NULL AND
      "minimumGapMinutes" IS NULL AND "constraintText" IS NOT NULL AND length(btrim("constraintText")) > 0
  END
);

COMMIT;
