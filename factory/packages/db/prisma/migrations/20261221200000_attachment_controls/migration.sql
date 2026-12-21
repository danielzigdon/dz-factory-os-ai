-- LOCAL-18: file controls beyond images. Files wait in quarantine until scanned, only clean files are served,
-- unlinking keeps history and deletion is a recorded soft delete that wipes the bytes.
ALTER TABLE "attachments" ADD COLUMN "bytes" BYTEA;
ALTER TABLE "attachments" ADD COLUMN "filename" TEXT NOT NULL DEFAULT '';
ALTER TABLE "attachments" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'QUARANTINE';
ALTER TABLE "attachments" ADD COLUMN "scan_note" TEXT;
ALTER TABLE "attachments" ADD COLUMN "scanned_at" TIMESTAMPTZ;
ALTER TABLE "attachments" ADD COLUMN "uploaded_by" UUID;
ALTER TABLE "attachments" ADD COLUMN "unlinked_at" TIMESTAMPTZ;
ALTER TABLE "attachments" ADD COLUMN "unlinked_by" UUID;
ALTER TABLE "attachments" ADD COLUMN "deleted_at" TIMESTAMPTZ;
ALTER TABLE "attachments" ADD COLUMN "deleted_by" UUID;
ALTER TABLE "attachments" ADD COLUMN "delete_reason" TEXT;
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_status_valid" CHECK ("status" IN ('QUARANTINE', 'CLEAN', 'REJECTED'));
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_deleted_has_reason" CHECK ("deleted_at" IS NULL OR (length(trim("delete_reason")) > 0 AND "bytes" IS NULL));
