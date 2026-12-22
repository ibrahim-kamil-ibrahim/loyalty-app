-- Add dedicated prepaid rule columns (etb_per_coin, bonus_multiplier) to physical_cards
ALTER TABLE "physical_cards"
  ADD COLUMN "etb_per_coin" DECIMAL(12, 2) NOT NULL DEFAULT 100.00,
  ADD COLUMN "bonus_multiplier" DECIMAL(4, 2) NOT NULL DEFAULT 1.00;
