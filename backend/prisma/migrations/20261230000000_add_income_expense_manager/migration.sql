-- WAFA Income/Expense manager (separate from the coin ledger).
-- Additive only: no changes to transactions, coin_wallets, or coin rules.

CREATE TYPE "IncomeExpenseAccountScope" AS ENUM ('PERSONAL', 'BUSINESS');
CREATE TYPE "IncomeExpenseEntryType" AS ENUM ('INCOME', 'EXPENSE');
CREATE TYPE "IncomeExpenseHistoryAction" AS ENUM ('CREATE', 'UPDATE', 'DELETE');

CREATE TABLE "income_expense_accounts" (
  "id" UUID NOT NULL,
  "scope" "IncomeExpenseAccountScope" NOT NULL,
  "owner_user_id" UUID,
  "business_id" UUID,
  "name" VARCHAR(160) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "income_expense_accounts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "income_expense_accounts_scope_check" CHECK (
    ("scope" = 'PERSONAL' AND "owner_user_id" IS NOT NULL AND "business_id" IS NULL)
    OR
    ("scope" = 'BUSINESS' AND "business_id" IS NOT NULL AND "owner_user_id" IS NULL)
  )
);

CREATE UNIQUE INDEX "income_expense_accounts_owner_user_id_key"
  ON "income_expense_accounts"("owner_user_id");
CREATE UNIQUE INDEX "income_expense_accounts_business_id_key"
  ON "income_expense_accounts"("business_id");
CREATE INDEX "income_expense_accounts_owner_user_id_idx"
  ON "income_expense_accounts"("owner_user_id");
CREATE INDEX "income_expense_accounts_business_id_idx"
  ON "income_expense_accounts"("business_id");

ALTER TABLE "income_expense_accounts"
  ADD CONSTRAINT "income_expense_accounts_owner_user_id_fkey"
  FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "income_expense_accounts"
  ADD CONSTRAINT "income_expense_accounts_business_id_fkey"
  FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "income_expense_entries" (
  "id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "type" "IncomeExpenseEntryType" NOT NULL,
  "amount_etb" DECIMAL(12,2) NOT NULL,
  "category" VARCHAR(80) NOT NULL,
  "note" VARCHAR(500),
  "entry_date" DATE NOT NULL,
  "created_by" UUID NOT NULL,
  "updated_by" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "deleted_at" TIMESTAMP(3),
  "deleted_by" UUID,

  CONSTRAINT "income_expense_entries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "income_expense_entries_amount_positive_check" CHECK ("amount_etb" > 0)
);

CREATE INDEX "income_expense_entries_account_id_entry_date_idx"
  ON "income_expense_entries"("account_id", "entry_date");
CREATE INDEX "income_expense_entries_account_id_type_idx"
  ON "income_expense_entries"("account_id", "type");
CREATE INDEX "income_expense_entries_account_id_category_idx"
  ON "income_expense_entries"("account_id", "category");

ALTER TABLE "income_expense_entries"
  ADD CONSTRAINT "income_expense_entries_account_id_fkey"
  FOREIGN KEY ("account_id") REFERENCES "income_expense_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "income_expense_entry_history" (
  "id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "entry_id" UUID NOT NULL,
  "action" "IncomeExpenseHistoryAction" NOT NULL,
  "snapshot" JSONB NOT NULL,
  "changed_by" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "income_expense_entry_history_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "income_expense_entry_history_account_id_created_at_idx"
  ON "income_expense_entry_history"("account_id", "created_at");
CREATE INDEX "income_expense_entry_history_entry_id_created_at_idx"
  ON "income_expense_entry_history"("entry_id", "created_at");

ALTER TABLE "income_expense_entry_history"
  ADD CONSTRAINT "income_expense_entry_history_account_id_fkey"
  FOREIGN KEY ("account_id") REFERENCES "income_expense_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
