-- Schema selected by the migration datasource.
-- DEC-060: username/password accounts, hobbies in the profile and expiring sessions. Additive only:
-- existing users keep their individual API token and get NULL username/password.
BEGIN;
-- AlterTable
ALTER TABLE "User" ADD COLUMN "username" VARCHAR(40),
ADD COLUMN "passwordHash" VARCHAR(200),
ADD COLUMN "hobbies" VARCHAR(60)[] NOT NULL DEFAULT ARRAY[]::VARCHAR(60)[];

-- CreateTable
CREATE TABLE "UserSession" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE UNIQUE INDEX "UserSession_tokenHash_key" ON "UserSession"("tokenHash");

-- CreateIndex
CREATE INDEX "UserSession_userId_idx" ON "UserSession"("userId");

-- CreateIndex
CREATE INDEX "UserSession_expiresAt_idx" ON "UserSession"("expiresAt");

-- AddForeignKey
ALTER TABLE "UserSession" ADD CONSTRAINT "UserSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

ALTER TABLE "User" ADD CONSTRAINT "User_account_fields" CHECK (
  ("username" IS NULL) = ("passwordHash" IS NULL) AND
  ("username" IS NULL OR "username" ~ '^[a-z0-9._-]{3,40}$') AND
  cardinality("hobbies") <= 10
);
COMMIT;
