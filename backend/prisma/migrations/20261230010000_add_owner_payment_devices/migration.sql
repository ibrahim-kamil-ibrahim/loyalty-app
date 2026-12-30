-- EBirr-only trusted owner device registry for receiver/device evidence.
CREATE TABLE "owner_payment_devices" (
  "id" UUID NOT NULL,
  "business_id" UUID NOT NULL,
  "owner_user_id" UUID NOT NULL,
  "provider_id" VARCHAR(40) NOT NULL DEFAULT 'ebirr',
  "device_id_hash" VARCHAR(64) NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "owner_payment_devices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "owner_payment_devices_business_owner_provider_device_key"
  ON "owner_payment_devices"("business_id", "owner_user_id", "provider_id", "device_id_hash");
CREATE INDEX "owner_payment_devices_business_provider_active_idx"
  ON "owner_payment_devices"("business_id", "provider_id", "active");
ALTER TABLE "owner_payment_devices"
  ADD CONSTRAINT "owner_payment_devices_business_id_fkey"
  FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "owner_payment_devices"
  ADD CONSTRAINT "owner_payment_devices_owner_user_id_fkey"
  FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
