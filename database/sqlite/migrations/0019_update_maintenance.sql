-- M7A: branch-wide durable write barrier. Additive; not synchronized to the cloud.
CREATE TABLE branch_update_lock(id INTEGER PRIMARY KEY CHECK(id=1),token TEXT NOT NULL,until_at TEXT NOT NULL,opened_by TEXT NOT NULL) STRICT;
CREATE TABLE branch_update_installs(counter_id TEXT PRIMARY KEY,target_version TEXT NOT NULL) STRICT;
CREATE TRIGGER maintenance_products_insert BEFORE INSERT ON products
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_products_update BEFORE UPDATE ON products
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_products_delete BEFORE DELETE ON products
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_product_units_insert BEFORE INSERT ON product_units
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_product_units_update BEFORE UPDATE ON product_units
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_product_units_delete BEFORE DELETE ON product_units
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_product_barcodes_insert BEFORE INSERT ON product_barcodes
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_product_barcodes_update BEFORE UPDATE ON product_barcodes
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_product_barcodes_delete BEFORE DELETE ON product_barcodes
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_product_price_history_insert BEFORE INSERT ON product_price_history
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_product_price_history_update BEFORE UPDATE ON product_price_history
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_product_price_history_delete BEFORE DELETE ON product_price_history
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_suppliers_insert BEFORE INSERT ON suppliers
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_suppliers_update BEFORE UPDATE ON suppliers
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_suppliers_delete BEFORE DELETE ON suppliers
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_purchases_insert BEFORE INSERT ON purchases
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_purchases_update BEFORE UPDATE ON purchases
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_purchases_delete BEFORE DELETE ON purchases
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_purchase_items_insert BEFORE INSERT ON purchase_items
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_purchase_items_update BEFORE UPDATE ON purchase_items
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_purchase_items_delete BEFORE DELETE ON purchase_items
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_opening_stock_entries_insert BEFORE INSERT ON opening_stock_entries
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_opening_stock_entries_update BEFORE UPDATE ON opening_stock_entries
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_opening_stock_entries_delete BEFORE DELETE ON opening_stock_entries
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_stock_adjustments_insert BEFORE INSERT ON stock_adjustments
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_stock_adjustments_update BEFORE UPDATE ON stock_adjustments
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_stock_adjustments_delete BEFORE DELETE ON stock_adjustments
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_stock_batches_insert BEFORE INSERT ON stock_batches
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_stock_batches_update BEFORE UPDATE ON stock_batches
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_stock_batches_delete BEFORE DELETE ON stock_batches
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_stock_movements_insert BEFORE INSERT ON stock_movements
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_stock_movements_update BEFORE UPDATE ON stock_movements
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_stock_movements_delete BEFORE DELETE ON stock_movements
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sales_insert BEFORE INSERT ON sales
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sales_update BEFORE UPDATE ON sales
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sales_delete BEFORE DELETE ON sales
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sale_items_insert BEFORE INSERT ON sale_items
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sale_items_update BEFORE UPDATE ON sale_items
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sale_items_delete BEFORE DELETE ON sale_items
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sale_allocations_insert BEFORE INSERT ON sale_allocations
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sale_allocations_update BEFORE UPDATE ON sale_allocations
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sale_allocations_delete BEFORE DELETE ON sale_allocations
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sale_item_codes_insert BEFORE INSERT ON sale_item_codes
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sale_item_codes_update BEFORE UPDATE ON sale_item_codes
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sale_item_codes_delete BEFORE DELETE ON sale_item_codes
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_payments_insert BEFORE INSERT ON payments
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_payments_update BEFORE UPDATE ON payments
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_payments_delete BEFORE DELETE ON payments
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_returns_insert BEFORE INSERT ON returns
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_returns_update BEFORE UPDATE ON returns
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_returns_delete BEFORE DELETE ON returns
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_return_items_insert BEFORE INSERT ON return_items
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_return_items_update BEFORE UPDATE ON return_items
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_return_items_delete BEFORE DELETE ON return_items
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_return_allocations_insert BEFORE INSERT ON return_allocations
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_return_allocations_update BEFORE UPDATE ON return_allocations
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_return_allocations_delete BEFORE DELETE ON return_allocations
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_return_item_codes_insert BEFORE INSERT ON return_item_codes
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_return_item_codes_update BEFORE UPDATE ON return_item_codes
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_return_item_codes_delete BEFORE DELETE ON return_item_codes
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_refunds_insert BEFORE INSERT ON refunds
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_refunds_update BEFORE UPDATE ON refunds
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_refunds_delete BEFORE DELETE ON refunds
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_quarantine_lots_insert BEFORE INSERT ON quarantine_lots
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_quarantine_lots_update BEFORE UPDATE ON quarantine_lots
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_quarantine_lots_delete BEFORE DELETE ON quarantine_lots
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_quarantine_dispositions_insert BEFORE INSERT ON quarantine_dispositions
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_quarantine_dispositions_update BEFORE UPDATE ON quarantine_dispositions
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_quarantine_dispositions_delete BEFORE DELETE ON quarantine_dispositions
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_customers_insert BEFORE INSERT ON customers
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_customers_update BEFORE UPDATE ON customers
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_customers_delete BEFORE DELETE ON customers
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_customer_ledger_insert BEFORE INSERT ON customer_ledger
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_customer_ledger_update BEFORE UPDATE ON customer_ledger
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_customer_ledger_delete BEFORE DELETE ON customer_ledger
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sale_customers_insert BEFORE INSERT ON sale_customers
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sale_customers_update BEFORE UPDATE ON sale_customers
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sale_customers_delete BEFORE DELETE ON sale_customers
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_cashier_shifts_insert BEFORE INSERT ON cashier_shifts
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_cashier_shifts_update BEFORE UPDATE ON cashier_shifts
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_cashier_shifts_delete BEFORE DELETE ON cashier_shifts
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sale_drafts_insert BEFORE INSERT ON sale_drafts
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sale_drafts_update BEFORE UPDATE ON sale_drafts
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_sale_drafts_delete BEFORE DELETE ON sale_drafts
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_counter_drafts_insert BEFORE INSERT ON counter_drafts
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_counter_drafts_update BEFORE UPDATE ON counter_drafts
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_counter_drafts_delete BEFORE DELETE ON counter_drafts
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_print_jobs_insert BEFORE INSERT ON print_jobs
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_print_jobs_update BEFORE UPDATE ON print_jobs
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
CREATE TRIGGER maintenance_print_jobs_delete BEFORE DELETE ON print_jobs
WHEN EXISTS(SELECT 1 FROM branch_update_lock)
BEGIN SELECT RAISE(ABORT, 'Branch paused for update maintenance; ask an administrator to resume.'); END;
