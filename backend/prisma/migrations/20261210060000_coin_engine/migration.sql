-- CreateEnum
CREATE TYPE "FraudFlagType" AS ENUM ('EARN_VELOCITY', 'HIGH_EARN_AMOUNT');

-- AlterTable
ALTER TABLE "redemptions" ADD COLUMN     "idempotency_key" VARCHAR(80),
ADD COLUMN     "price_coins" INTEGER NOT NULL;

-- AlterTable
ALTER TABLE "transactions" ADD COLUMN     "idempotency_key" VARCHAR(80);

-- CreateTable
CREATE TABLE "fraud_flags" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "staff_id" UUID,
    "transaction_id" UUID,
    "type" "FraudFlagType" NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fraud_flags_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fraud_flags_business_id_type_created_at_idx" ON "fraud_flags"("business_id", "type", "created_at");

-- CreateIndex
CREATE INDEX "fraud_flags_customer_id_created_at_idx" ON "fraud_flags"("customer_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "redemptions_business_id_idempotency_key_key" ON "redemptions"("business_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_business_id_idempotency_key_key" ON "transactions"("business_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "fraud_flags" ADD CONSTRAINT "fraud_flags_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fraud_flags" ADD CONSTRAINT "fraud_flags_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fraud_flags" ADD CONSTRAINT "fraud_flags_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
