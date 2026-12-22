package owner

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"github.com/jackc/pgx/v5"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

//go:embed sql/checks.sql
var checks string

type row map[string]any
type checkResult struct {
	at       time.Time
	seq      int64
	issues   bool
	problems []string
}
type reader struct {
	cache    *atomic.Pointer[checkResult]
	ctx      context.Context
	tx       pgx.Tx
	err      error
	cashiers bool
	today    string
}

// Read JSON numbers losslessly, including PostgreSQL numeric sums and fractional cost per unit.
func (d *reader) query(sql string, args ...any) []row {
	out := []row{}
	if d.err != nil {
		return out
	}
	rs, e := d.tx.Query(d.ctx, "SELECT row_to_json(report) FROM ("+sql+") report", args...)
	if e != nil {
		d.err = e
		return out
	}
	defer rs.Close()
	for rs.Next() {
		var x row
		dec := json.NewDecoder(bytes.NewReader(rs.RawValues()[0]))
		dec.UseNumber()
		if d.err = dec.Decode(&x); d.err != nil {
			return nil
		}
		out = append(out, x)
	}
	d.err = rs.Err()
	return out
}
func (d *reader) one(sql string, args ...any) row {
	xs := d.query(sql, args...)
	if len(xs) == 0 {
		return row{}
	}
	return xs[0]
}
func (x row) n(k string) int64 {
	if x[k] == nil {
		return 0
	}
	n, e := strconv.ParseInt(fmt.Sprint(x[k]), 10, 64)
	if e != nil {
		panic("unexpected non-integral database value")
	}
	return n
}
func (x row) pick(spec string) row {
	out := row{}
	for _, f := range strings.Fields(spec) {
		key, col, ok := strings.Cut(f, ":")
		if !ok {
			col = key
		}
		out[key] = x[col]
	}
	return out
}
func (x row) defaults(k string, v any) any {
	if x[k] == nil || x[k] == "" {
		return v
	}
	return x[k]
}
func (x row) merge(y row) row {
	for k, v := range y {
		x[k] = v
	}
	return x
}
func project(xs []row, spec string) []row {
	for i, x := range xs {
		xs[i] = x.pick(spec)
	}
	return xs
}

func (d *reader) status(sync bool) row {
	inst := d.one(`SELECT accepted_through_seq,snapshot_through_seq,to_char(last_batch_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_batch_at,
 last_batch_at IS NULL OR last_batch_at<now()-interval '30 minutes' AS stale,round(extract(epoch from (now()-last_batch_at))/60)::bigint AS age,
 EXISTS (SELECT FROM sync_devices WHERE status='active') AS active,EXISTS(SELECT FROM sync_integrity_issues) AS issues FROM sync_installation`)
	rec := d.one("SELECT to_char(checked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS checked_at,matched,through_seq,differences,cloud_problems FROM sync_reconciliations ORDER BY id DESC LIMIT 1")
	problems := []string{}
	if len(inst) > 0 {
		prev := d.cache.Load()
		seq := inst.n("accepted_through_seq")
		issues := inst["issues"] == true
		if prev != nil && prev.seq == seq && prev.issues == issues && time.Since(prev.at) < time.Minute {
			problems = prev.problems
		} else {
			for _, x := range d.query(checks) {
				problems = append(problems, fmt.Sprint(x["problem"]))
			}
			if d.err == nil {
				d.cache.CompareAndSwap(prev, &checkResult{time.Now(), seq, issues, problems})
			}
		}
	}
	complete := inst.n("snapshot_through_seq") > 0 && inst.n("accepted_through_seq") >= inst.n("snapshot_through_seq")
	f := row{"acceptedThroughSeq": inst.n("accepted_through_seq"), "lastBatchAt": inst["last_batch_at"], "initialSyncComplete": complete, "lastReconciliation": nil}
	if len(rec) > 0 {
		f["lastReconciliation"] = rec.pick("checkedAt:checked_at matched throughSeq:through_seq")
	}
	switch {
	case len(inst) == 0:
		f["status"], f["detail"] = "not_enrolled", "No checkout computer has been paired. No business data is in the cloud."
	case len(problems) > 0:
		f["status"], f["detail"] = "inconsistent", "Cloud data failed a consistency check. Reports may be unreliable until it is investigated."
	case rec["matched"] == false:
		f["status"], f["detail"] = "inconsistent", "Cloud data failed a consistency check. Do not rely on it until investigated."
	case inst["active"] != true:
		f["status"], f["detail"] = "revoked", "The checkout computer was disconnected. Cloud data stops at the last batch."
	case !complete:
		f["status"], f["detail"] = "stale", "Initial upload of existing records is still in progress. Totals are incomplete."
	case inst["stale"] == true:
		f["status"], f["detail"] = "stale", fmt.Sprintf("No data received for %v minutes. The checkout computer may be offline or closed; newer sales may exist.", inst.defaults("age", "Infinity"))
	default:
		f["status"], f["detail"] = "receiving", "Receiving data from the checkout computer."
	}
	out := row{"today": d.today, "problems": problems, "freshness": f}
	if sync {
		out.merge(f.pick("acceptedThroughSeq lastBatchAt lastReconciliation"))
		out["snapshotThroughSeq"] = inst.n("snapshot_through_seq")
		out["device"] = nil
		if dev := d.one("SELECT name,status,to_char(enrolled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS enrolled_at,to_char(last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS last_seen_at FROM sync_devices ORDER BY enrolled_at DESC LIMIT 1"); len(dev) > 0 {
			out["device"] = dev.pick("name status enrolledAt:enrolled_at lastSeenAt:last_seen_at")
		}
		if len(rec) > 0 {
			out["lastReconciliation"] = rec.pick("checkedAt:checked_at matched throughSeq:through_seq differences cloudProblems:cloud_problems")
		}
		out.merge(d.one("SELECT (SELECT count(*) FROM sync_integrity_issues) AS issues,(SELECT count(*) FROM sync_rejected_events) AS rejected").pick("integrityIssues:issues rejectedEvents:rejected"))
	}
	return out
}

