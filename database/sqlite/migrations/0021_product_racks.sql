-- Physical locations belong to this branch, never to the shared medicine identity.
CREATE TABLE product_racks (
  product_id TEXT PRIMARY KEY REFERENCES products(id),
  rack TEXT NOT NULL CHECK(length(trim(rack)) BETWEEN 1 AND 40)
) STRICT;

CREATE TRIGGER maintenance_product_racks_insert BEFORE INSERT ON product_racks
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_product_racks_update BEFORE UPDATE ON product_racks
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_product_racks_delete BEFORE DELETE ON product_racks
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
