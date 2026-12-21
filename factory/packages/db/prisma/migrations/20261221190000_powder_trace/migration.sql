-- LOCAL-16: original package opening and location transfers.
ALTER TABLE "powder_lots" ADD COLUMN "opened_at" TIMESTAMPTZ;
ALTER TABLE "powder_lots" ADD COLUMN "opened_by" UUID;
ALTER TABLE "powder_movements" ADD COLUMN "transfer_id" UUID;
CREATE INDEX "powder_movements_transfer_id_idx" ON "powder_movements"("transfer_id");
