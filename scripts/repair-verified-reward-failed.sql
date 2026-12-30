-- Safe, auditable repair for previously verified payments whose payment status
-- was downgraded to FAILED because reward processing could not run while the
-- business/customer/coin rule was unavailable.
--
-- This preserves the genuine reward failure (REWARD_FAILED) and its reason,
-- and restores only the payment lifecycle status to VERIFIED.
-- It never repairs owner-rejected, duplicate, ignored, reversed, or otherwise
-- unverified payment failures.
--
-- Run only after migration 20261230190000_separate_payment_reward_status.
-- Usage:
--   psql -v ON_ERROR_STOP=1 -f scripts/repair-verified-reward-failed.sql

BEGIN;

LOCK TABLE payment_transactions IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMP TABLE repair_verified_reward_failed_targets ON COMMIT DROP AS
SELECT
  id,
  business_id,
  provider_id,
  transaction_ref,
  amount_etb,
  status AS previous_status,
  reward_status AS previous_reward_status,
  failure_reason AS previous_failure_reason,
  coins_awarded AS previous_coins_awarded
FROM payment_transactions
WHERE verification_status = 'VERIFIED'
  AND status = 'FAILED'
  AND reward_status = 'REWARD_FAILED'
  AND coins_awarded = 0
  AND transaction_id IS NULL
  AND failure_reason IN (
    'BUSINESS_NOT_ACTIVE',
    'CLIENT_NOT_ACTIVE',
    'COIN_RULE_NOT_CONFIGURED',
    'CUSTOMER_NOT_IN_BUSINESS'
  );

INSERT INTO audit_logs (id, actor_id, action, entity, entity_id, metadata)
SELECT
  gen_random_uuid(),
  NULL,
  'payment.repaired_verified_reward_failed',
  'payment',
  t.id,
  jsonb_build_object(
    'repair', 'VERIFIED_PAYMENT_REWARD_FAILURE_DOWNGRADE',
    'businessId', t.business_id,
    'providerId', t.provider_id,
    'transactionRef', t.transaction_ref,
    'amountEtb', t.amount_etb::text,
    'previousStatus', t.previous_status,
    'previousRewardStatus', t.previous_reward_status,
    'previousFailureReason', t.previous_failure_reason,
    'previousCoinsAwarded', t.previous_coins_awarded,
    'newStatus', 'VERIFIED',
    'newRewardStatus', 'REWARD_FAILED',
    'newRewardReason', t.previous_failure_reason
  )
FROM repair_verified_reward_failed_targets t;

UPDATE payment_transactions p
SET
  status = 'VERIFIED',
  reward_reason = t.previous_failure_reason,
  failure_reason = NULL,
  processed_at = COALESCE(p.processed_at, NOW()),
  updated_at = NOW()
FROM repair_verified_reward_failed_targets t
WHERE p.id = t.id;

SELECT count(*) AS remaining_verified_failed_reward_failures
FROM payment_transactions
WHERE verification_status = 'VERIFIED'
  AND status = 'FAILED'
  AND reward_status = 'REWARD_FAILED'
  AND coins_awarded = 0
  AND transaction_id IS NULL
  AND failure_reason IN (
    'BUSINESS_NOT_ACTIVE',
    'CLIENT_NOT_ACTIVE',
    'COIN_RULE_NOT_CONFIGURED',
    'CUSTOMER_NOT_IN_BUSINESS'
  );

COMMIT;
