package owner

// Ported from apps/api/src/owner/reports.ts. Predicates are static, values are bound.
const (
	costSQL = `batch_cost AS (
  SELECT batch_id, sum(cost) AS cost, sum(base) AS base, bool_and(cost IS NOT NULL) AS complete
    FROM (SELECT batch_id, line_cost_paisa::numeric AS cost, base_quantity AS base FROM store_purchase_items
          UNION ALL
          SELECT batch_id, (unit_cost_paisa * quantity)::numeric, base_quantity FROM store_opening_stock_entries) x
   GROUP BY batch_id)`
	grossSQL = `SELECT count(*)::bigint AS n, coalesce(sum(total_paisa), 0)::bigint AS gross,
                  coalesce((SELECT sum(p.amount_paisa) FROM store_payments p JOIN store_sales s2 ON s2.id = p.sale_id
                             WHERE s2.business_date BETWEEN $1 AND $2 AND p.method = 'cash'), 0)::bigint AS received
             FROM store_sales WHERE business_date BETWEEN $1 AND $2`
	refundsSQL = `SELECT count(*)::bigint AS n,
                  count(*) FILTER (WHERE kind = 'refund')::bigint AS refunds,
                  count(*) FILTER (WHERE kind = 'inventory_only')::bigint AS inv,
                  coalesce(sum(refund_paisa), 0)::bigint AS refunded,
                  coalesce((SELECT sum(f.amount_paisa) FROM store_refunds f JOIN store_returns r2 ON r2.id = f.return_id
                             WHERE r2.business_date BETWEEN $1 AND $2 AND f.method = 'cash'), 0)::bigint AS paid
             FROM store_returns WHERE business_date BETWEEN $1 AND $2`
	stockSQL = `WITH per_product AS (
             SELECT p.id, p.is_active, p.low_stock_threshold_base AS threshold,
                    coalesce(sum(bb.quantity_base) FILTER (WHERE b.expiry_date >= $1), 0) AS fresh,
                    coalesce(sum(bb.quantity_base) FILTER (WHERE b.expiry_date < $1), 0) AS expired
               FROM store_products p
               LEFT JOIN store_stock_batches b ON b.product_id = p.id
               LEFT JOIN store_batch_balances bb ON bb.batch_id = b.id
              GROUP BY p.id)
           SELECT
             (SELECT count(*) FROM per_product WHERE is_active = 1 AND fresh > 0)::bigint AS "productsWithSellableStock",
             (SELECT count(*) FROM store_batch_balances bb JOIN store_stock_batches b ON b.id = bb.batch_id
                JOIN store_products p ON p.id = b.product_id
               WHERE bb.quantity_base > 0 AND b.expiry_date >= $1 AND p.is_active = 1)::bigint AS "sellableBatches",
             (SELECT count(*) FROM per_product WHERE is_active = 1 AND fresh > 0 AND threshold IS NOT NULL AND fresh <= threshold)::bigint AS "lowStockProducts",
             (SELECT count(*) FROM per_product WHERE is_active = 1 AND fresh <= 0)::bigint AS "outOfStockProducts",
             (SELECT count(*) FROM store_batch_balances bb JOIN store_stock_batches b ON b.id = bb.batch_id
               WHERE bb.quantity_base > 0 AND b.expiry_date >= $1 AND b.expiry_date <= ($1::date + $2::int)::text)::bigint AS "expiringBatches",
             (SELECT count(*) FROM store_batch_balances bb JOIN store_stock_batches b ON b.id = bb.batch_id
               WHERE bb.quantity_base > 0 AND b.expiry_date < $1)::bigint AS "expiredBatchesWithStock",
             (SELECT count(*) FROM store_quarantine_lots l
               WHERE l.quantity_base > coalesce((SELECT sum(d.quantity_base) FROM store_quarantine_dispositions d WHERE d.lot_id = l.id), 0))::bigint AS "quarantineHeldLots"`
	valueSQL = `WITH ` + costSQL + `,
         v AS (SELECT b.expiry_date, p.is_active, bb.quantity_base, CASE WHEN c.complete AND c.base > 0 THEN round(bb.quantity_base::numeric*c.cost/c.base)::bigint END AS value
                 FROM store_batch_balances bb JOIN store_stock_batches b ON b.id = bb.batch_id
                 JOIN store_products p ON p.id = b.product_id LEFT JOIN batch_cost c ON c.batch_id = bb.batch_id
                WHERE bb.quantity_base > 0)
         SELECT coalesce(sum(value) FILTER (WHERE expiry_date >= $1 AND is_active = 1), 0)::bigint AS sellable,
                coalesce(sum(value) FILTER (WHERE expiry_date < $1), 0)::bigint AS expired,
                coalesce(sum(value) FILTER (WHERE expiry_date >= $1 AND is_active <> 1), 0)::bigint AS disabled,
                count(*) FILTER (WHERE value IS NULL)::bigint AS unvalued
           FROM v`
	seriesSQL = `WITH s AS (SELECT date_trunc($3, business_date::date)::date AS b, count(*) AS n, sum(total_paisa) AS gross
                    FROM store_sales WHERE business_date BETWEEN $1 AND $2 GROUP BY 1),
            r AS (SELECT date_trunc($3, business_date::date)::date AS b, sum(refund_paisa) AS refunded
                    FROM store_returns WHERE business_date BETWEEN $1 AND $2 GROUP BY 1)
       SELECT to_char(g.b, 'YYYY-MM-DD') AS bucket, coalesce(s.n, 0)::bigint AS n,
              coalesce(s.gross, 0)::bigint AS gross, coalesce(r.refunded, 0)::bigint AS refunded
         FROM generate_series(date_trunc($3, $1::date), $2::date, $4::text::interval) AS g(b)
         LEFT JOIN s ON s.b = g.b::date LEFT JOIN r ON r.b = g.b::date
        ORDER BY g.b`
	totalsSQL = `SELECT count(*)::bigint AS n, coalesce(sum(total_paisa), 0)::bigint AS gross FROM store_sales s WHERE s.business_date BETWEEN $1 AND $2 AND ($3 = '' OR s.receipt_no ILIKE '%' || $3 || '%')`
	salesSQL  = `SELECT s.id, s.receipt_no, s.business_date, s.completed_at, s.line_count, s.total_paisa,
                CASE WHEN $6 THEN u.display_name END AS cashier_name,
                coalesce(r.refunded, 0)::bigint AS refunded, coalesce(r.n, 0)::bigint AS returns
           FROM store_sales s
           LEFT JOIN store_users u ON u.id = s.cashier_id
           LEFT JOIN LATERAL (SELECT sum(refund_paisa) AS refunded, count(*) AS n FROM store_returns WHERE sale_id = s.id) r ON true
          WHERE s.business_date BETWEEN $1 AND $2 AND ($3 = '' OR s.receipt_no ILIKE '%' || $3 || '%')
          ORDER BY s.business_date DESC, s.receipt_seq DESC
          LIMIT $4 OFFSET $5`
	saleSQL = `SELECT s.*, CASE WHEN $2 THEN u.display_name END AS cashier_name,
                coalesce((SELECT sum(refund_paisa) FROM store_returns WHERE sale_id = s.id), 0)::bigint AS refunded,
                (SELECT count(*) FROM store_returns WHERE sale_id = s.id)::bigint AS returns
           FROM store_sales s LEFT JOIN store_users u ON u.id = s.cashier_id WHERE s.id = $1`
	saleLinesSQL = `SELECT i.*, coalesce((SELECT sum(ri.quantity) FROM store_return_items ri WHERE ri.sale_item_id = i.id), 0)::bigint AS returned
           FROM store_sale_items i WHERE i.sale_id = $1 ORDER BY i.line_no`
	topSQL = `WITH sold AS (
           SELECT i.product_id, sum(i.base_quantity)::bigint AS sold, sum(i.line_total_paisa)::bigint AS revenue,
                  count(DISTINCT i.sale_id)::bigint AS sales, max(i.base_unit_plural) AS plural,
                  max(concat_ws(' ', i.brand_name, i.strength, i.dosage_form)) AS snap_name
             FROM store_sale_items i JOIN store_sales s ON s.id = i.sale_id
            WHERE s.business_date BETWEEN $1 AND $2 GROUP BY i.product_id),
         ret AS (
           SELECT ri.product_id, sum(ri.base_quantity)::bigint AS returned
             FROM store_return_items ri JOIN store_returns r ON r.id = ri.return_id
            WHERE r.business_date BETWEEN $1 AND $2 GROUP BY ri.product_id)
         SELECT sold.*, coalesce(ret.returned, 0)::bigint AS returned, concat_ws(' ',nullif(p.brand_name,''),nullif(p.strength,''),nullif(p.dosage_form,'')) AS name, p.base_unit_plural AS current_plural
           FROM sold LEFT JOIN ret ON ret.product_id = sold.product_id LEFT JOIN store_products p ON p.id = sold.product_id
          ORDER BY CASE WHEN $4='quantity' THEN sold.sold ELSE sold.revenue END DESC, sold.product_id
          LIMIT $3`
	cashiersSQL = `SELECT s.cashier_id, coalesce(u.display_name, 'Unknown user') AS name, count(*)::bigint AS n,
                sum(s.total_paisa)::bigint AS gross
           FROM store_sales s LEFT JOIN store_users u ON u.id = s.cashier_id
          WHERE s.business_date BETWEEN $1 AND $2 GROUP BY s.cashier_id, u.display_name ORDER BY gross DESC`
	productsSQL = `WITH ` + costSQL + `,
      stock AS (
        SELECT b.product_id,
               sum(bb.quantity_base) AS on_hand,
               sum(bb.quantity_base) FILTER (WHERE b.expiry_date >= $1) AS fresh,
               sum(bb.quantity_base) FILTER (WHERE b.expiry_date < $1) AS expired,
               min(b.expiry_date) FILTER (WHERE b.expiry_date >= $1 AND bb.quantity_base > 0) AS nearest,
               sum(CASE WHEN c.complete AND c.base > 0 THEN round(bb.quantity_base::numeric*c.cost/c.base)::bigint END) FILTER (WHERE b.expiry_date >= $1 AND bb.quantity_base > 0) AS value,
               bool_or(bb.quantity_base > 0 AND b.expiry_date >= $1 AND (c.complete IS NOT TRUE OR c.base = 0)) AS unvalued
          FROM store_batch_balances bb JOIN store_stock_batches b ON b.id = bb.batch_id
          LEFT JOIN batch_cost c ON c.batch_id = bb.batch_id
         GROUP BY b.product_id),
      held AS (
        SELECT l.product_id, sum(l.quantity_base - coalesce(d.decided, 0)) AS held
          FROM store_quarantine_lots l
          LEFT JOIN (SELECT lot_id, sum(quantity_base) AS decided FROM store_quarantine_dispositions GROUP BY lot_id) d ON d.lot_id = l.id
         GROUP BY l.product_id),
      rows AS (
        SELECT p.id, concat_ws(' ',nullif(p.brand_name,''),nullif(p.strength,''),nullif(p.dosage_form,'')) AS name, p.generic_name, p.is_active, p.base_unit_plural, p.low_stock_threshold_base,
               p.sku, p.manufacturer,
               coalesce(s.on_hand, 0)::bigint AS on_hand,
               (CASE WHEN p.is_active = 1 THEN coalesce(s.fresh, 0) ELSE 0 END)::bigint AS sellable,
               coalesce(s.expired, 0)::bigint AS expired,
               coalesce(h.held, 0)::bigint AS held,
               s.nearest,
               CASE WHEN p.is_active = 1 AND NOT coalesce(s.unvalued, false) THEN coalesce(s.value, 0)::bigint END AS value,
               CASE WHEN p.is_active <> 1 THEN 'disabled'
                    WHEN coalesce(s.fresh, 0) <= 0 THEN CASE WHEN coalesce(s.expired, 0) > 0 THEN 'expired_only' ELSE 'out' END
                    WHEN p.low_stock_threshold_base IS NOT NULL AND s.fresh <= p.low_stock_threshold_base THEN 'low'
                    ELSE 'ok' END AS status
          FROM store_products p LEFT JOIN stock s ON s.product_id = p.id LEFT JOIN held h ON h.product_id = p.id
         WHERE ($2='' OR p.brand_name ILIKE '%'||$2||'%' OR p.generic_name ILIKE '%'||$2||'%') AND ($3='' OR p.id=$3)) SELECT *,count(*) OVER () AS total FROM rows WHERE $4='all' OR ($4='in_stock' AND sellable>0) OR status=$4 ORDER BY (status='disabled'),lower(name),id LIMIT $5 OFFSET $6`
	batchesSQL = `WITH ` + costSQL + `
      SELECT b.id, b.product_id, concat_ws(' ',nullif(p.brand_name,''),nullif(p.strength,''),nullif(p.dosage_form,'')) AS name, p.base_unit_plural, b.batch_no, b.expiry_date,
             ($1::text::date - b.expiry_date::date) * -1 AS days, coalesce(bb.quantity_base, 0)::bigint AS on_hand,
             CASE WHEN c.complete AND c.base > 0 THEN round(c.cost / c.base, 2)::text END AS cost_per_base,
             CASE WHEN c.complete AND c.base > 0 THEN round(coalesce(bb.quantity_base, 0)::numeric*c.cost/c.base)::bigint END AS value, count(*) OVER () AS total
        FROM store_stock_batches b JOIN store_products p ON p.id = b.product_id
        LEFT JOIN store_batch_balances bb ON bb.batch_id = b.id
        LEFT JOIN batch_cost c ON c.batch_id = b.id
       WHERE ($2='' OR p.brand_name ILIKE '%'||$2||'%' OR b.batch_no ILIKE '%'||$2||'%') AND (($3<>'' AND b.product_id=$3) OR ($3='' AND bb.quantity_base>0 AND ($4='in_stock' OR ($4='expired' AND b.expiry_date<$1::text) OR ($4='expiring' AND b.expiry_date BETWEEN $1::text AND ($1::date+90)::text)))) ORDER BY b.expiry_date,lower(p.brand_name),b.batch_no,b.id LIMIT $5 OFFSET $6`
	movementsSQL = `SELECT m.id, m.occurred_at, m.product_id, concat_ws(' ',nullif(p.brand_name,''),nullif(p.strength,''),nullif(p.dosage_form,'')) AS name, b.batch_no, m.kind, m.quantity_base,
                m.balance_after_base, p.base_unit_plural,
                coalesce(CASE WHEN a.id IS NOT NULL THEN a.reason_code || ': ' || a.note END, m.reason) AS reason,
                CASE WHEN $7 THEN u.display_name END AS user_name, count(*) OVER () AS total
           FROM store_stock_movements m
           JOIN store_products p ON p.id = m.product_id
           JOIN store_stock_batches b ON b.id = m.batch_id
           LEFT JOIN store_stock_adjustments a ON a.id = m.source_id AND m.kind = 'adjustment'
           LEFT JOIN store_users u ON u.id = m.user_id
          WHERE m.occurred_at >= $1 AND m.occurred_at < $2
            AND ($3::text IS NULL OR m.product_id = $3) AND ($4 = 'all' OR m.kind = $4)
          ORDER BY m.occurred_at DESC, m.id DESC LIMIT $5 OFFSET $6`
	purchasesSQL = `SELECT pu.id, s.name AS supplier, pu.supplier_invoice_no, pu.invoice_date, pu.posted_at, pu.total_cost_paisa,
                (SELECT count(*) FROM store_purchase_items i WHERE i.purchase_id = pu.id)::bigint AS lines,
                count(*) OVER () AS total, sum(pu.total_cost_paisa) OVER ()::bigint AS total_cost
           FROM store_purchases pu LEFT JOIN store_suppliers s ON s.id = pu.supplier_id
          WHERE pu.invoice_date BETWEEN $1 AND $2
            AND ($3 = '' OR lower(coalesce(s.name, '')) LIKE '%' || lower($3) || '%' OR lower(pu.supplier_invoice_no) LIKE '%' || lower($3) || '%')
          ORDER BY pu.invoice_date DESC, pu.posted_at DESC LIMIT $4 OFFSET $5`
	purchaseSQL = `SELECT pu.*, s.name AS supplier, (SELECT count(*) FROM store_purchase_items i WHERE i.purchase_id = pu.id)::bigint AS lines
           FROM store_purchases pu LEFT JOIN store_suppliers s ON s.id = pu.supplier_id WHERE pu.id = $1`
	purchaseLinesSQL = `SELECT i.*, concat_ws(' ',nullif(p.brand_name,''),nullif(p.strength,''),nullif(p.dosage_form,'')) AS name, p.base_unit_plural, u.label, b.batch_no, b.expiry_date
           FROM store_purchase_items i LEFT JOIN store_products p ON p.id = i.product_id
           LEFT JOIN store_product_units u ON u.id = i.unit_id LEFT JOIN store_stock_batches b ON b.id = i.batch_id
          WHERE i.purchase_id = $1 ORDER BY i.line_no`
	suppliersSQL = `SELECT s.id, s.name, s.phone, s.is_active, count(pu.id)::bigint AS n, coalesce(sum(pu.total_cost_paisa), 0)::bigint AS total,
                max(pu.posted_at) AS last
           FROM store_suppliers s LEFT JOIN store_purchases pu ON pu.supplier_id = s.id
          GROUP BY s.id ORDER BY lower(s.name) LIMIT 500`
	returnsSQL = `SELECT r.*, s.receipt_no, count(*) OVER () AS total, sum(r.refund_paisa) OVER ()::bigint AS refunded_total
           FROM store_returns r LEFT JOIN store_sales s ON s.id = r.sale_id
          WHERE r.business_date BETWEEN $1 AND $2
            AND ($3 = '' OR r.return_no ILIKE '%' || $3 || '%' OR coalesce(s.receipt_no, '') ILIKE '%' || $3 || '%')
          ORDER BY r.business_date DESC, r.return_seq DESC LIMIT $4 OFFSET $5`
	quarantineSQL = `SELECT l.*, r.return_no, concat_ws(' ',nullif(p.brand_name,''),nullif(p.strength,''),nullif(p.dosage_form,'')) AS name, p.base_unit_plural, b.batch_no, b.expiry_date,
              l.quantity_base - coalesce((SELECT sum(d.quantity_base) FROM store_quarantine_dispositions d WHERE d.lot_id = l.id), 0) AS held,
              coalesce((SELECT json_agg(json_build_object('decision', d.decision, 'quantityBase', d.quantity_base, 'note', d.note,
                        'decidedAt', d.decided_at) ORDER BY d.decided_at) FROM store_quarantine_dispositions d WHERE d.lot_id = l.id), '[]') AS dispositions,
              count(*) OVER () AS total
         FROM store_quarantine_lots l
         LEFT JOIN store_returns r ON r.id = l.return_id
         LEFT JOIN store_products p ON p.id = l.product_id
         LEFT JOIN store_stock_batches b ON b.id = l.batch_id
        WHERE ($1='' OR l.product_id=$1) AND ($2='' OR l.return_id=$2) AND ($3='all' OR l.quantity_base>coalesce((SELECT sum(quantity_base) FROM store_quarantine_dispositions WHERE lot_id=l.id),0))
        ORDER BY l.created_at DESC, l.id LIMIT $4 OFFSET $5`
)
