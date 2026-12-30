-- Read-only preview of verified payments falsely marked FAILED only because
-- the calculated coin reward was zero (AMOUNT_TOO_SMALL).
-- Run after migration 20261230190000_separate_payment_reward_status.
SELECT
  id,
  business_id,
  provider_id,
  transaction_ref,
  amount_etb,
  status,
  verification_status,
  match_status,
  reward_status,
  coins_awarded,
  failure_reason,
  transaction_id,
  processed_at,
  created_at
FROM payment_transactions
WHERE verification_status = 'VERIFIED'
  AND status = 'FAILED'
  AND reward_status = 'REWARD_FAILED'
  AND failure_reason = 'AMOUNT_TOO_SMALL'
  AND coins_awarded = 0
  AND transaction_id IS NULL
ORDER BY created_at;
