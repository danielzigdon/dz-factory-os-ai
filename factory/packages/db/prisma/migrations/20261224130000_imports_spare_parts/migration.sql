-- IMPORT-01 / SPARES-01: supplier contact details, spare parts, Excel import batches.
ALTER TABLE "suppliers" ADD COLUMN "contact_name" TEXT, ADD COLUMN "phone_normalized" TEXT, ADD COLUMN "email_normalized" TEXT, ADD COLUMN "notes" TEXT;

CREATE TABLE "spare_parts" (
    "id" UUID NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "maker_model" TEXT,
    "category" TEXT,
    "condition" TEXT,
    "unit" TEXT NOT NULL DEFAULT 'יח''',
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "unit_price_minor" INTEGER,
    "location" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    CONSTRAINT "spare_parts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "spare_parts_quantity_check" CHECK ("quantity" >= 0)
);
CREATE UNIQUE INDEX "spare_parts_sku_key" ON "spare_parts"("sku");
CREATE INDEX "spare_parts_category_idx" ON "spare_parts"("category");

CREATE TABLE "import_batches" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "rows" JSONB NOT NULL,
    "summary" JSONB NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "applied_at" TIMESTAMPTZ,
    "applied_by" UUID,
    CONSTRAINT "import_batches_pkey" PRIMARY KEY ("id")
);
