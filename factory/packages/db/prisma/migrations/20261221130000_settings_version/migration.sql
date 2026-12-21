-- LOCAL-04: settings carry an optimistic version and the last editor.
ALTER TABLE "settings" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "settings" ADD COLUMN "updated_by" UUID;
