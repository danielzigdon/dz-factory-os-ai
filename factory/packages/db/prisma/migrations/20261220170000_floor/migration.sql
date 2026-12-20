-- CreateTable
CREATE TABLE "floor_documents" (
    "id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "external_no" TEXT NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "floor_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "floor_document_versions" (
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "lines" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "floor_document_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "floor_units" (
    "id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "document_id" UUID NOT NULL,
    "source_version" INTEGER NOT NULL,
    "line_no" INTEGER NOT NULL,
    "sku" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "station" TEXT NOT NULL DEFAULT 'RECEIVING',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "owner_id" UUID,
    "parent_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "floor_units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "carrier_assignments" (
    "id" UUID NOT NULL,
    "carrier" TEXT NOT NULL,
    "unit_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ,

    CONSTRAINT "carrier_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "floor_events" (
    "id" UUID NOT NULL,
    "request_id" TEXT NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "actor_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "floor_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "floor_photos" (
    "id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "assignment_id" UUID,
    "actor_id" UUID NOT NULL,
    "bytes" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "floor_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "powder_receipts" (
    "id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "document_no" TEXT NOT NULL,
    "line_no" INTEGER NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "lot" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "expected_ral" TEXT NOT NULL,
    "expected_finish" TEXT NOT NULL,
    "expected_grams" INTEGER NOT NULL,
    "mail_at" TIMESTAMPTZ,
    "delivery_at" TIMESTAMPTZ,
    "physical_at" TIMESTAMPTZ,
    "recorded_at" TIMESTAMPTZ,
    "balance_at" TIMESTAMPTZ,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "observation" JSONB,
    "evidence_ref" TEXT,
    "reviewed_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "powder_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "powder_lots" (
    "id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "lot" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "ral" TEXT NOT NULL,
    "finish" TEXT NOT NULL,
    "available_grams" INTEGER NOT NULL DEFAULT 0,
    "reserved_grams" INTEGER NOT NULL DEFAULT 0,
    "held_grams" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "powder_lots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "powder_movements" (
    "id" UUID NOT NULL,
    "request_id" TEXT NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "lot_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "grams" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "receipt_id" UUID,
    "unit_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "powder_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "powder_adjustments" (
    "id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "requested_by" UUID NOT NULL,
    "approved_by" UUID,
    "expected_grams" INTEGER NOT NULL,
    "counted_grams" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "powder_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "powder_allocations" (
    "id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "reserved_grams" INTEGER NOT NULL DEFAULT 0,
    "issued_grams" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "powder_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_runs" (
    "id" UUID NOT NULL,
    "cache_key" TEXT NOT NULL,
    "actor_id" UUID NOT NULL,
    "intent" TEXT NOT NULL,
    "source_hash" TEXT NOT NULL,
    "response" JSONB NOT NULL,
    "duration_ms" INTEGER NOT NULL,
    "cost_units" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "floor_documents_source_company_kind_direction_external_no_key" ON "floor_documents"("source", "company", "kind", "direction", "external_no");

-- CreateIndex
CREATE UNIQUE INDEX "floor_document_versions_document_id_version_key" ON "floor_document_versions"("document_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "floor_units_label_key" ON "floor_units"("label");

-- CreateIndex
CREATE INDEX "floor_units_document_id_line_no_idx" ON "floor_units"("document_id", "line_no");

-- CreateIndex
CREATE INDEX "carrier_assignments_carrier_idx" ON "carrier_assignments"("carrier");

-- CreateIndex
CREATE UNIQUE INDEX "floor_events_request_id_key" ON "floor_events"("request_id");

-- CreateIndex
CREATE INDEX "floor_events_unit_id_created_at_idx" ON "floor_events"("unit_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "powder_receipts_source_company_document_no_line_no_key" ON "powder_receipts"("source", "company", "document_no", "line_no");

-- CreateIndex
CREATE UNIQUE INDEX "powder_lots_source_company_site_sku_lot_location_key" ON "powder_lots"("source", "company", "site", "sku", "lot", "location");

-- CreateIndex
CREATE UNIQUE INDEX "powder_movements_request_id_key" ON "powder_movements"("request_id");

-- CreateIndex
CREATE UNIQUE INDEX "powder_movements_receipt_id_key" ON "powder_movements"("receipt_id");

-- CreateIndex
CREATE INDEX "powder_movements_lot_id_created_at_idx" ON "powder_movements"("lot_id", "created_at");

-- CreateIndex
CREATE INDEX "powder_adjustments_lot_id_status_idx" ON "powder_adjustments"("lot_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "powder_allocations_lot_id_unit_id_key" ON "powder_allocations"("lot_id", "unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_runs_cache_key_key" ON "assistant_runs"("cache_key");

-- AddForeignKey
ALTER TABLE "floor_document_versions" ADD CONSTRAINT "floor_document_versions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "floor_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "floor_units" ADD CONSTRAINT "floor_units_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "floor_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "floor_units" ADD CONSTRAINT "floor_units_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "floor_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_assignments" ADD CONSTRAINT "carrier_assignments_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "floor_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "floor_events" ADD CONSTRAINT "floor_events_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "floor_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "floor_photos" ADD CONSTRAINT "floor_photos_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "floor_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "floor_photos" ADD CONSTRAINT "floor_photos_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "carrier_assignments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "powder_movements" ADD CONSTRAINT "powder_movements_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "powder_lots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE floor_units ADD CONSTRAINT floor_units_quantity_positive CHECK (quantity > 0 AND revision > 0);
ALTER TABLE floor_units ADD CONSTRAINT floor_units_state_valid CHECK (state IN ('PENDING','QUARANTINE','RELEASED','SHIPPED','SPLIT'));
ALTER TABLE powder_lots ADD CONSTRAINT powder_lots_nonnegative CHECK (available_grams >= 0 AND reserved_grams >= 0 AND held_grams >= 0);
ALTER TABLE powder_movements ADD CONSTRAINT powder_movements_positive CHECK (grams > 0);
ALTER TABLE powder_receipts ADD CONSTRAINT powder_receipts_positive CHECK (expected_grams > 0);
ALTER TABLE powder_allocations ADD CONSTRAINT powder_allocations_nonnegative CHECK (reserved_grams >= 0 AND issued_grams >= 0);
CREATE UNIQUE INDEX carrier_assignments_one_active ON carrier_assignments (carrier) WHERE ended_at IS NULL;

CREATE FUNCTION floor_immutable_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Floor history is append-only';
END $$;
CREATE TRIGGER floor_events_immutable BEFORE UPDATE OR DELETE ON floor_events FOR EACH ROW EXECUTE FUNCTION floor_immutable_history();
CREATE TRIGGER powder_movements_immutable BEFORE UPDATE OR DELETE ON powder_movements FOR EACH ROW EXECUTE FUNCTION floor_immutable_history();
CREATE TRIGGER floor_versions_immutable BEFORE UPDATE OR DELETE ON floor_document_versions FOR EACH ROW EXECUTE FUNCTION floor_immutable_history();
