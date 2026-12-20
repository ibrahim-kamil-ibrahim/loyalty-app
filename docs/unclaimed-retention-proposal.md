# Unclaimed Account Retention Proposal (24 Months)

> **Status:** Proposal & dry-run audit only. No automatic deletion is enabled.

## Context

When staff award coins by phone to a customer who has not installed the app, an
**unclaimed** `CLIENT` account is created (`claimed_at IS NULL`,
`password_hash IS NULL`, `full_name IS NULL`).

Two risks arise if an unclaimed account sits idle for a long time:

1. **SIM recycling:** Mobile carriers in Ethiopia reassign inactive prepaid
   SIM numbers. After ~12–24 months of inactivity, a recycled phone number could
   belong to a different person.
2. **Stale PII & liability:** Retaining phone numbers indefinitely without
   consent/claim increases data-retention footprint.

## Proposed Policy (Manual / Scheduled Dry-Run First)

1. **Eligibility:**
   - `role = 'CLIENT'`
   - `claimed_at IS NULL`
   - `status = 'ACTIVE'`
   - `created_at < NOW() - INTERVAL '24 months'`
   - No `transactions` in the last 24 months.
2. **Action (when approved for execution):**
   - **Never delete ledger rows** (`transactions` is append-only).
   - **Anonymize the user row** using the same tombstone pattern as
     `POST /me/delete` (`phone = 'deleted:' || id`, `status = 'DELETED'`,
     `deleted_at = now()`, `full_name = NULL`, `email = NULL`, `bio = NULL`,
     `avatar_url = NULL`), and write an `audit_logs` entry
     (`action = 'retention.unclaimed_anonymized'`).
   - Optionally notify via SMS 30 days prior (only if `!sms_opt_out`).
3. **Dry-run inspection:**
   Run `node scripts/prune-unclaimed-dry-run.mjs` against a read replica or
   backup snapshot to inspect candidate counts and total coin balances before
   deciding whether to execute.
