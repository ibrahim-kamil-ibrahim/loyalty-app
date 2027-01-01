-- Mandatory FS No (hotel-system Order ID) registry and payment link.
-- Additive only: existing payments/evidence/ledger rows are preserved.
CREATE TABLE "payment_fs_orders" (
  "id" UUID NOT NULL,
  "business_id" UUID NOT NULL,
  "fs_no" VARCHAR(80) NOT NULL,
  "fs_no_normalized" VARCHAR(80) NOT NULL,
  "customer_id" UUID,
  "guest_name" VARCHAR(160),
  "order_info" VARCHAR(300),
  "order_status" VARCHAR(40) NOT NULL DEFAULT 'OPEN',
  "active" BOOLEAN NOT NULL DEFAULT true,
  "external_source" VARCHAR(60) NOT NULL DEFAULT 'MANUAL',
  "external_reference" VARCHAR(160),
  "external_key" VARCHAR(300),
  "metadata" JSONB NOT NULL DEFAULT '{}',
  "created_by_id" UUID,
  "updated_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "payment_fs_orders_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "payment_fs_orders_business_fs_no_key"
  ON "payment_fs_orders"("business_id", "fs_no_normalized");
CREATE UNIQUE INDEX "payment_fs_orders_external_key_key"
  ON "payment_fs_orders"("external_key");
CREATE INDEX "payment_fs_orders_business_active_idx"
  ON "payment_fs_orders"("business_id", "active");
CREATE INDEX "payment_fs_orders_business_customer_idx"
  ON "payment_fs_orders"("business_id", "customer_id");
CREATE INDEX "payment_fs_orders_business_status_idx"
  ON "payment_fs_orders"("business_id", "order_status");

ALTER TABLE "payment_fs_orders"
  ADD CONSTRAINT "payment_fs_orders_business_id_fkey"
  FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payment_fs_orders"
  ADD CONSTRAINT "payment_fs_orders_customer_id_fkey"
  FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payment_fs_orders"
  ADD CONSTRAINT "payment_fs_orders_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payment_fs_orders"
  ADD CONSTRAINT "payment_fs_orders_updated_by_id_fkey"
  FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "payment_transactions"
  ADD COLUMN "fs_order_id" UUID,
  ADD COLUMN "fs_no" VARCHAR(80);

CREATE UNIQUE INDEX "payment_transactions_fs_order_id_key"
  ON "payment_transactions"("fs_order_id");
CREATE INDEX "payment_transactions_business_id_fs_no_idx"
  ON "payment_transactions"("business_id", "fs_no");

ALTER TABLE "payment_transactions"
  ADD CONSTRAINT "payment_transactions_fs_order_id_fkey"
  FOREIGN KEY ("fs_order_id") REFERENCES "payment_fs_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
