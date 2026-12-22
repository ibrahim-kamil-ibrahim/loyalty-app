-- AlterTable
ALTER TABLE "businesses"
ADD COLUMN "customer_id_prefix" VARCHAR(2),
ADD COLUMN "next_customer_seq" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "coin_wallets"
ADD COLUMN "customer_code" VARCHAR(16);

-- CreateIndex
CREATE UNIQUE INDEX "coin_wallets_business_id_customer_code_key" ON "coin_wallets"("business_id", "customer_code");

-- CreateIndex
CREATE INDEX "coin_wallets_customer_code_idx" ON "coin_wallets"("customer_code");
