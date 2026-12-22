SELECT 'Sale '||receipt_no||': payments do not equal the total' AS problem FROM (SELECT s.receipt_no FROM store_sales s
       LEFT JOIN (SELECT sale_id, sum(amount_paisa) AS paid FROM store_payments GROUP BY sale_id) p ON p.sale_id = s.id
      WHERE s.total_paisa <> coalesce(p.paid, 0)
      LIMIT 20) checks
UNION ALL
SELECT 'Sale '||receipt_no||': lines do not add up to the sale' AS problem FROM (SELECT s.receipt_no FROM store_sales s
       LEFT JOIN (SELECT sale_id, sum(line_total_paisa) AS total, count(*) AS n FROM store_sale_items GROUP BY sale_id) i
         ON i.sale_id = s.id
      WHERE s.subtotal_paisa <> coalesce(i.total, 0) OR s.line_count <> coalesce(i.n, 0)
      LIMIT 20) checks
UNION ALL
SELECT 'Batch '||batch_id||': balance '||quantity_base||' vs movements '||ledger||'' AS problem FROM (SELECT b.batch_id, b.quantity_base, coalesce(m.total, 0) AS ledger
       FROM store_batch_balances b
       LEFT JOIN (SELECT batch_id, sum(quantity_base) AS total FROM store_stock_movements GROUP BY batch_id) m
         ON m.batch_id = b.batch_id
      WHERE b.quantity_base <> coalesce(m.total, 0) OR b.quantity_base < 0
      LIMIT 20) checks
UNION ALL
SELECT 'Returned-stock lot '||id||': more decided than held' AS problem FROM (SELECT l.id FROM store_quarantine_lots l
       JOIN (SELECT lot_id, sum(quantity_base) AS decided FROM store_quarantine_dispositions GROUP BY lot_id) d
         ON d.lot_id = l.id
      WHERE d.decided > l.quantity_base
      LIMIT 20) checks
UNION ALL
SELECT 'Event log has '||n||' events but '||accepted_through_seq||' were acknowledged' AS problem FROM (SELECT i.installation_id, i.accepted_through_seq, (SELECT count(*) FROM sync_events e WHERE e.installation_id = i.installation_id) AS n
       FROM sync_installation i WHERE true
        AND i.accepted_through_seq <> (SELECT count(*) FROM sync_events e WHERE e.installation_id = i.installation_id)) checks
UNION ALL
SELECT 'Event '||seq||': '||problem||'' AS problem FROM (SELECT seq, problem FROM sync_integrity_issues ORDER BY id LIMIT 20) checks
UNION ALL
SELECT 'Return '||r.return_no||': refund does not match its lines or payment record'
FROM (SELECT * FROM store_returns r WHERE r.refund_paisa <> coalesce((SELECT sum(i.refund_paisa) FROM store_return_items i WHERE i.return_id = r.id), 0)
OR (r.kind = 'refund') <> EXISTS (SELECT 1 FROM store_refunds f WHERE f.return_id = r.id)
OR (r.kind = 'refund' AND r.refund_paisa <> (SELECT amount_paisa FROM store_refunds f WHERE f.return_id = r.id)) LIMIT 20) r
