-- Optional customer-side EBirr RECEIVED-SMS screenshot evidence.
-- Additive only: existing payment and reward status rows are untouched.
CREATE TYPE "PaymentEvidenceStatus" AS ENUM (
  'NOT_PROVIDED',
  'PENDING',
  'PROCESSING',
  'MATCHED',
  'MISMATCHED',
  'MANUAL_REVIEW',
  'OCR_FAILED'
);

ALTER TABLE "payment_transactions"
  ADD COLUMN "evidence_status" "PaymentEvidenceStatus" NOT NULL DEFAULT 'NOT_PROVIDED';

CREATE TABLE "payment_evidence" (
  "id" UUID NOT NULL,
  "payment_id" UUID NOT NULL,
  "business_id" UUID NOT NULL,
  "uploaded_by_id" UUID,
  "original_image_path" VARCHAR(255) NOT NULL,
  "image_mime_type" VARCHAR(60) NOT NULL,
  "image_size" INTEGER NOT NULL,
  "image_hash" VARCHAR(64) NOT NULL,
  "ocr_extracted_data" JSONB,
  "ocr_confidence" DOUBLE PRECISION,
  "evidence_match_status" "PaymentEvidenceStatus" NOT NULL DEFAULT 'PENDING',
  "mismatch_reasons" JSONB,
  "missing_fields" JSONB,
  "comparison_results" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "payment_evidence_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "payment_evidence_payment_image_hash_key"
  ON "payment_evidence"("payment_id", "image_hash");
CREATE INDEX "payment_evidence_business_status_created_idx"
  ON "payment_evidence"("business_id", "evidence_match_status", "created_at");
CREATE INDEX "payment_evidence_payment_created_idx"
  ON "payment_evidence"("payment_id", "created_at");

ALTER TABLE "payment_evidence"
  ADD CONSTRAINT "payment_evidence_payment_id_fkey"
  FOREIGN KEY ("payment_id") REFERENCES "payment_transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payment_evidence"
  ADD CONSTRAINT "payment_evidence_business_id_fkey"
  FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payment_evidence"
  ADD CONSTRAINT "payment_evidence_uploaded_by_id_fkey"
  FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
