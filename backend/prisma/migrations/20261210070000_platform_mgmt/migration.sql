-- AlterTable
ALTER TABLE "fraud_flags" ADD COLUMN     "resolution" TEXT,
ADD COLUMN     "resolved_at" TIMESTAMP(3),
ADD COLUMN     "resolved_by" UUID;

-- CreateIndex
CREATE INDEX "fraud_flags_resolved_at_idx" ON "fraud_flags"("resolved_at");
