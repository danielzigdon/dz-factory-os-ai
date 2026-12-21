-- LOCAL-15: customer-part count gaps with evidence and a second person's decision.
CREATE TABLE "part_count_gaps" (
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "document_version" INTEGER NOT NULL,
    "line_no" INTEGER NOT NULL,
    "uom" TEXT NOT NULL,
    "expected" INTEGER NOT NULL,
    "counted" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "evidence_ref" TEXT NOT NULL,
    "requested_by" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decided_by" UUID,
    "decision_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ,
    CONSTRAINT "part_count_gaps_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "part_count_gaps_status" CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED')),
    CONSTRAINT "part_count_gaps_counts" CHECK ("expected" >= 0 AND "counted" >= 0 AND "counted" <> "expected"),
    CONSTRAINT "part_count_gaps_second_person" CHECK ("decided_by" IS NULL OR "decided_by" <> "requested_by")
);
CREATE INDEX "part_count_gaps_document_id_line_no_idx" ON "part_count_gaps"("document_id", "line_no");
ALTER TABLE "part_count_gaps" ADD CONSTRAINT "part_count_gaps_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "floor_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- One open report per line at a time.
CREATE UNIQUE INDEX "part_count_gaps_one_pending" ON "part_count_gaps"("document_id", "line_no") WHERE "status" = 'PENDING';
