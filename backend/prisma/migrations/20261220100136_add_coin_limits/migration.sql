-- AlterTable
ALTER TABLE "coin_rules" ADD COLUMN     "max_coins_per_transaction" INTEGER,
ADD COLUMN     "max_wallet_balance" INTEGER,
ADD COLUMN     "min_purchase_etb" DECIMAL(12,2);
