-- CreateTable
CREATE TABLE "opportunities" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "customer_id" UUID,
    "source" TEXT NOT NULL,
    "owner_id" UUID,
    "stage" TEXT NOT NULL DEFAULT 'QUOTED',
    "expected_value" INTEGER,
    "expected_margin" DECIMAL(6,2),
    "lost_reason_code" TEXT,
    "lost_reason_note" TEXT,
    "closed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "opportunities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quotes" (
    "id" UUID NOT NULL,
    "opportunity_id" UUID NOT NULL,
    "origin" TEXT NOT NULL DEFAULT 'internal',
    "priority_quote_id" TEXT,
    "current_version_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "currency" TEXT NOT NULL DEFAULT 'ILS',
    "valid_until" TIMESTAMPTZ,
    "sync_state" TEXT,
    "external_document_id" TEXT,
    "external_version" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "link_verified_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quote_versions" (
    "id" UUID NOT NULL,
    "quote_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'internal',
    "snapshot" JSONB NOT NULL,
    "snapshot_hash" TEXT NOT NULL,
    "cost_confidence" TEXT NOT NULL,
    "created_by" UUID,
    "locked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quote_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quote_lines" (
    "id" UUID NOT NULL,
    "quote_version_id" UUID NOT NULL,
    "item_ref" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "parts_count" INTEGER,
    "sqm" DECIMAL(12,4) NOT NULL,
    "uom" TEXT NOT NULL DEFAULT 'sqm',
    "ral" TEXT,
    "complexity" TEXT NOT NULL,
    "list_price" INTEGER NOT NULL,
    "extras" INTEGER NOT NULL DEFAULT 0,
    "discount" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "net" INTEGER NOT NULL,
    "vat_rate" DECIMAL(4,3) NOT NULL,
    "estimated_cost" INTEGER NOT NULL,
    "cost_confidence" TEXT NOT NULL,

    CONSTRAINT "quote_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approvals" (
    "id" UUID NOT NULL,
    "quote_version_id" UUID NOT NULL,
    "requested_by" UUID NOT NULL,
    "approved_by" UUID,
    "reason" TEXT NOT NULL,
    "decision" TEXT NOT NULL DEFAULT 'pending',
    "note" TEXT,
    "valid_until" TIMESTAMPTZ,
    "timestamp" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ,

    CONSTRAINT "approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_jobs" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "sync_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "opportunities_lead_id_key" ON "opportunities"("lead_id");

-- CreateIndex
CREATE INDEX "opportunities_owner_id_idx" ON "opportunities"("owner_id");

-- CreateIndex
CREATE INDEX "opportunities_stage_idx" ON "opportunities"("stage");

-- CreateIndex
CREATE UNIQUE INDEX "quotes_priority_quote_id_key" ON "quotes"("priority_quote_id");

-- CreateIndex
CREATE UNIQUE INDEX "quotes_idempotency_key_key" ON "quotes"("idempotency_key");

-- CreateIndex
CREATE INDEX "quotes_status_idx" ON "quotes"("status");

-- CreateIndex
CREATE UNIQUE INDEX "quote_versions_quote_id_version_key" ON "quote_versions"("quote_id", "version");

-- CreateIndex
CREATE INDEX "approvals_decision_idx" ON "approvals"("decision");

-- CreateIndex
CREATE UNIQUE INDEX "sync_jobs_idempotency_key_key" ON "sync_jobs"("idempotency_key");

-- AddForeignKey
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_opportunity_id_fkey" FOREIGN KEY ("opportunity_id") REFERENCES "opportunities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_versions" ADD CONSTRAINT "quote_versions_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quotes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_quote_version_id_fkey" FOREIGN KEY ("quote_version_id") REFERENCES "quote_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_quote_version_id_fkey" FOREIGN KEY ("quote_version_id") REFERENCES "quote_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A-06: SYNCED only with a verified link.
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_synced_requires_link" CHECK ("status" <> 'SYNCED' OR "link_verified_at" IS NOT NULL);
-- A-05: LOST needs a reason.
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_lost_requires_reason" CHECK ("stage" <> 'LOST' OR "lost_reason_code" IS NOT NULL);

-- A-03: a locked quote version (and its lines) can never change or be deleted.
CREATE OR REPLACE FUNCTION yc_block_locked_version() RETURNS trigger AS $$
BEGIN
  IF OLD.locked_at IS NOT NULL THEN
    RAISE EXCEPTION 'QUOTE_VERSION_LOCKED' USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER quote_versions_locked BEFORE UPDATE OR DELETE ON "quote_versions" FOR EACH ROW EXECUTE FUNCTION yc_block_locked_version();

CREATE OR REPLACE FUNCTION yc_block_locked_lines() RETURNS trigger AS $$
DECLARE v uuid;
BEGIN
  v := CASE WHEN TG_OP = 'INSERT' THEN NEW.quote_version_id ELSE OLD.quote_version_id END;
  IF EXISTS (SELECT 1 FROM "quote_versions" WHERE id = v AND locked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'QUOTE_VERSION_LOCKED' USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER quote_lines_locked BEFORE INSERT OR UPDATE OR DELETE ON "quote_lines" FOR EACH ROW EXECUTE FUNCTION yc_block_locked_lines();
