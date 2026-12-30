-- Separate reward processing state from payment verification status.
-- Existing enum values are converted without losing existing rows:
--   NOT_AWARDED -> NOT_PROCESSED
--   AWARDED     -> REWARDED
--   FAILED      -> REWARD_FAILED
--   REVERSED    -> REVERSED
CREATE TYPE "PaymentRewardStatus_new" AS ENUM (
  'NOT_PROCESSED',
  'PROCESSING',
  'REWARDED',
  'NO_REWARD',
  'REWARD_FAILED',
  'REVERSED'
);

ALTER TABLE "payment_transactions"
  ALTER COLUMN "reward_status" DROP DEFAULT;

ALTER TABLE "payment_transactions"
  ALTER COLUMN "reward_status" TYPE "PaymentRewardStatus_new"
  USING (
    CASE "reward_status"::text
      WHEN 'NOT_AWARDED' THEN 'NOT_PROCESSED'
      WHEN 'AWARDED' THEN 'REWARDED'
      WHEN 'FAILED' THEN 'REWARD_FAILED'
      WHEN 'REVERSED' THEN 'REVERSED'
      ELSE 'NOT_PROCESSED'
    END
  )::"PaymentRewardStatus_new";

ALTER TABLE "payment_transactions"
  ALTER COLUMN "reward_status" SET DEFAULT 'NOT_PROCESSED';

DROP TYPE "PaymentRewardStatus";
ALTER TYPE "PaymentRewardStatus_new" RENAME TO "PaymentRewardStatus";

ALTER TABLE "payment_transactions"
  ADD COLUMN "reward_reason" VARCHAR(300);
