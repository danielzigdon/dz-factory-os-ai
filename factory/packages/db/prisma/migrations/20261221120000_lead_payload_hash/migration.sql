-- LOCAL-05: fingerprint of the original intake payload (nullable for leads created before this change).
ALTER TABLE "leads" ADD COLUMN "payload_hash" TEXT;
