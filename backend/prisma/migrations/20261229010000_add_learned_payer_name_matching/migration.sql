-- WAFA Smart Payment Rewards: learned payer-name matching and reward reversal.

ALTER TYPE "PaymentStatus" ADD VALUE 'REVERSED';
ALTER TYPE "PaymentMatchStatus" ADD VALUE 'LEARNED_NAME';
ALTER TYPE "PaymentRewardStatus" ADD VALUE 'REVERSED';

CREATE TYPE "PaymentPayerAliasStatus" AS ENUM ('ACTIVE', 'AMBIGUOUS');

ALTER TABLE "payment_transactions" ADD COLUMN "sms_fingerprint" VARCHAR(64);

CREATE UNIQUE INDEX "payment_transactions_business_provider_fingerprint_key"
  ON "payment_transactions"("business_id", "provider_id", "sms_fingerprint");

CREATE TABLE "payment_settings" (
  "business_id" UUID NOT NULL,
  "max_name_match_amount_etb" DECIMAL(12,2) NOT NULL DEFAULT 1000.00,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "payment_settings_pkey" PRIMARY KEY ("business_id")
);

ALTER TABLE "payment_settings"
  ADD CONSTRAINT "payment_settings_business_id_fkey"
  FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "payment_payer_aliases" (
  "id" UUID NOT NULL,
  "business_id" UUID NOT NULL,
  "provider_id" VARCHAR(40) NOT NULL,
  "normalized_name" VARCHAR(160) NOT NULL,
  "display_name" VARCHAR(160) NOT NULL,
  "customer_id" UUID,
  "status" "PaymentPayerAliasStatus" NOT NULL DEFAULT 'ACTIVE',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "payment_payer_aliases_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "payment_payer_aliases_business_provider_name_key"
  ON "payment_payer_aliases"("business_id", "provider_id", "normalized_name");
CREATE INDEX "payment_payer_aliases_business_provider_status_idx"
  ON "payment_payer_aliases"("business_id", "provider_id", "status");
CREATE INDEX "payment_payer_aliases_customer_id_idx"
  ON "payment_payer_aliases"("customer_id");

ALTER TABLE "payment_payer_aliases"
  ADD CONSTRAINT "payment_payer_aliases_business_id_fkey"
  FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payment_payer_aliases"
  ADD CONSTRAINT "payment_payer_aliases_customer_id_fkey"
  FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
