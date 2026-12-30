-- Safe, auditable repair for verified payments falsely marked payment FAILED
-- because their calculated coin reward was zero (AMOUNT_TOO_SMALL).
--
-- Scope is deliberately narrow:
--   * verification_status = VERIFIED
--   * payment status = FAILED (the old incorrect reward-failure downgrade)
--   * reward_status = REWARD_FAILED (mapped from old FAILED by migration)
--   * failure_reason = AMOUNT_TOO_SMALL
--   * coins_awarded = 0 and no ledger transaction_id
-- All other failed payments are untouched.
--
-- Run only after migration 20261230190000_separate_payment_reward_status.
-- The transaction preserves the original row, writes one immutable audit_log
-- per repaired payment, and sets:
--   status = VERIFIED, reward_status = NO_REWARD,
--   reward_reason = AMOUNT_TOO_SMALL, failure_reason = NULL.
--
-- Usage:
--   psql -v ON_ERROR_STOP=1 -f scripts/repair-verified-no-reward.sql

BEGIN;

LOCK TABLE payment_transactions IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMP TABLE repair_verified_no_reward_targets ON COMMIT DROP AS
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
  AND failure_reason = 'AMOUNT_TOO_SMALL'
  AND coins_awarded = 0
  AND transaction_id IS NULL;

INSERT INTO audit_logs (id, actor_id, action, entity, entity_id, metadata)
SELECT
  gen_random_uuid(),
  NULL,
  'payment.repaired_verified_no_reward',
  'payment',
  t.id,
  jsonb_build_object(
    'repair', 'AMOUNT_TOO_SMALL_FALSE_PAYMENT_FAILURE',
    'businessId', t.business_id,
    'providerId', t.provider_id,
    'transactionRef', t.transaction_ref,
    'amountEtb', t.amount_etb::text,
    'previousStatus', t.previous_status,
    'previousRewardStatus', t.previous_reward_status,
    'previousFailureReason', t.previous_failure_reason,
    'previousCoinsAwarded', t.previous_coins_awarded,
    'newStatus', 'VERIFIED',
    'newRewardStatus', 'NO_REWARD',
    'newRewardReason', 'AMOUNT_TOO_SMALL'
  )
FROM repair_verified_no_reward_targets t;

UPDATE payment_transactions p
SET
  status = 'VERIFIED',
  reward_status = 'NO_REWARD',
  reward_reason = 'AMOUNT_TOO_SMALL',
  failure_reason = NULL,
  processed_at = COALESCE(p.processed_at, NOW()),
  updated_at = NOW()
FROM repair_verified_no_reward_targets t
WHERE p.id = t.id;

-- Must be zero after the update; any remaining row indicates a failed repair.
SELECT count(*) AS remaining_false_failed_amount_too_small
FROM payment_transactions
WHERE verification_status = 'VERIFIED'
  AND status = 'FAILED'
  AND reward_status = 'REWARD_FAILED'
  AND failure_reason = 'AMOUNT_TOO_SMALL'
  AND coins_awarded = 0
  AND transaction_id IS NULL;

COMMIT;
