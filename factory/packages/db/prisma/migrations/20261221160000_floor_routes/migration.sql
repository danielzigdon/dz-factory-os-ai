-- LOCAL-13: station routes as data; each unit remembers the route and route version it follows.
CREATE TABLE "floor_routes" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "steps" JSONB NOT NULL,
    "returns" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "floor_routes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "floor_routes_version_positive" CHECK ("version" >= 1)
);
CREATE UNIQUE INDEX "floor_routes_code_key" ON "floor_routes"("code");
ALTER TABLE "floor_units" ADD COLUMN "route_code" TEXT NOT NULL DEFAULT 'STANDARD';
ALTER TABLE "floor_units" ADD COLUMN "route_version" INTEGER NOT NULL DEFAULT 1;
