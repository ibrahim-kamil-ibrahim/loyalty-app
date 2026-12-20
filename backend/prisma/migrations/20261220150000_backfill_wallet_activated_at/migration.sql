-- Backfill: any wallet created between Phase 1 (schema) and Phase 2 (enforcement)
-- is treated as already redeem-active so existing customers are never locked.
-- New wallets created after this migration start NULL (not yet activated).
UPDATE "coin_wallets" SET "activated_at" = now() WHERE "activated_at" IS NULL;
