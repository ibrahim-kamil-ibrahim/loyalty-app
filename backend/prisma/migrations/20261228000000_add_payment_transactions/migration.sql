-- WAFA Smart Payment Rewards: business-scoped incoming payment records.

CREATE TYPE "PaymentStatus" AS ENUM (
  'PENDING',
  'PENDING_CUSTOMER_MATCH',
  'VERIFIED',
  'REWARDED',
  'FAILED',
  'DUPLICATE',
  'IGNORED'
);

CREATE TYPE "PaymentVerificationStatus" AS ENUM ('UNVERIFIED', 'VERIFIED', 'REJECTED');
CREATE TYPE "PaymentMatchStatus" AS ENUM ('UNMATCHED', 'MATCHED', 'MANUAL');
CREATE TYPE "PaymentRewardStatus" AS ENUM ('NOT_AWARDED', 'AWARDED', 'FAILED');

CREATE TABLE "payment_transactions" (
  "id" UUID NOT NULL,
  "business_id" UUID NOT NULL,
  "provider_id" VARCHAR(40) NOT NULL,
  "provider_name" VARCHAR(80) NOT NULL,
  "sender_id" VARCHAR(80) NOT NULL,
  "transaction_ref" VARCHAR(60),
  "amount_etb" DECIMAL(12,2) NOT NULL,
  "transaction_at" TIMESTAMP(3) NOT NULL,
  "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "customer_phone" VARCHAR(32),
  "customer_name" VARCHAR(160),
  "merchant_info" VARCHAR(200),
  "raw_sms" TEXT,
  "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
  "verification_status" "PaymentVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
  "match_status" "PaymentMatchStatus" NOT NULL DEFAULT 'UNMATCHED',
  "reward_status" "PaymentRewardStatus" NOT NULL DEFAULT 'NOT_AWARDED',
  "customer_id" UUID,
  "created_by_id" UUID,
  "transaction_id" UUID,
  "coins_awarded" INTEGER NOT NULL DEFAULT 0,
  "duplicate_of_id" UUID,
  "failure_reason" VARCHAR(300),
  "resolution_note" VARCHAR(300),
  "idempotency_key" VARCHAR(140) NOT NULL,
  "metadata" JSONB NOT NULL DEFAULT '{}',
  "processed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "payment_transactions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "payment_transactions_business_id_idempotency_key_key"
  ON "payment_transactions"("business_id", "idempotency_key");
CREATE INDEX "payment_transactions_business_id_status_created_at_idx"
  ON "payment_transactions"("business_id", "status", "created_at");
CREATE INDEX "payment_transactions_business_id_provider_id_transaction_r_idx"
  ON "payment_transactions"("business_id", "provider_id", "transaction_ref");
CREATE INDEX "payment_transactions_business_id_customer_id_idx"
  ON "payment_transactions"("business_id", "customer_id");
CREATE INDEX "payment_transactions_business_id_received_at_idx"
  ON "payment_transactions"("business_id", "received_at");

ALTER TABLE "payment_transactions"
  ADD CONSTRAINT "payment_transactions_business_id_fkey"
  FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payment_transactions"
  ADD CONSTRAINT "payment_transactions_customer_id_fkey"
  FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payment_transactions"
  ADD CONSTRAINT "payment_transactions_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