func (d *reader) series(p params) []row {
	xs := d.query(seriesSQL, p.from, p.to, p.g, "1 "+p.g)
	for i, x := range xs {
		xs[i] = x.pick("bucket salesCount:n grossPaisa:gross refundedPaisa:refunded").merge(row{"netPaisa": x.n("gross") - x.n("refunded")})
	}
	return xs
}

const saleFields = "id receiptNo:receipt_no businessDate:business_date completedAt:completed_at lineCount:line_count totalPaisa:total_paisa refundedPaisa:refunded returnCount:returns cashierName:cashier_name"
const purchaseFields = "id supplierName:supplier supplierInvoiceNo:supplier_invoice_no invoiceDate:invoice_date postedAt:posted_at totalCostPaisa:total_cost_paisa lineCount:lines"
const returnFields = "id returnNo:return_no businessDate:business_date createdAt:created_at originalReceiptNo:receipt_no saleId:sale_id kind reasonCode:reason_code reasonNote:reason_note refundPaisa:refund_paisa lineCount:line_count"

func (d *reader) report(path string, p params) row {
	from, to := p.from, p.to
	q := strings.NewReplacer("\\", "\\\\", "%", "\\%", "_", "\\_").Replace(p.q)
	limit, skip := p.size, (p.page-1)*p.size
	out := row{}
	var xs []row
	switch path {
	case "sync":
		return d.status(true)
	case "overview":
		s, r := d.one(grossSQL, from, to), d.one(refundsSQL, from, to)
		v := d.one(valueSQL, d.today).pick("sellablePaisa:sellable expiredPaisa:expired disabledPaisa:disabled unvaluedBatches:unvalued")
		v["method"] = "Weighted average receipt cost per batch (purchases and opening stock with a cost) × quantity on hand, rounded to the paisa per batch."
		return row{"range": row{"from": from, "to": to}, "sales": s.pick("count:n grossPaisa:gross"), "returns": r.pick("count:n refundCount:refunds inventoryOnlyCount:inv refundedPaisa:refunded"), "netSalesPaisa": s.n("gross") - r.n("refunded"), "cash": row{"receivedPaisa": s["received"], "refundedPaisa": r["paid"], "netPaisa": s.n("received") - r.n("paid")}, "valuation": v, "stock": d.one(stockSQL, d.today, 90), "daily": d.series(p)}
	case "reports/series":
		return row{"points": d.series(p)}
	case "reports/top-medicines":
		xs = d.query(topSQL, from, to, p.limit, p.by)
		for i, x := range xs {
			xs[i] = x.pick("productId:product_id soldBase:sold revenuePaisa:revenue returnedBase:returned saleCount:sales").merge(row{"productName": x.defaults("name", x["snap_name"]), "baseUnitPlural": x.defaults("current_plural", x["plural"])})
		}
		return row{"items": xs}
	case "reports/cashiers":
		return row{"items": project(d.query(cashiersSQL, from, to), "cashierId:cashier_id cashierName:name salesCount:n grossPaisa:gross")}
	case "suppliers":
		xs = d.query(suppliersSQL)
		for i, x := range xs {
			xs[i] = x.pick("id name phone purchaseCount:n totalCostPaisa:total lastPurchaseAt:last").merge(row{"isActive": x.n("is_active") == 1})
		}
		return row{"items": xs}
	case "sales":
		t := d.one(totalsSQL, from, to, q)
		out["totals"] = t.pick("count:n grossPaisa:gross")
		out["total"] = t["n"]
		xs = project(d.query(salesSQL, from, to, q, limit, skip, d.cashiers), saleFields)
	case "returns":
		xs = d.query(returnsSQL, from, to, q, limit, skip)
	case "purchases":
		xs = d.query(purchasesSQL, from, to, q, limit, skip)
	case "inventory/products":
		xs = d.query(productsSQL, d.today, q, "", p.filter, limit, skip)
	case "inventory/batches":
		xs = d.query(batchesSQL, d.today, q, "", p.filter, limit, skip)
	case "inventory/movements":
		bound := func(date string, days int) string {
			t, _ := time.Parse(time.DateOnly, date)
			return t.AddDate(0, 0, days).Add(-5 * time.Hour).Format("2006-01-02T15:04:05.000Z")
		}
		var pid any
		if p.product != "" {
			pid = p.product
		}
		xs = d.query(movementsSQL, bound(from, 0), bound(to, 1), pid, p.kind, limit, skip, d.cashiers)
	case "quarantine":
		xs = d.query(quarantineSQL, "", "", p.filter, limit, skip)
	default:
		return d.detail(path, p.id)
	}
	first := row{}
	if len(xs) > 0 {
		first = xs[0]
	}
	if path != "sales" {
		out["total"] = first.n("total")
	}
	switch path {
	case "returns":
		out["refundedPaisa"] = first.n("refunded_total")
	case "purchases":
		out["totalCostPaisa"] = first.n("total_cost")
	}
	for i, x := range xs {
		switch path {
		case "returns":
			x["receipt_no"] = x.defaults("receipt_no", "(not synced)")
			xs[i] = x.pick(returnFields)
		case "purchases":
			x["supplier"] = x.defaults("supplier", "Unknown supplier")
			xs[i] = x.pick(purchaseFields)
		case "inventory/products":
			xs[i] = product(x)
		case "inventory/batches":
			xs[i] = batch(x)
		case "inventory/movements":
			xs[i] = x.pick("id occurredAt:occurred_at productId:product_id productName:name batchNo:batch_no kind quantityBase:quantity_base balanceAfterBase:balance_after_base baseUnitPlural:base_unit_plural reason userName:user_name")
		case "quarantine":
			xs[i] = lot(x)
		}
	}
	return out.merge(row{"items": xs, "page": p.page, "pageSize": p.size})
}

// SupportOverview uses the same locked snapshot and report implementation as HTML.
func SupportOverview(ctx context.Context, tx pgx.Tx) (map[string]any, error) {
	now := time.Now().In(pk)
	p := params{from: now.AddDate(0, 0, -29).Format(time.DateOnly), to: now.Format(time.DateOnly), g: "day"}
	d := reader{cache: new(atomic.Pointer[checkResult]), ctx: ctx, tx: tx, today: p.to}
	data := d.report("overview", p).merge(d.status(false))
	return map[string]any{"from": p.from, "to": p.to, "overview": data}, d.err
}
