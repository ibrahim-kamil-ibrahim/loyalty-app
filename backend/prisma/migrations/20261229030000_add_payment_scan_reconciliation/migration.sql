-- WAFA Scan Payment reconciliation (additive only).

CREATE TYPE "PaymentSource" AS ENUM ('SMS', 'SCAN', 'MANUAL');

ALTER TABLE "payment_transactions"
  ADD COLUMN "source" "PaymentSource" NOT NULL DEFAULT 'SMS',
  ADD COLUMN "scanned_by_user_id" UUID,
  ADD COLUMN "scanned_at" TIMESTAMP(3),
  ADD COLUMN "receiver_name" VARCHAR(160),
  ADD COLUMN "receiver_account_masked" VARCHAR(80),
  ADD COLUMN "sms_matched_at" TIMESTAMP(3);

CREATE INDEX "payment_transactions_scanned_by_user_id_idx"
  ON "payment_transactions"("scanned_by_user_id");
CREATE INDEX "payment_transactions_business_id_source_scanned_at_idx"
  ON "payment_transactions"("business_id", "source", "scanned_at");

ALTER TABLE "payment_transactions"
  ADD CONSTRAINT "payment_transactions_scanned_by_user_id_fkey"
  FOREIGN KEY ("scanned_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "transactions"
  ADD COLUMN "linked_payment_id" UUID;

CREATE INDEX "transactions_linked_payment_id_idx"
  ON "transactions"("linked_payment_id");

ALTER TABLE "transactions"
  ADD CONSTRAINT "transactions_linked_payment_id_fkey"
  FOREIGN KEY ("linked_payment_id") REFERENCES "payment_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "payment_receiving_accounts" (
  "id" UUID NOT NULL,
  "business_id" UUID NOT NULL,
  "provider_id" VARCHAR(40) NOT NULL,
  "receiver_name" VARCHAR(160) NOT NULL,
  "account_normalized" VARCHAR(160) NOT NULL,
  "account_last4" VARCHAR(4) NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "payment_receiving_accounts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "payment_receiving_accounts_business_id_provider_id_active_idx"
  ON "payment_receiving_accounts"("business_id", "provider_id", "active");

ALTER TABLE "payment_receiving_accounts"
  ADD CONSTRAINT "payment_receiving_accounts_business_id_fkey"
  FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Conflict-safe partial unique constraint for non-duplicate references.
-- Existing conflicting rows are not modified by this migration.
CREATE UNIQUE INDEX "payment_transactions_business_provider_reference_key"
  ON "payment_transactions"("business_id", "provider_id", "transaction_ref")
  WHERE "transaction_ref" IS NOT NULL AND "status" <> 'DUPLICATE';
