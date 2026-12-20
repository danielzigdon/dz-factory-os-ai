CREATE TABLE cost_sheets (
  id UUID PRIMARY KEY, order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT ON UPDATE CASCADE, version INTEGER NOT NULL,
  entries JSONB NOT NULL, source_hash TEXT NOT NULL, total INTEGER NOT NULL CHECK (total >= 0),
  status TEXT NOT NULL DEFAULT 'REVIEW' CHECK (status IN ('REVIEW','APPROVED','REJECTED')),
  created_by_id UUID NOT NULL, approved_by_id UUID, approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(order_id, version)
);
CREATE FUNCTION cost_sheet_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status <> 'REVIEW' OR NEW.status NOT IN ('APPROVED','REJECTED')
    OR NEW.id <> OLD.id OR NEW.created_at <> OLD.created_at OR NEW.source_hash <> OLD.source_hash
    OR NEW.approved_by_id IS NULL OR NEW.approved_by_id = OLD.created_by_id OR NEW.approved_at IS NULL
    OR NEW.order_id <> OLD.order_id OR NEW.version <> OLD.version OR NEW.entries <> OLD.entries
    OR NEW.total <> OLD.total OR NEW.created_by_id <> OLD.created_by_id THEN
    RAISE EXCEPTION 'COST_SHEET_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cost_sheet_history BEFORE UPDATE OR DELETE ON cost_sheets FOR EACH ROW EXECUTE FUNCTION cost_sheet_history_guard();
