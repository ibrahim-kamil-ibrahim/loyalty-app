-- Learned payer-name matching: masked payer account digits for alias checks.

ALTER TABLE "payment_transactions"
  ADD COLUMN "payer_account_masked" VARCHAR(32);

ALTER TABLE "payment_payer_aliases"
  ADD COLUMN "payer_account_masked" VARCHAR(32);
