-- CreateIndex
CREATE INDEX "leads_status_created_at_idx" ON "leads"("status", "created_at");

-- CreateIndex
CREATE INDEX "leads_original_owner_id_idx" ON "leads"("original_owner_id");

-- CreateIndex
CREATE INDEX "leads_acting_owner_id_idx" ON "leads"("acting_owner_id");

-- AddForeignKey
ALTER TABLE "sla_timers" ADD CONSTRAINT "sla_timers_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
