-- Local purchase requests only. No purchase, balance or inventory triggers.
CREATE TABLE supplier_demands (
  id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  supplier_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision > 0),
  notes TEXT NOT NULL,
  lines TEXT NOT NULL CHECK(json_valid(lines) AND json_array_length(lines) BETWEEN 1 AND 200)
) STRICT;
CREATE INDEX demand_supplier_recent ON supplier_demands(supplier_id, updated_at DESC, id);
CREATE INDEX demand_recent ON supplier_demands(updated_at DESC, id);
CREATE TRIGGER maintenance_supplier_demands_insert BEFORE INSERT ON supplier_demands
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_supplier_demands_update BEFORE UPDATE ON supplier_demands
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_supplier_demands_delete BEFORE DELETE ON supplier_demands
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
