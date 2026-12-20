-- AlterTable
ALTER TABLE "coin_rules" ADD COLUMN     "redeem_activation_coins" INTEGER;

-- AlterTable
ALTER TABLE "coin_wallets" ADD COLUMN     "activated_at" TIMESTAMP(3);

-- Backfill: every wallet that exists today is treated as already redeem-active,
-- so introducing the (Phase 2) activation lock never strands an existing customer.
-- New wallets created after this migration start NULL (not yet activated).
UPDATE "coin_wallets" SET "activated_at" = now() WHERE "activated_at" IS NULL;
