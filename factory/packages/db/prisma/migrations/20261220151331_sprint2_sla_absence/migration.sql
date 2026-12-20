-- CreateTable
CREATE TABLE "business_calendar" (
    "weekday" INTEGER NOT NULL,
    "start" TEXT NOT NULL,
    "end" TEXT NOT NULL,

    CONSTRAINT "business_calendar_pkey" PRIMARY KEY ("weekday")
);

-- CreateTable
CREATE TABLE "business_holidays" (
    "date" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "business_holidays_pkey" PRIMARY KEY ("date")
);

-- CreateTable
CREATE TABLE "delegations" (
    "id" UUID NOT NULL,
    "manager_id" UUID NOT NULL,
    "deputy_id" UUID NOT NULL,
    "manual_enabled" BOOLEAN NOT NULL DEFAULT true,
    "start_at" TIMESTAMPTZ NOT NULL,
    "end_at" TIMESTAMPTZ,
    "ended_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delegations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ownership_transfers" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "original_owner_id" UUID,
    "acting_owner_id" UUID NOT NULL,
    "transferred_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT NOT NULL,
    "delegation_id" UUID,
    "event_id" TEXT NOT NULL,
    "returned_at" TIMESTAMPTZ,

    CONSTRAINT "ownership_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sla_timers" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "level" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL DEFAULT 1,
    "due_at" TIMESTAMPTZ NOT NULL,
    "fired_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sla_timers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "delegations_manager_id_ended_at_idx" ON "delegations"("manager_id", "ended_at");

-- CreateIndex
CREATE UNIQUE INDEX "ownership_transfers_event_id_key" ON "ownership_transfers"("event_id");

-- CreateIndex
CREATE INDEX "ownership_transfers_lead_id_returned_at_idx" ON "ownership_transfers"("lead_id", "returned_at");

-- CreateIndex
CREATE INDEX "ownership_transfers_delegation_id_idx" ON "ownership_transfers"("delegation_id");

-- CreateIndex
CREATE UNIQUE INDEX "sla_timers_lead_id_level_cycle_key" ON "sla_timers"("lead_id", "level", "cycle");
