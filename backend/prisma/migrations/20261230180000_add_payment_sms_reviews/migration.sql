-- Unknown / ambiguous inbound payment SMS review queue (additive only).
CREATE TABLE "payment_sms_reviews" (
  "id" UUID NOT NULL,
  "business_id" UUID NOT NULL,
  "provider_id" VARCHAR(40),
  "sender_id" VARCHAR(80) NOT NULL,
  "raw_sms" TEXT NOT NULL,
  "sms_hash" VARCHAR(64) NOT NULL,
  "received_at" TIMESTAMP(3) NOT NULL,
  "classification" VARCHAR(30) NOT NULL DEFAULT 'UNKNOWN',
  "reason" VARCHAR(120),
  "matched_template" VARCHAR(80),
  "parser_confidence" DOUBLE PRECISION,
  "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  "resolution_note" VARCHAR(300),
  "reviewed_by_id" UUID,
  "created_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "payment_sms_reviews_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "payment_sms_reviews_business_sms_hash_key"
  ON "payment_sms_reviews"("business_id", "sms_hash");
CREATE INDEX "payment_sms_reviews_business_status_received_idx"
  ON "payment_sms_reviews"("business_id", "status", "received_at");

ALTER TABLE "payment_sms_reviews"
  ADD CONSTRAINT "payment_sms_reviews_business_id_fkey"
  FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payment_sms_reviews"
  ADD CONSTRAINT "payment_sms_reviews_reviewed_by_id_fkey"
  FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payment_sms_reviews"
  ADD CONSTRAINT "payment_sms_reviews_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
