-- LOCAL-12: MERGED is a closed state, like SPLIT; coating rounds start at 1.
ALTER TABLE "floor_units" ADD CONSTRAINT "floor_units_coat_round_positive" CHECK ("coat_round" >= 1);
ALTER TABLE floor_units DROP CONSTRAINT floor_units_state_valid;
ALTER TABLE floor_units ADD CONSTRAINT floor_units_state_valid CHECK (state IN ('PENDING','QUARANTINE','RELEASED','SHIPPED','SPLIT','MERGED'));
