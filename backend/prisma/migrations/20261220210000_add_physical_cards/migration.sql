-- CreateEnum
CREATE TYPE "PhysicalCardStatus" AS ENUM ('GENERATED', 'ACTIVE', 'DISABLED');

-- CreateTable
CREATE TABLE "physical_cards" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "card_code" VARCHAR(32) NOT NULL,
    "qr_token" VARCHAR(64) NOT NULL,
    "design_template" VARCHAR(40) NOT NULL DEFAULT 'navy-gold',
    "status" "PhysicalCardStatus" NOT NULL DEFAULT 'GENERATED',
    "customer_id" UUID,
    "assigned_at" TIMESTAMP(3),
    "assigned_by_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "physical_cards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "physical_cards_card_code_key" ON "physical_cards"("card_code");

-- CreateIndex
CREATE UNIQUE INDEX "physical_cards_qr_token_key" ON "physical_cards"("qr_token");

-- CreateIndex
CREATE INDEX "physical_cards_business_id_status_created_at_idx" ON "physical_cards"("business_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "physical_cards_customer_id_idx" ON "physical_cards"("customer_id");

-- AddForeignKey
ALTER TABLE "physical_cards" ADD CONSTRAINT "physical_cards_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "physical_cards" ADD CONSTRAINT "physical_cards_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
