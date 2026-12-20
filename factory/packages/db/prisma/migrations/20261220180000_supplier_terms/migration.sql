ALTER TABLE supplier_prices
  ADD COLUMN price_per_unit INTEGER,
  ADD COLUMN unit_grams INTEGER NOT NULL DEFAULT 1000,
  ADD COLUMN currency TEXT NOT NULL DEFAULT 'ILS',
  ADD COLUMN freight_minor INTEGER,
  ADD COLUMN tax_included BOOLEAN,
  ADD COLUMN tax_rate_bps INTEGER,
  ADD COLUMN source_ref TEXT,
  ADD COLUMN payment_terms TEXT,
  ADD COLUMN certificate_ref TEXT,
  ADD COLUMN available_grams INTEGER,
  ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY supplier_id, powder_sku ORDER BY created_at, id) AS n
  FROM supplier_prices
)
UPDATE supplier_prices p SET version = ranked.n FROM ranked WHERE p.id = ranked.id;
CREATE UNIQUE INDEX supplier_prices_supplier_id_powder_sku_version_key ON supplier_prices(supplier_id, powder_sku, version);
ALTER TABLE supplier_prices ADD CONSTRAINT supplier_price_terms_valid CHECK (
  unit_grams > 0 AND price_kg > 0 AND (price_per_unit IS NULL OR price_per_unit > 0)
  AND (freight_minor IS NULL OR freight_minor >= 0)
  AND (tax_rate_bps IS NULL OR tax_rate_bps BETWEEN 0 AND 10000)
  AND (available_grams IS NULL OR available_grams >= 0)
);
