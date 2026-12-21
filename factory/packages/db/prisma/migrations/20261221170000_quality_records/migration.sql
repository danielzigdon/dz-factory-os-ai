-- LOCAL-14: inspection records; append-only for the web role (no UPDATE/DELETE, see grants.sql).
CREATE TABLE "quality_records" (
    "id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "check_type" TEXT NOT NULL,
    "procedure_ref" TEXT NOT NULL,
    "sample_size" INTEGER NOT NULL,
    "measured_microns" INTEGER,
    "observation" TEXT NOT NULL,
    "passed" INTEGER NOT NULL,
    "quarantined" INTEGER NOT NULL,
    "pending" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "quality_records_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "quality_records_counts" CHECK ("passed" >= 0 AND "quarantined" >= 0 AND "pending" >= 0 AND "passed" + "quarantined" + "pending" > 0),
    CONSTRAINT "quality_records_sample" CHECK ("sample_size" >= 1),
    CONSTRAINT "quality_records_microns" CHECK ("measured_microns" IS NULL OR "measured_microns" BETWEEN 1 AND 5000)
);
CREATE INDEX "quality_records_unit_id_idx" ON "quality_records"("unit_id");
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "floor_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
