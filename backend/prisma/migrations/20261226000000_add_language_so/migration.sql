-- AlterEnum
-- Idempotent so it is safe whether Somali support was already added elsewhere.
ALTER TYPE "Language" ADD VALUE IF NOT EXISTS 'SO';
