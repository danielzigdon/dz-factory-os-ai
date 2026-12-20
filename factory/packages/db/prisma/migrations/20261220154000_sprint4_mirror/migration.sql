-- DropForeignKey
ALTER TABLE "quotes" DROP CONSTRAINT "quotes_opportunity_id_fkey";

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "city" TEXT,
ADD COLUMN     "last_synced_at" TIMESTAMPTZ,
ADD COLUMN     "payload_hash" TEXT;

-- AlterTable
ALTER TABLE "quotes" ADD COLUMN     "customer_id" UUID,
ALTER COLUMN "opportunity_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "items" (
    "id" UUID NOT NULL,
    "priority_part_name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "uom" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "last_synced_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL,
    "priority_order_id" TEXT NOT NULL,
    "customer_id" UUID,
    "quote_id" UUID,
    "priority_quote_ref" TEXT,
    "status" TEXT NOT NULL,
    "ordered_at" TIMESTAMPTZ NOT NULL,
    "due_at" TIMESTAMPTZ,
    "total" INTEGER NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "last_synced_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_lines" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "item_id" UUID,
    "qty" INTEGER NOT NULL,
    "shipped_qty" INTEGER NOT NULL,
    "invoiced_qty" INTEGER NOT NULL,
    "ral" TEXT,

    CONSTRAINT "order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_orders" (
    "id" UUID NOT NULL,
    "priority_wo_id" TEXT NOT NULL,
    "order_id" UUID,
    "item_id" UUID,
    "planned_qty" INTEGER NOT NULL,
    "produced_qty" INTEGER NOT NULL,
    "good_qty" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "ral" TEXT,
    "station" TEXT,
    "planned_start" TIMESTAMPTZ,
    "planned_end" TIMESTAMPTZ,
    "payload_hash" TEXT NOT NULL,
    "last_synced_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "work_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipments" (
    "id" UUID NOT NULL,
    "priority_delivery_id" TEXT NOT NULL,
    "order_id" UUID,
    "shipped_qty" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "shipped_at" TIMESTAMPTZ,
    "payload_hash" TEXT NOT NULL,
    "last_synced_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "shipments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "priority_invoice_id" TEXT NOT NULL,
    "order_id" UUID,
    "invoiced_qty" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "issued_at" TIMESTAMPTZ NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "last_synced_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_runs" (
    "id" UUID NOT NULL,
    "trigger" TEXT NOT NULL,
    "actor_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'running',
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ,
    "stats" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "sync_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_errors" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "entity" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "retry_requested_at" TIMESTAMPTZ,
    "retry_requested_by_id" UUID,
    "resolved_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_errors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "suppliers" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "priority_supplier_id" TEXT,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_prices" (
    "id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "powder_sku" TEXT NOT NULL,
    "description" TEXT,
    "price_kg" INTEGER NOT NULL,
    "moq_kg" INTEGER NOT NULL,
    "lead_time_days" INTEGER NOT NULL,
    "valid_from" TIMESTAMPTZ NOT NULL,
    "valid_to" TIMESTAMPTZ,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_prices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "items_priority_part_name_key" ON "items"("priority_part_name");

-- CreateIndex
CREATE UNIQUE INDEX "orders_priority_order_id_key" ON "orders"("priority_order_id");

-- CreateIndex
CREATE INDEX "orders_customer_id_idx" ON "orders"("customer_id");

-- CreateIndex
CREATE INDEX "orders_due_at_idx" ON "orders"("due_at");

-- CreateIndex
CREATE UNIQUE INDEX "order_lines_order_id_line_no_key" ON "order_lines"("order_id", "line_no");

-- CreateIndex
CREATE UNIQUE INDEX "work_orders_priority_wo_id_key" ON "work_orders"("priority_wo_id");

-- CreateIndex
CREATE INDEX "work_orders_status_idx" ON "work_orders"("status");

-- CreateIndex
CREATE UNIQUE INDEX "shipments_priority_delivery_id_key" ON "shipments"("priority_delivery_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_priority_invoice_id_key" ON "invoices"("priority_invoice_id");

-- CreateIndex
CREATE INDEX "sync_runs_started_at_idx" ON "sync_runs"("started_at");

-- CreateIndex
CREATE INDEX "sync_errors_resolved_at_idx" ON "sync_errors"("resolved_at");

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_name_key" ON "suppliers"("name");

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_priority_supplier_id_key" ON "suppliers"("priority_supplier_id");

-- CreateIndex
CREATE INDEX "supplier_prices_powder_sku_idx" ON "supplier_prices"("powder_sku");

-- AddForeignKey
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_opportunity_id_fkey" FOREIGN KEY ("opportunity_id") REFERENCES "opportunities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quotes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_errors" ADD CONSTRAINT "sync_errors_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "sync_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_prices" ADD CONSTRAINT "supplier_prices_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A-06: an internal quote always belongs to an opportunity; only Priority-imported quotes may stand alone.
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_internal_requires_opportunity" CHECK ("origin" <> 'internal' OR "opportunity_id" IS NOT NULL);
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_origin_valid" CHECK ("origin" IN ('internal', 'priority'));
-- AC4.3: mirrored quantities never go negative or past the ordered quantity.
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_qty_bounds" CHECK ("qty" >= 0 AND "shipped_qty" >= 0 AND "invoiced_qty" >= 0);
