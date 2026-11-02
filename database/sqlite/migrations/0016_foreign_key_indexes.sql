-- 0016 indexes for foreign-key lookups. ADDITIVE ONLY (indexes; no data change).
-- Inserting or deleting a parent row makes SQLite look up child rows by the referencing
-- columns. Without a matching index that is a full scan of the child table on every insert,
-- so adding products slowed down as the catalogue grew (measured: the DRAP import).
CREATE INDEX IF NOT EXISTS product_units_product ON product_units (product_id);
CREATE INDEX IF NOT EXISTS product_price_history_product ON product_price_history (product_id);
CREATE INDEX IF NOT EXISTS product_barcodes_unit ON product_barcodes (unit_id, product_id);
