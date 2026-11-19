-- Schema selected by the migration datasource.
-- DEC-049: additive, nullable column; existing rows keep NULL ("not recorded").
BEGIN;
ALTER TABLE "LlmInteraction" ADD COLUMN "rawOutput" TEXT;
COMMIT;
