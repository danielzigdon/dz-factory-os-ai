-- BUILD-P2 review (TC-DEL-01): at most one active absence per manager, enforced by the database.
CREATE UNIQUE INDEX "delegations_one_active_per_manager" ON "delegations" ("manager_id") WHERE "ended_at" IS NULL;
