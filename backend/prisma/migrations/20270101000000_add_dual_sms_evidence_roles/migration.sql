-- Dual-SMS evidence roles and explicit payment confirmation states.
-- Additive only: existing payment statuses and evidence rows are preserved.
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'PENDING_CONFIRMATION';
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'MANUAL_REVIEW';
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'MISMATCHED';

CREATE TYPE "PaymentEvidenceRole" AS ENUM (
  'CUSTOMER_PAYER_EVIDENCE',
  'OWNER_RECEIVER_EVIDENCE'
);

ALTER TABLE "payment_evidence"
  ADD COLUMN "evidence_role" "PaymentEvidenceRole";

CREATE INDEX "payment_evidence_payment_role_idx"
  ON "payment_evidence"("payment_id", "evidence_role");
