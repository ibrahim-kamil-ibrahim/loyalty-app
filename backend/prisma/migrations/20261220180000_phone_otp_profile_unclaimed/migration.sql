-- Additive migration for Phone+OTP signup, optional profile/avatar fields,
-- and unclaimed customer accounts.

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "bio" VARCHAR(160),
  ADD COLUMN IF NOT EXISTS "avatar_url" VARCHAR(500),
  ADD COLUMN IF NOT EXISTS "phone_verified_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "claimed_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "created_by_business_id" UUID,
  ADD COLUMN IF NOT EXISTS "created_by_user_id" UUID,
  ADD COLUMN IF NOT EXISTS "sms_opt_out" BOOLEAN NOT NULL DEFAULT false;

-- Backfill existing active/suspended users as claimed so they are never treated as unclaimed.
UPDATE "users"
SET "claimed_at" = "created_at"
WHERE "claimed_at" IS NULL AND "status" <> 'DELETED';

CREATE INDEX IF NOT EXISTS "users_claimed_at_created_at_idx" ON "users"("claimed_at", "created_at");

ALTER TABLE "otp_codes"
  ADD COLUMN IF NOT EXISTS "purpose" VARCHAR(20) NOT NULL DEFAULT 'LOGIN';

DROP INDEX IF EXISTS "otp_codes_phone_created_at_idx";
CREATE INDEX IF NOT EXISTS "otp_codes_phone_purpose_created_at_idx" ON "otp_codes"("phone", "purpose", "created_at");
