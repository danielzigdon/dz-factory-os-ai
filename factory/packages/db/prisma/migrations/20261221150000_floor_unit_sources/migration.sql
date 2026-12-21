-- LOCAL-12: many-to-many between document lines and physical units; split/merge history; coating round.
ALTER TABLE "floor_units" ADD COLUMN "coat_round" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE "floor_unit_sources" (
    "id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    CONSTRAINT "floor_unit_sources_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "floor_unit_sources_quantity_positive" CHECK ("quantity" > 0)
);
CREATE UNIQUE INDEX "floor_unit_sources_unit_id_line_no_key" ON "floor_unit_sources"("unit_id", "line_no");
ALTER TABLE "floor_unit_sources" ADD CONSTRAINT "floor_unit_sources_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "floor_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "floor_unit_links" (
    "id" UUID NOT NULL,
    "from_id" UUID NOT NULL,
    "to_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "floor_unit_links_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "floor_unit_links_kind" CHECK ("kind" IN ('split', 'merge'))
);
CREATE UNIQUE INDEX "floor_unit_links_from_id_to_id_key" ON "floor_unit_links"("from_id", "to_id");
CREATE INDEX "floor_unit_links_to_id_idx" ON "floor_unit_links"("to_id");
ALTER TABLE "floor_unit_links" ADD CONSTRAINT "floor_unit_links_from_id_fkey" FOREIGN KEY ("from_id") REFERENCES "floor_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "floor_unit_links" ADD CONSTRAINT "floor_unit_links_to_id_fkey" FOREIGN KEY ("to_id") REFERENCES "floor_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Existing units came from one line each.
INSERT INTO "floor_unit_sources" ("id", "unit_id", "line_no", "quantity")
  SELECT gen_random_uuid(), "id", "line_no", "quantity" FROM "floor_units";
INSERT INTO "floor_unit_links" ("id", "from_id", "to_id", "kind", "created_at")
  SELECT gen_random_uuid(), "parent_id", "id", 'split', "created_at" FROM "floor_units" WHERE "parent_id" IS NOT NULL;
